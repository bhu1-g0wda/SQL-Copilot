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
import type { SchemaInfo, TableInfo } from '../api/client'

interface SchemaViewerProps {
  schema: SchemaInfo | null
  refreshing: boolean
  refreshError: string | null
  onRefresh: () => void
  onInsertName: (name: string) => void
}

const GRAPH_NODE_WIDTH = 190
const GRAPH_NODE_BORDER = 1
const GRAPH_HEADER_HEIGHT = 32
const GRAPH_FIELD_HEIGHT = 24
const GRAPH_COLUMN_GAP = 100
const GRAPH_ROW_GAP = 44
const GRAPH_PADDING = 12

interface GraphNode {
  x: number
  y: number
  tableInfo: TableInfo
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
  const graphTableNames = Array.from(new Set(
    filteredRelationships.flatMap((relationship) => [
      relationship.sourceTable,
      relationship.targetTable,
    ]),
  )).filter((tableName) => Boolean(schema?.[tableName]))
  const graphWidth = GRAPH_PADDING * 2 + GRAPH_NODE_WIDTH * 2 + GRAPH_COLUMN_GAP
  const graphNodes = new Map<string, GraphNode>()
  let graphY = GRAPH_PADDING
  for (let rowIndex = 0; rowIndex < Math.ceil(graphTableNames.length / 2); rowIndex += 1) {
    const rowNames = graphTableNames.slice(rowIndex * 2, rowIndex * 2 + 2)
    const rowHeight = Math.max(
      ...rowNames.map((tableName) =>
        GRAPH_NODE_BORDER * 2 + GRAPH_HEADER_HEIGHT
          + (schema?.[tableName]?.columns.length ?? 0) * GRAPH_FIELD_HEIGHT,
      ),
    )
    rowNames.forEach((tableName, columnIndex) => {
      const tableInfo = schema?.[tableName]
      if (!tableInfo) return
      graphNodes.set(tableName, {
        x: GRAPH_PADDING + columnIndex * (GRAPH_NODE_WIDTH + GRAPH_COLUMN_GAP),
        y: graphY,
        tableInfo,
      })
    })
    graphY += rowHeight + GRAPH_ROW_GAP
  }
  const graphHeight = graphTableNames.length > 0
    ? graphY - GRAPH_ROW_GAP + GRAPH_PADDING
    : 0
  const graphEdges = filteredRelationships.flatMap((relationship) => {
    const targetNode = graphNodes.get(relationship.targetTable)
    const sourceNode = graphNodes.get(relationship.sourceTable)
    if (!targetNode || !sourceNode) return []

    return relationship.sourceColumns.flatMap((foreignKeyColumn, columnIndex) => {
      const primaryKeyColumn = relationship.targetColumns[columnIndex]
      if (!primaryKeyColumn) return []
      const targetColumnIndex = targetNode.tableInfo.columns.findIndex(
        (column) => column.name === primaryKeyColumn,
      )
      const sourceColumnIndex = sourceNode.tableInfo.columns.findIndex(
        (column) => column.name === foreignKeyColumn,
      )
      if (targetColumnIndex < 0 || sourceColumnIndex < 0) return []

      const startY = targetNode.y + GRAPH_NODE_BORDER + GRAPH_HEADER_HEIGHT
        + targetColumnIndex * GRAPH_FIELD_HEIGHT + GRAPH_FIELD_HEIGHT / 2
      const endY = sourceNode.y + GRAPH_NODE_BORDER + GRAPH_HEADER_HEIGHT
        + sourceColumnIndex * GRAPH_FIELD_HEIGHT + GRAPH_FIELD_HEIGHT / 2
      let path: string

      if (targetNode.y === sourceNode.y) {
        const targetIsLeft = targetNode.x < sourceNode.x
        const startX = targetIsLeft ? targetNode.x + GRAPH_NODE_WIDTH : targetNode.x
        const endX = targetIsLeft ? sourceNode.x : sourceNode.x + GRAPH_NODE_WIDTH
        const middleX = (startX + endX) / 2
        path = `M ${startX} ${startY} C ${middleX} ${startY}, ${middleX} ${endY}, ${endX} ${endY}`
      } else if (targetNode.x === sourceNode.x) {
        const leftColumn = targetNode.x < graphWidth / 2
        const startX = leftColumn ? targetNode.x + GRAPH_NODE_WIDTH : targetNode.x
        const endX = leftColumn ? sourceNode.x + GRAPH_NODE_WIDTH : sourceNode.x
        const laneX = leftColumn ? startX + 20 : startX - 20
        path = `M ${startX} ${startY} H ${laneX} V ${endY} H ${endX}`
      } else {
        const targetIsLeft = targetNode.x < sourceNode.x
        const startX = targetIsLeft ? targetNode.x + GRAPH_NODE_WIDTH : targetNode.x
        const endX = targetIsLeft ? sourceNode.x : sourceNode.x + GRAPH_NODE_WIDTH
        const laneX = (startX + endX) / 2
        path = `M ${startX} ${startY} H ${laneX} V ${endY} H ${endX}`
      }

      return [{
        id: `${relationship.id}-${columnIndex}`,
        path,
      }]
    })
  })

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
          <div className="schema-relationships">
            <div className="schema-graph-legend" aria-label="Arrow direction: primary key to foreign key">
              <span className="schema-graph-badge pk">PK</span>
              <ArrowRight size={13} aria-hidden="true" />
              <span className="schema-graph-badge fk">FK</span>
              <span>Referenced key to foreign key</span>
            </div>
            <div className="schema-graph-scroll">
              <div
                className="schema-graph-canvas"
                style={{ width: graphWidth, height: graphHeight }}
                role="img"
                aria-label="Table relationship graph with arrows from referenced keys to foreign keys"
              >
                <svg
                  className="schema-graph-edges"
                  width={graphWidth}
                  height={graphHeight}
                  viewBox={`0 0 ${graphWidth} ${graphHeight}`}
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="schema-graph-arrow"
                      markerWidth="8"
                      markerHeight="8"
                      refX="7"
                      refY="4"
                      orient="auto"
                    >
                      <path d="M 0 0 L 8 4 L 0 8 z" />
                    </marker>
                  </defs>
                  {graphEdges.map((edge) => (
                    <path
                      key={edge.id}
                      className="schema-graph-edge"
                      d={edge.path}
                      markerEnd="url(#schema-graph-arrow)"
                    />
                  ))}
                </svg>
                {graphTableNames.map((tableName) => {
                  const node = graphNodes.get(tableName)
                  if (!node) return null
                  return (
                    <div
                      className="schema-graph-node"
                      key={tableName}
                      style={{
                        left: node.x,
                        top: node.y,
                        height: GRAPH_NODE_BORDER * 2 + GRAPH_HEADER_HEIGHT
                          + node.tableInfo.columns.length * GRAPH_FIELD_HEIGHT,
                      }}
                    >
                      <div className="schema-graph-node-header" title={tableName}>
                        <Database size={12} aria-hidden="true" />
                        <strong>{tableName}</strong>
                      </div>
                      {node.tableInfo.columns.map((column) => {
                        const isPrimaryKey = node.tableInfo.primary_keys.includes(column.name)
                        const isForeignKey = node.tableInfo.foreign_keys.some((foreignKey) =>
                          foreignKey.constrained_columns.includes(column.name),
                        )
                        return (
                          <div className="schema-graph-field" key={column.name} title={column.name}>
                            <span>{column.name}</span>
                            <span className="schema-graph-badges">
                              {isPrimaryKey && <span className="schema-graph-badge pk">PK</span>}
                              {isForeignKey && <span className="schema-graph-badge fk">FK</span>}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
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
