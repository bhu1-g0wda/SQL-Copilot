import { useState, useCallback, useRef, useEffect } from 'react'
import { Database, AlertTriangle } from 'lucide-react'
import {
  executeRawSQL,
  generateSQL,
  refreshDatabaseSchema,
  disconnectSession,
  type ConnectionParams,
  type GenerateResponse,
  type SchemaInfo,
  type QueryResponse,
} from './api/client'
import { ConnectionForm } from './components/ConnectionForm'
import { SchemaViewer }   from './components/SchemaViewer'
import { QueryInput, type QueryRecord, type SchemaInsertion } from './components/QueryInput'
import { ResultsTable }   from './components/ResultsTable'
import { SqlPreview } from './components/SqlPreview'

/** Extract a human-readable message from any Axios/HTTP error. */
function extractError(err: unknown): string {
  // Axios error with a response
  const axiosErr = err as {
    response?: { data?: { detail?: unknown }; status?: number }
    message?: string
  }
  const detail = axiosErr?.response?.data?.detail
  if (detail) {
    // FastAPI/Pydantic 422: detail is an array of validation errors
    if (Array.isArray(detail)) {
      return detail
        .map((d: { msg?: string; loc?: string[] }) =>
          [d.loc?.slice(-1)[0], d.msg].filter(Boolean).join(': ')
        )
        .join(' | ')
    }
    // Normal string detail
    if (typeof detail === 'string') return detail
    if (typeof detail === 'object' && detail !== null && 'message' in detail) {
      const message = (detail as { message?: unknown }).message
      if (typeof message === 'string') return message
    }
  }
  // Network error (no response)
  if (axiosErr?.message) return axiosErr.message
  return 'An unexpected error occurred. Please try again.'
}

function isWriteConfirmationRequired(err: unknown): boolean {
  const axiosErr = err as {
    response?: { status?: number; data?: { detail?: unknown } }
  }
  const detail = axiosErr.response?.data?.detail
  return axiosErr.response?.status === 409
    && typeof detail === 'object'
    && detail !== null
    && 'code' in detail
    && (detail as { code?: unknown }).code === 'WRITE_CONFIRMATION_REQUIRED'
}

const QUERY_HISTORY_KEY = 'sql-copilot-query-history'
const SAVED_QUERIES_KEY = 'sql-copilot-saved-queries'
const QUERY_HISTORY_LIMIT = 100

function readQueryRecords(key: string): QueryRecord[] {
  const stored = window.localStorage.getItem(key)
  if (!stored) return []

  const parsed: unknown = JSON.parse(stored)
  if (!Array.isArray(parsed)) return []

  return parsed.filter((value): value is QueryRecord => {
    if (typeof value !== 'object' || value === null) return false
    const record = value as Record<string, unknown>
    return typeof record.id === 'string'
      && typeof record.query === 'string'
      && (record.mode === 'nl' || record.mode === 'sql')
      && typeof record.createdAt === 'string'
  })
}

interface ConfirmModal {
  sql: string
  resolve: (ok: boolean) => void
}

// ── App ──────────────────────────────────────────────────────────────────────
function App() {
  const [connection,   setConnection]   = useState<ConnectionParams | null>(null)
  const [schema,       setSchema]       = useState<SchemaInfo | null>(null)
  const [queryMode,    setQueryMode]    = useState<'nl' | 'sql'>('nl')
  const [result,       setResult]       = useState<QueryResponse | null>(null)
  const [isNLResult,   setIsNLResult]   = useState(true)
  const [loading,      setLoading]      = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  const [confirm,      setConfirm]      = useState<ConfirmModal | null>(null)
  const [pendingSQL,   setPendingSQL]   = useState<string>('')
  const [sqlPreview,   setSqlPreview]   = useState<(GenerateResponse & { prompt: string }) | null>(null)
  const [readOnlyMode, setReadOnlyMode] = useState(true)
  const [schemaRefreshing, setSchemaRefreshing] = useState(false)
  const [schemaRefreshError, setSchemaRefreshError] = useState<string | null>(null)
  const [schemaInsertion, setSchemaInsertion] = useState<SchemaInsertion | null>(null)
  const schemaInsertionId = useRef(0)
  const connectionGeneration = useRef(0)
  const [workspaceResetKey, setWorkspaceResetKey] = useState(0)
  const [queryHistory, setQueryHistory] = useState<QueryRecord[]>(
    () => readQueryRecords(QUERY_HISTORY_KEY),
  )
  const [savedQueries, setSavedQueries] = useState<QueryRecord[]>(
    () => readQueryRecords(SAVED_QUERIES_KEY),
  )

  // Undo stack — each entry is the SQL needed to reverse a prior DML operation
  const [undoStack, setUndoStack] = useState<{ sql: string; label: string }[]>([])

  useEffect(() => {
    window.localStorage.setItem(QUERY_HISTORY_KEY, JSON.stringify(queryHistory))
  }, [queryHistory])

  useEffect(() => {
    window.localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(savedQueries))
  }, [savedQueries])

  const handleConnectionChange = useCallback(() => {
    connectionGeneration.current += 1
    void disconnectSession()
    setConnection(null)
    setSchema(null)
    setResult(null)
    setIsNLResult(true)
    setLoading(false)
    setError(null)
    if (confirm) confirm.resolve(false)
    setConfirm(null)
    setPendingSQL('')
    setSqlPreview(null)
    setReadOnlyMode(true)
    setSchemaRefreshing(false)
    setSchemaRefreshError(null)
    setSchemaInsertion(null)
    setUndoStack([])
    setQueryMode('nl')
    setWorkspaceResetKey((key) => key + 1)
  }, [confirm])

  const handleConnect = useCallback((params: ConnectionParams, dbSchema: SchemaInfo) => {
    connectionGeneration.current += 1
    // Strip password from React state — credentials are held server-side via session_id
    const { password: _pw, ...safeParams } = params
    setConnection(safeParams as ConnectionParams)
    setSchema(dbSchema)
    setResult(null)
    setSqlPreview(null)
    setLoading(false)
    setSchemaRefreshing(false)
    setReadOnlyMode(true)
    setSchemaRefreshError(null)
    setError(null)
    setPendingSQL('')
    setSchemaInsertion(null)
    setUndoStack([])
    setQueryMode('nl')
    setWorkspaceResetKey((key) => key + 1)
  }, [])

  const askConfirmation = (sql: string): Promise<boolean> =>
    new Promise((resolve) => setConfirm({ sql, resolve }))

  const handleConfirm = (ok: boolean) => {
    confirm?.resolve(ok)
    setConfirm(null)
  }

  const executeWithSafety = async (
    sql: string,
    readOnly: boolean,
  ): Promise<QueryResponse | null> => {
    if (!connection) return null
    try {
      return await executeRawSQL(sql, connection, readOnly)
    } catch (err: unknown) {
      if (!isWriteConfirmationRequired(err)) throw err
      const confirmed = await askConfirmation(sql)
      if (!confirmed) return null
      return await executeRawSQL(sql, connection, false, true)
    }
  }

  const recordQuery = (query: string, mode: 'nl' | 'sql') => {
    const historyEntry: QueryRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      query,
      mode,
      createdAt: new Date().toISOString(),
    }
    setQueryHistory((previous) => [historyEntry, ...previous].slice(0, QUERY_HISTORY_LIMIT))
  }

  const acceptResult = (
    res: QueryResponse,
    mode: 'nl' | 'sql',
    label: string,
    recordUndo = true,
  ) => {
    setResult(res)
    setIsNLResult(mode === 'nl')
    if (recordUndo && res.undo_sql) {
      setUndoStack((previous) => [...previous, { sql: res.undo_sql!, label: label.slice(0, 48) }])
    }
  }

  const handleSubmit = async (q: string, mode: 'nl' | 'sql') => {
    if (!connection) return
    const generation = connectionGeneration.current
    setError(null)
    setResult(null)
    setSqlPreview(null)
    recordQuery(q, mode)
    setLoading(true)
    try {
      if (mode === 'nl') {
        const generated = await generateSQL(q, schema ?? undefined)
        if (generation !== connectionGeneration.current) return
        setSqlPreview({ ...generated, prompt: q })
      } else {
        const res = await executeWithSafety(q, readOnlyMode)
        if (generation !== connectionGeneration.current) return
        if (res) acceptResult(res, 'sql', res.sql)
      }
    } catch (err: unknown) {
      if (generation === connectionGeneration.current) setError(extractError(err))
    } finally {
      if (generation === connectionGeneration.current) setLoading(false)
    }
  }

  const handleRunSqlPreview = async () => {
    if (!connection || !sqlPreview) return
    const generation = connectionGeneration.current
    setError(null)
    setLoading(true)
    try {
      const res = await executeWithSafety(sqlPreview.sql, readOnlyMode)
      if (generation !== connectionGeneration.current) return
      if (!res) return
      acceptResult(res, 'nl', sqlPreview.prompt)
      setSqlPreview(null)
    } catch (err: unknown) {
      if (generation === connectionGeneration.current) setError(extractError(err))
    } finally {
      if (generation === connectionGeneration.current) setLoading(false)
    }
  }

  const handleRefreshSchema = async () => {
    const generation = connectionGeneration.current
    setSchemaRefreshing(true)
    setSchemaRefreshError(null)
    try {
      const nextSchema = await refreshDatabaseSchema()
      if (generation === connectionGeneration.current) setSchema(nextSchema)
    } catch (err: unknown) {
      if (generation === connectionGeneration.current) {
        setSchemaRefreshError(extractError(err))
      }
    } finally {
      if (generation === connectionGeneration.current) setSchemaRefreshing(false)
    }
  }

  const handleInsertSchemaName = (name: string) => {
    schemaInsertionId.current += 1
    setSchemaInsertion({ id: schemaInsertionId.current, name })
  }

  const handleToggleSavedQuery = (entry: QueryRecord) => {
    setSavedQueries((previous) => {
      const exists = previous.some((saved) => saved.mode === entry.mode && saved.query === entry.query)
      return exists
        ? previous.filter((saved) => saved.mode !== entry.mode || saved.query !== entry.query)
        : [entry, ...previous]
    })
  }

  // Pop the top of the undo stack and execute it
  const handleRevert = async () => {
    if (!connection || undoStack.length === 0) return
    const generation = connectionGeneration.current
    const top = undoStack[undoStack.length - 1]
    setUndoStack((prev) => prev.slice(0, -1))
    setError(null)
    setLoading(true)
    try {
      const res = await executeWithSafety(top.sql, readOnlyMode)
      if (!res) {
        if (generation === connectionGeneration.current) {
          setUndoStack((prev) => [...prev, top])
        }
        return
      }
      if (generation !== connectionGeneration.current) return
      acceptResult({ ...res, sql: top.sql }, 'sql', top.label, false)
    } catch (err: unknown) {
      if (generation === connectionGeneration.current) {
        setError(`Revert failed: ${extractError(err)}`)
      }
      // Put the entry back so user can try again
      if (generation === connectionGeneration.current) {
        setUndoStack((prev) => [...prev, top])
      }
    } finally {
      if (generation === connectionGeneration.current) setLoading(false)
    }
  }

  const handleRerunSQL = (sql: string) => {
    setPendingSQL(sql)
    setQueryMode('sql')
    setSqlPreview(null)
  }

  const isConnected = connection !== null

  return (
    <div className="app-shell">
      {/* ── Top Bar ─────────────────────────────────────────────────────── */}
      <header className="topbar" role="banner">
        <div className="topbar-logo">
          <div className="logo-icon" aria-hidden="true">
            <Database size={17} color="#fff" />
          </div>
          <span className="brand-name">SQL Copilot</span>
          <span className="brand-divider" aria-hidden="true" />
          <span className="brand-context">Database workspace</span>
        </div>
        <div className="topbar-status" aria-live="polite">
          <span
            className={`status-dot ${isConnected ? 'connected' : ''}`}
            role="img"
            aria-label={isConnected ? 'Connected' : 'Disconnected'}
          />
          {isConnected
            ? `${connection.db_type.toUpperCase()} · ${connection.database.replace(/.*[\\/]/, '')}`
            : 'Not connected'}
        </div>
      </header>

      {/* ── Main ────────────────────────────────────────────────────────── */}
      <div className="main-content">

        {/* ── Sidebar (fixed 35:75 layout ratio) ─────────────────────────── */}
        <aside
          className="sidebar"
          aria-label="Database connection and schema"
        >
          <div className="sidebar-section">
            <h3>Connection</h3>
            <ConnectionForm
              onConnect={handleConnect}
              onConnectionChange={handleConnectionChange}
              isConnected={isConnected}
              currentConnection={connection}
            />
          </div>
          <div className="sidebar-section" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <h3>Schema {schema && `(${Object.keys(schema).length} tables)`}</h3>
          </div>
          <SchemaViewer
            key={workspaceResetKey}
            schema={schema}
            refreshing={schemaRefreshing}
            refreshError={schemaRefreshError}
            onRefresh={handleRefreshSchema}
            onInsertName={handleInsertSchemaName}
          />
        </aside>

        {/* ── Workspace ──────────────────────────────────────────────────── */}
        <main className="workspace" id="main-workspace" aria-label="Query workspace">

          {/* Query Input (fixed height) */}
          <div className="query-panel">
            <QueryInput
              key={workspaceResetKey}
              mode={queryMode}
              onModeChange={setQueryMode}
              onSubmit={handleSubmit}
              onRevert={handleRevert}
              undoCount={undoStack.length}
              undoLabel={undoStack.length > 0 ? undoStack[undoStack.length - 1].label : ''}
              loading={loading}
              disabled={!isConnected}
              initialSql={pendingSQL}
              history={queryHistory}
              savedQueries={savedQueries}
              onToggleSaved={handleToggleSavedQuery}
              onClearHistory={() => setQueryHistory([])}
              readOnlyMode={readOnlyMode}
              onReadOnlyModeChange={setReadOnlyMode}
              schemaInsertion={schemaInsertion}
            />
          </div>

          {/* Results (takes remaining space) */}
          <div className="results-area" aria-live="polite" aria-label="Query results">
            {(error || loading || sqlPreview || (!result && !error)) && (
              <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto', height: '100%' }}>
                {error && (
                  <div className="alert alert-error" role="alert">
                    <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      <strong>Error</strong>
                      <p style={{ marginTop: 2, opacity: 0.85 }}>{error}</p>
                    </div>
                  </div>
                )}

                {loading && (
                  <div className="loading-state" aria-label="Loading">
                    <div className="spinner spinner-lg" />
                    <p>
                      {queryMode === 'nl'
                        ? 'Generating SQL for review…'
                        : 'Executing SQL…'}
                    </p>
                  </div>
                )}

                {sqlPreview && !loading && (
                  <SqlPreview
                    prompt={sqlPreview.prompt}
                    sql={sqlPreview.sql}
                    isReadOnly={sqlPreview.is_read_only}
                    readOnlyMode={readOnlyMode}
                    loading={loading}
                    onRun={handleRunSqlPreview}
                    onEdit={() => handleRerunSQL(sqlPreview.sql)}
                    onCancel={() => setSqlPreview(null)}
                  />
                )}

                {!loading && !result && !error && !sqlPreview && (
                  <div className="results-empty" aria-label="No results yet">
                    <div className="results-empty-icon" aria-hidden="true">
                      <Database size={22} color="var(--accent-blue)" />
                    </div>
                    <h3>Ready to query</h3>
                    <p>
                      {isConnected
                        ? 'Describe what you need or write SQL. Generated queries are shown for review before they run.'
                        : 'Connect to a database using the panel on the left to get started.'}
                    </p>
                    {isConnected && (
                      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8, width: '100%', maxWidth: 400 }}>
                        {[
                          'Show me all tables and their row counts',
                          'Find the top 10 records with the highest values',
                          'What are the most recent entries?',
                        ].map((hint) => (
                          <button
                            key={hint}
                            className="btn btn-secondary"
                            style={{ fontSize: 12, justifyContent: 'flex-start', textAlign: 'left' }}
                            onClick={() => { setQueryMode('nl'); handleSubmit(hint, 'nl') }}
                          >
                            <span className="hint-label">Try</span> {hint}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!loading && result && !sqlPreview && (
              <ResultsTable
                sql={result.sql}
                columns={result.columns}
                rows={result.rows}
                rowcount={result.rowcount}
                onRerunSQL={handleRerunSQL}
                isNLResult={isNLResult}
                postWriteTable={result.post_write_table}
                postWriteTableError={result.post_write_table_error}
              />
            )}
          </div>

        </main>
      </div>

      {/* ── Destructive SQL Confirmation Modal ──────────────────────────── */}
      {confirm && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div className="modal">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <AlertTriangle size={20} color="var(--accent-red)" />
              <h3 id="confirm-title" style={{ color: 'var(--accent-red)' }}>
              Confirm Write Query
              </h3>
            </div>
            <p>
              This SQL statement may change database data or structure. Review it carefully before execution.
            </p>
            <div className="sql-block" style={{ marginBottom: 20, fontSize: 13 }}>
              <pre style={{ padding: '12px 16px', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', overflowX: 'auto' }}>
                {confirm.sql}
              </pre>
            </div>
            <div className="modal-actions">
              <button id="cancel-confirm-btn"  className="btn btn-secondary" onClick={() => handleConfirm(false)}>Cancel</button>
              <button id="proceed-confirm-btn" className="btn btn-danger"    onClick={() => handleConfirm(true)}>Yes, Execute</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
