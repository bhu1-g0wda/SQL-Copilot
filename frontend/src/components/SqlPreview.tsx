import { AlertTriangle, Code2, Pencil, Play, ShieldCheck, X } from 'lucide-react'

interface SqlPreviewProps {
  prompt: string
  sql: string
  isReadOnly: boolean
  readOnlyMode: boolean
  loading: boolean
  onRun: () => void
  onEdit: () => void
  onCancel: () => void
}

export function SqlPreview({
  prompt,
  sql,
  isReadOnly,
  readOnlyMode,
  loading,
  onRun,
  onEdit,
  onCancel,
}: SqlPreviewProps) {
  const blockedByReadOnly = readOnlyMode && !isReadOnly

  return (
    <section className="sql-review" aria-labelledby="sql-review-title">
      <header className="sql-review-header">
        <div>
          <span className="sql-review-eyebrow">Review before execution</span>
          <h2 id="sql-review-title"><Code2 size={16} /> Generated SQL</h2>
        </div>
        <span className={`sql-review-badge ${isReadOnly ? 'safe' : 'write'}`}>
          {isReadOnly ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
          {isReadOnly ? 'Read-only query' : 'May modify data'}
        </span>
      </header>

      <div className="sql-review-prompt">
        <span>Your request</span>
        <p>{prompt}</p>
      </div>

      <pre className="sql-review-code"><code>{sql}</code></pre>

      {blockedByReadOnly && (
        <p className="sql-review-notice" role="status">
          Read-only mode is on. Turn it off to run a query that may change data.
        </p>
      )}
      {!isReadOnly && !readOnlyMode && (
        <p className="sql-review-notice warning" role="status">
          You’ll be asked to confirm before this query can change data.
        </p>
      )}

      <footer className="sql-review-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={loading}>
          <X size={13} /> Discard
        </button>
        <button type="button" className="btn btn-secondary" onClick={onEdit} disabled={loading}>
          <Pencil size={13} /> Edit SQL
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onRun}
          disabled={loading || blockedByReadOnly}
        >
          {loading ? <span className="spinner" /> : <Play size={13} />}
          Run reviewed SQL
        </button>
      </footer>
    </section>
  )
}
