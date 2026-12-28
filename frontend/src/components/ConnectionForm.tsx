import { useState } from 'react'
import { Database, Plug, Eye, EyeOff } from 'lucide-react'
import type { ConnectionParams, SchemaInfo } from '../api/client'
import { connectToDatabase } from '../api/client'

interface ConnectionFormProps {
  onConnect: (params: ConnectionParams, schema: SchemaInfo) => void
  onConnectionChange: () => void
  isConnected: boolean
  currentConnection: ConnectionParams | null
}

const DB_DEFAULTS: Record<string, { port: number; placeholder: string }> = {
  postgresql: { port: 5432, placeholder: 'localhost' },
  mysql:      { port: 3306, placeholder: 'localhost' },
  sqlite:     { port: 0,    placeholder: '/path/to/database.db' },
}

export function ConnectionForm({
  onConnect,
  onConnectionChange,
  isConnected,
  currentConnection,
}: ConnectionFormProps) {
  const initialDbType = currentConnection?.db_type ?? 'postgresql'
  const [dbType,   setDbType]   = useState(initialDbType)
  const [host,     setHost]     = useState(currentConnection?.host       ?? 'localhost')
  const [port,     setPort]     = useState<string>(
    currentConnection?.port?.toString() ?? DB_DEFAULTS[initialDbType]?.port.toString() ?? '',
  )
  const [database, setDatabase] = useState(currentConnection?.database  ?? '')
  const [username, setUsername] = useState(currentConnection?.username  ?? '')
  const [password, setPassword] = useState(currentConnection?.password  ?? '')
  const [showPass, setShowPass] = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [error,    setError]    = useState<string | null>(null)

  const isSQLite = dbType === 'sqlite'

  const handleDbTypeChange = (t: string) => {
    if (t === dbType) return
    setDbType(t)
    setHost(t === 'sqlite' ? '' : 'localhost')
    setDatabase('')
    setUsername('')
    setPassword('')
    setShowPass(false)
    setPort(DB_DEFAULTS[t]?.port?.toString() ?? '')
    setError(null)
    onConnectionChange()
  }

  const handleDatabaseChange = (value: string) => {
    if (isConnected && currentConnection?.database !== value) {
      setHost('')
      setPort(DB_DEFAULTS[dbType]?.port?.toString() ?? '')
      setUsername('')
      setPassword('')
      setShowPass(false)
      onConnectionChange()
    }
    setDatabase(value)
    setError(null)
  }

  const invalidateConnection = () => {
    if (isConnected) onConnectionChange()
  }

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const params: ConnectionParams = {
        db_type: dbType,
        database,
        ...(isSQLite ? {} : {
          host,
          port: port ? parseInt(port) : undefined,
          username,
          password,
        }),
      }
      const result = await connectToDatabase(params)
      onConnect(params, result.schema)
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ??
        'Connection failed. Check credentials and try again.'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form className="conn-form" onSubmit={handleConnect} id="connection-form">
      {/* DB Type */}
      <div className="form-group">
        <label className="form-label" htmlFor="db-type-select">Database</label>
        <select
          id="db-type-select"
          className="form-select"
          value={dbType}
          disabled={loading}
          onChange={(e) => handleDbTypeChange(e.target.value)}
        >
          <option value="postgresql">PostgreSQL</option>
          <option value="mysql">MySQL</option>
          <option value="sqlite">SQLite</option>
        </select>
      </div>

      {/* Database / File */}
      <div className="form-group">
        <label className="form-label" htmlFor="database-input">
          {isSQLite ? 'File Path' : 'Database Name'}
        </label>
        <input
          id="database-input"
          className="form-input"
          type="text"
          placeholder={isSQLite ? '/path/to/db.sqlite' : 'my_database'}
          value={database}
          disabled={loading}
          onChange={(e) => handleDatabaseChange(e.target.value)}
          required
        />
      </div>

      {!isSQLite && (
        <>
          {/* Host + Port */}
          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="host-input">Host</label>
              <input
                id="host-input"
                className="form-input"
                type="text"
                placeholder="localhost"
                value={host}
                required
                disabled={loading}
                onChange={(e) => {
                  invalidateConnection()
                  setHost(e.target.value)
                  setError(null)
                }}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="port-input">Port</label>
              <input
                id="port-input"
                className="form-input port-input"
                type="number"
                inputMode="numeric"
                placeholder={DB_DEFAULTS[dbType]?.port?.toString()}
                value={port}
                disabled={loading}
                onChange={(e) => {
                  invalidateConnection()
                  setPort(e.target.value)
                  setError(null)
                }}
              />
            </div>
          </div>

          {/* User */}
          <div className="form-group">
            <label className="form-label" htmlFor="username-input">Username</label>
            <input
              id="username-input"
              className="form-input"
              type="text"
              placeholder="postgres"
              value={username}
              disabled={loading}
              onChange={(e) => {
                invalidateConnection()
                setUsername(e.target.value)
                setError(null)
              }}
            />
          </div>

          {/* Password */}
          <div className="form-group">
            <label className="form-label" htmlFor="password-input">Password</label>
            <div style={{ position: 'relative' }}>
              <input
                id="password-input"
                className="form-input"
                type={showPass ? 'text' : 'password'}
                placeholder="••••••••"
                value={password}
                disabled={loading}
                onChange={(e) => {
                  invalidateConnection()
                  setPassword(e.target.value)
                  setError(null)
                }}
                style={{ paddingRight: 36 }}
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => setShowPass((p) => !p)}
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                }}
                aria-label={showPass ? 'Hide password' : 'Show password'}
              >
                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
        </>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <Database size={14} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <button
        type="submit"
        id="connect-btn"
        className="btn btn-primary"
        disabled={loading || !database}
        style={{ marginTop: 4 }}
      >
        {loading ? (
          <>
            <span className="spinner" />
            Connecting…
          </>
        ) : (
          <>
            <Plug size={14} />
            {isConnected ? 'Reconnect' : 'Connect'}
          </>
        )}
      </button>

      {isConnected && (
        <div className="alert alert-success" role="status">
          ✓ Connected to <strong>{currentConnection?.database.replace(/.*[\\/]/, '')}</strong>
        </div>
      )}
    </form>
  )
}
