import { useState, useRef, useEffect } from 'react'
import {
  Bookmark,
  Clock3,
  Code2,
  MessageSquare,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'

export type QueryMode = 'nl' | 'sql'

export interface QueryRecord {
  id: string
  query: string
  mode: QueryMode
  createdAt: string
}

export interface SchemaInsertion {
  id: number
  name: string
}

interface QueryInputProps {
  mode: QueryMode
  onModeChange: (mode: QueryMode) => void
  onSubmit: (query: string, mode: QueryMode) => void
  onRevert: () => void
  undoCount: number
  undoLabel: string
  loading: boolean
  disabled: boolean
  initialSql?: string
  history: QueryRecord[]
  savedQueries: QueryRecord[]
  onToggleSaved: (query: QueryRecord) => void
  onClearHistory: () => void
  readOnlyMode: boolean
  onReadOnlyModeChange: (enabled: boolean) => void
  schemaInsertion: SchemaInsertion | null
}

export function QueryInput({
  mode,
  onModeChange,
  onSubmit,
  onRevert,
  undoCount,
  undoLabel,
  loading,
  disabled,
  initialSql = '',
  history,
  savedQueries,
  onToggleSaved,
  onClearHistory,
  readOnlyMode,
  onReadOnlyModeChange,
  schemaInsertion,
}: QueryInputProps) {
  const [nlQuery,  setNlQuery]  = useState('')
  const [rawSql,   setRawSql]   = useState(initialSql)
  const [libraryView, setLibraryView] = useState<'history' | 'saved' | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (initialSql) setRawSql(initialSql)
  }, [initialSql])

  useEffect(() => {
    if (!schemaInsertion) return
    onModeChange('sql')
    setRawSql((previous) => {
      const selection = mode === 'sql' ? textareaRef.current : null
      const start = selection?.selectionStart ?? previous.length
      const end = selection?.selectionEnd ?? previous.length
      const before = previous.slice(0, start)
      const after = previous.slice(end)
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : ''
      const trailingSpace = after && !/^\s/.test(after) ? ' ' : ''
      const inserted = `${leadingSpace}${schemaInsertion.name}${trailingSpace}`
      const next = `${before}${inserted}${after}`
      const cursor = before.length + leadingSpace.length + schemaInsertion.name.length

      window.requestAnimationFrame(() => {
        const textarea = document.querySelector<HTMLTextAreaElement>('#sql-query-input')
        textarea?.focus()
        textarea?.setSelectionRange(cursor, cursor)
      })
      return next
    })
  }, [schemaInsertion?.id])

  const currentValue    = mode === 'nl' ? nlQuery : rawSql
  const setCurrentValue = mode === 'nl' ? setNlQuery : setRawSql

  const handleSubmit = () => {
    if (!currentValue.trim() || loading || disabled) return
    onSubmit(currentValue.trim(), mode)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const handleClear = () => {
    setCurrentValue('')
    textareaRef.current?.focus()
  }

  const loadQuery = (entry: QueryRecord) => {
    onModeChange(entry.mode)
    if (entry.mode === 'nl') setNlQuery(entry.query)
    else setRawSql(entry.query)
    setLibraryView(null)
    textareaRef.current?.focus()
  }

  const isSaved = (entry: QueryRecord) =>
    savedQueries.some((saved) => saved.mode === entry.mode && saved.query === entry.query)

  const libraryItems = libraryView === 'saved' ? savedQueries : history

  const placeholder =
    mode === 'nl'
      ? 'Ask anything in plain English…\ne.g. "Show me the top 10 customers by total revenue" or "How many orders were placed last month?"'
      : 'Write your SQL query here…\ne.g. SELECT customer_id, SUM(amount) FROM orders GROUP BY customer_id ORDER BY 2 DESC LIMIT 10;'

  return (
    <div className="query-area">
      <div className="query-toolbar">
        <div className="query-mode-toggle" role="group" aria-label="Query mode">
          <button
            id="nl-mode-btn"
            className={`mode-btn ${mode === 'nl' ? 'active' : ''}`}
            onClick={() => onModeChange('nl')}
            type="button"
            aria-pressed={mode === 'nl'}
          >
            <MessageSquare size={13} />
            Natural Language
          </button>
          <button
            id="sql-mode-btn"
            className={`mode-btn ${mode === 'sql' ? 'active' : ''}`}
            onClick={() => onModeChange('sql')}
            type="button"
            aria-pressed={mode === 'sql'}
          >
            <Code2 size={13} />
            Raw SQL
          </button>
        </div>
        <div className="query-toolbar-actions">
          <div className="query-library-actions">
            <button
              type="button"
              id="query-history-btn"
              className="btn btn-secondary btn-sm"
              onClick={() => setLibraryView('history')}
            >
              <Clock3 size={12} />
              History
              {history.length > 0 && <span className="library-count">{history.length}</span>}
            </button>
            <button
              type="button"
              id="saved-queries-btn"
              className="btn btn-secondary btn-sm"
              onClick={() => setLibraryView('saved')}
            >
              <Bookmark size={12} />
              Saved
              {savedQueries.length > 0 && <span className="library-count">{savedQueries.length}</span>}
            </button>
          </div>
          <button
            type="button"
            className={`safety-mode-toggle ${readOnlyMode ? 'read-only' : 'write-enabled'}`}
            role="switch"
            aria-checked={readOnlyMode}
            aria-label="Read-only mode"
            title={readOnlyMode ? 'Read-only mode is on' : 'Write mode is on; writes require confirmation'}
            onClick={() => onReadOnlyModeChange(!readOnlyMode)}
            disabled={disabled || loading}
          >
            {readOnlyMode ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
            {readOnlyMode ? 'Read-only' : 'Write mode'}
          </button>
        </div>
      </div>

      {/* Textarea */}
      <div className="query-input-wrapper">
        <textarea
          ref={textareaRef}
          id={mode === 'nl' ? 'nl-query-input' : 'sql-query-input'}
          className={`query-textarea ${mode === 'sql' ? 'mono' : ''}`}
          placeholder={placeholder}
          value={currentValue}
          onChange={(e) => setCurrentValue(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled || loading}
          rows={mode === 'nl' ? 4 : 6}
          spellCheck={mode === 'nl'}
          aria-label={mode === 'nl' ? 'Natural language query' : 'SQL query'}
        />
      </div>

      {/* Actions */}
      <div className="query-actions">
        <span className="query-hint">
          <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">Enter</kbd> to run
          {mode === 'nl' && <>&nbsp;·&nbsp;AI will generate SQL for you</>}
        </span>

        <div className="query-action-buttons">
          {/* Clear */}
          {currentValue && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleClear}
              id="clear-query-btn"
              aria-label="Clear query"
            >
              <RotateCcw size={12} />
              Clear
            </button>
          )}

          {/* ── Revert button ─────────────────────────────────────────── */}
          <div
            className="revert-btn-wrap"
            title={readOnlyMode ? 'Turn off read-only mode to revert changes' : undoCount > 0 ? `Revert: ${undoLabel}` : ''}
          >
            <button
              id="revert-btn"
              type="button"
              className="btn btn-revert"
              onClick={onRevert}
              disabled={undoCount === 0 || loading || disabled || readOnlyMode}
              aria-label={`Revert last operation (${undoCount} available)`}
            >
              {loading && undoCount > 0 ? (
                <span className="spinner" />
              ) : (
                <Undo2 size={13} />
              )}
              Revert
              {undoCount > 0 && (
                <span className="revert-badge" aria-label={`${undoCount} operations to revert`}>
                  {undoCount}
                </span>
              )}
            </button>
          </div>

          {/* Run */}
          <button
            id="run-query-btn"
            type="button"
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={!currentValue.trim() || loading || disabled}
            aria-label="Run query"
          >
            {loading ? (
              <>
                <span className="spinner" />
                {mode === 'nl' ? 'Generating SQL…' : 'Executing…'}
              </>
            ) : (
              <>
                <Play size={13} />
                {mode === 'nl' ? 'Generate & Run' : 'Execute SQL'}
              </>
            )}
          </button>
        </div>
      </div>

      {libraryView && (
        <div className="modal-overlay query-library-overlay" role="dialog" aria-modal="true" aria-labelledby="query-library-title">
          <div className="modal query-library-modal">
            <div className="query-library-header">
              <div>
                <h3 id="query-library-title">
                  {libraryView === 'history' ? 'Query history' : 'Saved queries'}
                </h3>
                <p>Stored in this browser. Select a query to load it into the editor.</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLibraryView(null)}
                aria-label="Close query library"
              >
                <X size={14} />
              </button>
            </div>

            <div className="query-library-tabs" role="tablist" aria-label="Query library">
              <button
                type="button"
                role="tab"
                aria-selected={libraryView === 'history'}
                className={`query-library-tab ${libraryView === 'history' ? 'active' : ''}`}
                onClick={() => setLibraryView('history')}
              >
                <Clock3 size={13} /> History
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={libraryView === 'saved'}
                className={`query-library-tab ${libraryView === 'saved' ? 'active' : ''}`}
                onClick={() => setLibraryView('saved')}
              >
                <Bookmark size={13} /> Saved
              </button>
            </div>

            <div className="query-library-list">
              {libraryItems.length === 0 ? (
                <div className="query-library-empty">
                  {libraryView === 'history'
                    ? 'Queries you run will appear here.'
                    : 'Save a query from your history to keep it here.'}
                </div>
              ) : (
                libraryItems.map((entry) => {
                  const saved = isSaved(entry)
                  return (
                    <div className="query-library-item" key={entry.id}>
                      <div className="query-library-item-copy">
                        <div className="query-library-item-meta">
                          <span className="query-library-mode">
                            {entry.mode === 'nl' ? 'Natural language' : 'SQL'}
                          </span>
                          <time dateTime={entry.createdAt}>
                            {new Date(entry.createdAt).toLocaleString()}
                          </time>
                        </div>
                        <p title={entry.query}>{entry.query}</p>
                      </div>
                      <div className="query-library-item-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => loadQuery(entry)}
                        >
                          <Play size={11} /> Use
                        </button>
                        <button
                          type="button"
                          className={`library-save-btn ${saved ? 'saved' : ''}`}
                          onClick={() => onToggleSaved(entry)}
                          aria-label={saved ? 'Remove saved query' : 'Save query'}
                          title={saved ? 'Remove from saved queries' : 'Save query'}
                        >
                          {libraryView === 'saved'
                            ? <Trash2 size={14} />
                            : <Bookmark size={14} fill={saved ? 'currentColor' : 'none'} />}
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {libraryView === 'history' && history.length > 0 && (
              <div className="query-library-footer">
                <span>{history.length} recent {history.length === 1 ? 'query' : 'queries'}</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onClearHistory}>
                  <Trash2 size={12} /> Clear history
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
