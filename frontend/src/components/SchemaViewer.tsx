import { useState } from 'react'
import {
  ArrowRight,
  Copy,
  Database,
  ChevronRight,
  GitFork,
  Key,
  Link,
  RefreshCw,
  Search,
} from 'lucide-react'
import type { SchemaInfo } from '../api/client'

interface SchemaViewerProps {
  schema: SchemaInfo | null
  refreshing: boolean
  refreshError: string | null
  onRefresh: () => void
  onInsertName: (name: string) => void
}

export function SchemaViewer({
  schema,
  refreshing,
  refreshError,
  onRefresh,
  onInsertName,
}: SchemaViewerProps) {
  const [openTables, setOpenTables] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [showRelationships, setShowRelationships] = useState(false)

  const toggleTable = (name: string) => {
    setOpenTables((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const query = appliedSearch.toLowerCase()
  const tableNames = schema ? Object.keys(schema) : []
  const filteredTables = schema
    ? tableNames.filter((tableName) =>
        tableName.toLowerCase().includes(query)
        || schema[tableName].columns.some((column) => column.name.toLowerCase().includes(query)),
      )
    : []
  const relationships = schema
    ? Object.entries(schema).flatMap(([tableName, tableInfo]) =>
        tableInfo.foreign_keys.map((foreignKey, index) => ({
          id: `${tableName}-${index}`,
          sourceTable: tableName,
          sourceColumns: foreignKey.constrained_columns,
          targetTable: foreignKey.referred_table,
          targetColumns: foreignKey.referred_columns,
        })),
      )
    : []
  const filteredRelationships = relationships.filter((relationship) =>
    [
      relationship.sourceTable,
      ...relationship.sourceColumns,
      relationship.targetTable,
      ...relationship.targetColumns,
    ].some((value) => value.toLowerCase().includes(query)),
  )
  return (
    <div className="schema-browser">
      <div className="schema-tools">
        <label className="schema-search">
          <input
            type="search"
            aria-label="Search tables and columns"
            placeholder="Search tables and columns"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                setAppliedSearch(search.trim())
              }
            }}
          />
        </label>
        <button
          type="button"
          className={`schema-search-toggle ${appliedSearch ? 'active' : ''}`}
          onClick={() => setAppliedSearch(search.trim())}
          aria-label="Search tables and columns"
          title="Apply table and column search"
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          className="schema-refresh-btn"
          onClick={onRefresh}
          disabled={!schema || refreshing}
          aria-label="Refresh database schema"
          title="Refresh schema"
        >
          <RefreshCw size={14} className={refreshing ? 'refreshing' : ''} />
        </button>
      </div>
      <div className="schema-view-actions">
        <button
          type="button"
          className={`schema-relationships-toggle ${showRelationships ? 'active' : ''}`}
          onClick={() => setShowRelationships((show) => !show)}
          disabled={!schema}
          aria-pressed={showRelationships}
          title="Toggle table relationships"
        >
          <GitFork size={13} className="schema-relationships-icon" />
          {showRelationships ? 'Tables' : 'Relationships'}
        </button>
      </div>

      {refreshError && (
        <div className="alert alert-error schema-refresh-error" role="alert">
          {refreshError}
        </div>
      )}

      {!schema ? (
        <div className="schema-empty">
          <Database size={20} className="schema-empty-icon" aria-hidden="true" />
          <p>Connect to a database to explore its schema</p>
        </div>
      ) : tableNames.length === 0 ? (
        <div className="schema-empty">
          <Database size={20} className="schema-empty-icon" aria-hidden="true" />
          <p>No tables found in this database</p>
        </div>
      ) : showRelationships ? (
        relationships.length === 0 ? (
          <div className="schema-empty">
            <GitFork
              size={18}
              className="schema-empty-icon schema-relationships-icon"
              aria-hidden="true"
            />
            <p>No foreign-key relationships found in this database</p>
          </div>
        ) : filteredRelationships.length === 0 ? (
          <div className="schema-empty">
            <Search size={18} className="schema-empty-icon" aria-hidden="true" />
            <p>No relationships match “{appliedSearch}”</p>
          </div>
        ) : (
          <div className="schema-relationships" aria-label="Table relationships">
            {filteredRelationships.map((relationship) => (
              <div className="schema-relationship" key={relationship.id}>
                <div className="schema-relationship-endpoint">
                  <strong>{relationship.sourceTable}</strong>
                  <span>{relationship.sourceColumns.join(', ')}</span>
                </div>
                <div className="schema-relationship-arrow" aria-label="references">
                  <ArrowRight size={13} aria-hidden="true" />
                  <span>references</span>
                </div>
                <div className="schema-relationship-endpoint">
                  <strong>{relationship.targetTable}</strong>
                  <span>{relationship.targetColumns.join(', ')}</span>
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredTables.length === 0 ? (
        <div className="schema-empty">
          <Search size={18} className="schema-empty-icon" aria-hidden="true" />
          <p>No tables or columns match “{appliedSearch}”</p>
        </div>
      ) : (
        <div className="schema-tree">
          {filteredTables.map((tableName) => {
            const tableInfo = schema[tableName]
            const columnsId = `schema-columns-${encodeURIComponent(tableName)}`
            const tableMatches = tableName.toLowerCase().includes(query)
            const visibleColumns = !query || tableMatches
              ? tableInfo.columns
              : tableInfo.columns.filter((column) => column.name.toLowerCase().includes(query))
            const isOpen = Boolean(query) || openTables.has(tableName)
            return (
              <div key={tableName} className="table-node">
                <button
                  type="button"
                  className={`table-header ${isOpen ? 'open' : ''}`}
                  onClick={() => toggleTable(tableName)}
                  aria-expanded={isOpen}
                  aria-controls={columnsId}
                >
                  <ChevronRight
                    size={14}
                    className={`table-chevron ${isOpen ? 'open' : ''}`}
                  />
                  <Database size={14} className="table-icon" />
                  <span className="table-name">{tableName}</span>
                  <span className="table-count">{tableInfo.columns.length}</span>
                </button>
                {isOpen && (
                  <div className="column-list" id={columnsId}>
                    {visibleColumns.map((col) => {
                      const isPK = tableInfo.primary_keys.includes(col.name)
                      const isFK = tableInfo.foreign_keys.some((fk) =>
                        fk.constrained_columns.includes(col.name),
                      )
                      return (
                        <div key={col.name} className="column-item">
                          {isPK ? (
                            <Key size={11} className="column-icon pk" />
                          ) : isFK ? (
                            <Link size={11} className="column-icon" style={{ color: 'var(--accent-cyan)' }} />
                          ) : (
                            <span style={{ width: 11 }} />
                          )}
                          <span className="column-name">{col.name}</span>
                          <span className="column-type">
                            {col.type.length > 16
                              ? col.type.slice(0, 16) + '…'
                              : col.type}
                          </span>
                          <button
                            type="button"
                            className="schema-copy-btn"
                            onClick={() => onInsertName(col.name)}
                            aria-label={`Insert column name ${col.name} into SQL editor`}
                            title="Insert column name into SQL editor"
                          >
                            <Copy size={11} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
