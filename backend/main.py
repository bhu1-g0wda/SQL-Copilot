import os
import re
import time
import uuid
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, field_validator
from sqlalchemy import create_engine, text, inspect, MetaData, Table, select
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError
from google import genai
from google.genai import types as genai_types
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="SQL Copilot API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://sql-copilot-eta.vercel.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

gemini_api_key = os.getenv("GEMINI_API_KEY")
if not gemini_api_key:
    raise RuntimeError(
        "GEMINI_API_KEY is required. Set it in the backend environment or backend/.env."
    )

gemini_client = genai.Client(api_key=gemini_api_key)

# ── Session store ────────────────────────────────────────────────────────────
# Maps session_id → {"url": str, "schema": dict, "db_type": str, "expires": float}
_sessions: dict[str, dict] = {}
_SESSION_TTL = 3600  # seconds (1 hour)


def _get_session(session_id: str) -> dict:
    """Retrieve a valid session or raise 401."""
    entry = _sessions.get(session_id)
    if not entry:
        raise HTTPException(status_code=401, detail="Session not found. Please reconnect.")
    if time.time() > entry["expires"]:
        del _sessions[session_id]
        raise HTTPException(status_code=401, detail="Session expired. Please reconnect.")
    # Refresh TTL on use
    entry["expires"] = time.time() + _SESSION_TTL
    return entry


def _purge_expired():
    """Remove expired sessions — called opportunistically on connect."""
    now = time.time()
    expired = [sid for sid, s in _sessions.items() if now > s["expires"]]
    for sid in expired:
        del _sessions[sid]


# ── Models ──────────────────────────────────────────────────────────────────

class ConnectionRequest(BaseModel):
    db_type: str
    host: Optional[str] = "localhost"
    port: Optional[int] = None
    database: str
    username: Optional[str] = None
    password: Optional[str] = None

    @field_validator("db_type")
    @classmethod
    def validate_db_type(cls, v: str) -> str:
        allowed = {"sqlite", "postgresql", "mysql"}
        if v.lower() not in allowed:
            raise ValueError(f"db_type must be one of {allowed}")
        return v.lower()


class QueryRequest(BaseModel):
    """Natural-language → SQL request.

    Accepts either a ``session_id`` (preferred, credentials never sent again)
    or the full connection params for backward compatibility.
    """
    natural_language_query: str
    session_id: Optional[str] = None
    # Legacy / fallback credential fields
    db_type: Optional[str] = None
    host: Optional[str] = "localhost"
    port: Optional[int] = None
    database: Optional[str] = None
    username: Optional[str] = None
    password: Optional[str] = None
    schema_info: Optional[dict] = None
    read_only_mode: bool = True
    write_confirmed: bool = False


class ExecuteRequest(BaseModel):
    """Raw SQL execution request.

    Accepts either a ``session_id`` (preferred) or full connection params.
    """
    sql: str
    session_id: Optional[str] = None
    # Legacy / fallback credential fields
    db_type: Optional[str] = None
    host: Optional[str] = "localhost"
    port: Optional[int] = None
    database: Optional[str] = None
    username: Optional[str] = None
    password: Optional[str] = None
    read_only_mode: bool = True
    write_confirmed: bool = False


class SessionRequest(BaseModel):
    session_id: str


# ── Regex patterns ───────────────────────────────────────────────────────────

_DML_RE      = re.compile(r"^\s*(INSERT|UPDATE|DELETE)\b", re.IGNORECASE)
_INSERT_TBL  = re.compile(r"INSERT\s+INTO\s+[`\"'\[]?(\w+)[`\"'\]]?", re.IGNORECASE)
_UPDATE_TBL  = re.compile(r"UPDATE\s+[`\"'\[]?(\w+)[`\"'\]]?", re.IGNORECASE)
_DELETE_TBL  = re.compile(r"DELETE\s+FROM\s+[`\"'\[]?(\w+)[`\"'\]]?", re.IGNORECASE)
_IDENTIFIER_PATTERN = r"(?:`[^`]+`|\"[^\"]+\"|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)"
_DML_TARGET_RE = re.compile(
    rf"^(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"
    rf"(?P<first>{_IDENTIFIER_PATTERN})(?:\s*\.\s*(?P<second>{_IDENTIFIER_PATTERN}))?",
    re.IGNORECASE,
)
_WHERE_RE    = re.compile(
    r"\bWHERE\b(.+?)(?:\bORDER\s+BY\b|\bLIMIT\b|\bGROUP\s+BY\b|\bHAVING\b|$)",
    re.IGNORECASE | re.DOTALL,
)

_SQL_COMMANDS = {
    "SELECT", "INSERT", "UPDATE", "DELETE", "REPLACE", "MERGE", "CALL",
    "EXEC", "EXECUTE", "CREATE", "ALTER", "DROP", "TRUNCATE", "GRANT",
    "REVOKE", "PRAGMA", "SET", "SHOW", "DESCRIBE", "DESC", "EXPLAIN",
}
_READ_ONLY_COMMANDS = {"SELECT", "SHOW", "DESCRIBE", "DESC"}

# ── Helpers ──────────────────────────────────────────────────────────────────

def build_connection_url(req) -> str | URL:
    db_type = req.db_type.lower()
    if db_type == "sqlite":
        return f"sqlite:///{req.database}"
    elif db_type == "postgresql":
        port = req.port or 5432
        return URL.create(
            "postgresql+psycopg2",
            username=req.username,
            password=req.password,
            host=req.host,
            port=port,
            database=req.database,
        )
    elif db_type == "mysql":
        port = req.port or 3306
        return URL.create(
            "mysql+pymysql",
            username=req.username,
            password=req.password,
            host=req.host,
            port=port,
            database=req.database,
        )
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported db_type: {req.db_type}")


def get_schema(engine) -> dict:
    inspector = inspect(engine)
    schema = {}
    for table_name in inspector.get_table_names():
        columns = [
            {"name": col["name"], "type": str(col["type"]), "nullable": col.get("nullable", True)}
            for col in inspector.get_columns(table_name)
        ]
        pk  = inspector.get_pk_constraint(table_name)
        fks = inspector.get_foreign_keys(table_name)
        schema[table_name] = {
            "columns": columns,
            "primary_keys": pk.get("constrained_columns", []),
            "foreign_keys": [
                {
                    "constrained_columns": fk["constrained_columns"],
                    "referred_table": fk["referred_table"],
                    "referred_columns": fk["referred_columns"],
                }
                for fk in fks
            ],
        }
    return schema


def schema_to_prompt(schema: dict) -> str:
    lines = ["Database Schema:"]
    for table, info in schema.items():
        cols = ", ".join(f"{c['name']} ({c['type']})" for c in info["columns"])
        lines.append(f"  Table `{table}`: {cols}")
        if info["primary_keys"]:
            lines.append(f"    Primary Keys: {', '.join(info['primary_keys'])}")
        if info["foreign_keys"]:
            for fk in info["foreign_keys"]:
                lines.append(f"    FK: {fk['constrained_columns']} -> {fk['referred_table']}({fk['referred_columns']})")
    return "\n".join(lines)


def is_read_only_sql(sql: str) -> bool:
    words: list[str] = []
    depth = 0
    statement_count = 0
    has_statement_content = False
    quote_end: str | None = None
    index = 0

    while index < len(sql):
        char = sql[index]

        if quote_end:
            if char == "\\" and quote_end != "`":
                index += 2
                continue
            if char == quote_end:
                if index + 1 < len(sql) and sql[index + 1] == quote_end:
                    index += 2
                    continue
                quote_end = None
            index += 1
            continue

        if sql.startswith("--", index) or char == "#":
            newline = sql.find("\n", index)
            index = len(sql) if newline == -1 else newline + 1
            continue
        if sql.startswith("/*", index):
            end_comment = sql.find("*/", index + 2)
            if end_comment == -1:
                return False
            index = end_comment + 2
            continue
        if char in ("'", '"', "`"):
            quote_end = char
            has_statement_content = True
            index += 1
            continue
        if char == "[":
            quote_end = "]"
            has_statement_content = True
            index += 1
            continue
        if char == "(":
            depth += 1
            has_statement_content = True
            index += 1
            continue
        if char == ")":
            depth -= 1
            if depth < 0:
                return False
            has_statement_content = True
            index += 1
            continue
        if char == ";" and depth == 0:
            if has_statement_content:
                statement_count += 1
                has_statement_content = False
            index += 1
            continue
        if char.isspace():
            index += 1
            continue

        has_statement_content = True
        if depth == 0 and (char.isalpha() or char == "_"):
            end_word = index + 1
            while end_word < len(sql) and (sql[end_word].isalnum() or sql[end_word] == "_"):
                end_word += 1
            words.append(sql[index:end_word].upper())
            index = end_word
        else:
            index += 1

    if quote_end or depth != 0:
        return False
    if has_statement_content:
        statement_count += 1
    if statement_count != 1 or not words:
        return False

    if words[0] == "WITH":
        command = next((word for word in words[1:] if word in _SQL_COMMANDS), "")
        try:
            command_index = words.index(command, 1)
        except ValueError:
            return False
    else:
        command = words[0]
        command_index = 0

    if command not in _READ_ONLY_COMMANDS:
        return False

    statement_words = words[command_index:]
    if command == "SELECT" and (
        "INTO" in statement_words
        or "LOCK" in statement_words
        or any(
            statement_words[index:index + 2] in (["FOR", "UPDATE"], ["FOR", "SHARE"])
            for index in range(len(statement_words) - 1)
        )
    ):
        return False

    return True


def enforce_sql_safety(sql: str, read_only_mode: bool, write_confirmed: bool) -> bool:
    is_read_only = is_read_only_sql(sql)
    if read_only_mode and not is_read_only:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "READ_ONLY_MODE",
                "message": "This statement is not allowed while read-only mode is enabled.",
            },
        )
    if not is_read_only and not write_confirmed:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "WRITE_CONFIRMATION_REQUIRED",
                "message": "Confirm this write operation before executing it.",
            },
        )
    return is_read_only


def execute_sql(engine, sql: str, read_only: bool = False) -> dict:
    with engine.connect() as conn:
        dialect = conn.dialect.name
        sqlite_guard = False
        if read_only:
            if dialect == "sqlite":
                conn.exec_driver_sql("PRAGMA query_only = ON")
                sqlite_guard = True
            elif dialect == "postgresql":
                conn.exec_driver_sql("SET TRANSACTION READ ONLY")
            elif dialect == "mysql":
                conn.exec_driver_sql("START TRANSACTION READ ONLY")
            else:
                raise ValueError(f"Read-only transactions are unsupported for database: {dialect}")

        try:
            result = conn.execute(text(sql))
            if result.returns_rows:
                columns = list(result.keys())
                rows = [list(row) for row in result.fetchall()]
                response = {"columns": columns, "rows": rows, "rowcount": len(rows)}
            else:
                response = {"columns": [], "rows": [], "rowcount": result.rowcount}
            if read_only:
                conn.rollback()
            else:
                conn.commit()
            return response
        except Exception:
            if read_only:
                conn.rollback()
            raise
        finally:
            if sqlite_guard:
                conn.exec_driver_sql("PRAGMA query_only = OFF")


def _get_dml_target(sql: str) -> tuple[str | None, str] | None:
    statement = sql.lstrip()
    while statement:
        if statement.startswith("--") or statement.startswith("#"):
            newline = statement.find("\n")
            if newline == -1:
                return None
            statement = statement[newline + 1:].lstrip()
        elif statement.startswith("/*"):
            comment_end = statement.find("*/", 2)
            if comment_end == -1:
                return None
            statement = statement[comment_end + 2:].lstrip()
        else:
            break

    match = _DML_TARGET_RE.match(statement)
    if not match:
        return None

    def unquote(identifier: str) -> str:
        if identifier.startswith("`"):
            return identifier[1:-1].replace("``", "`")
        if identifier.startswith('"'):
            return identifier[1:-1].replace('""', '"')
        if identifier.startswith("["):
            return identifier[1:-1].replace("]]", "]")
        return identifier

    first = unquote(match.group("first"))
    second = match.group("second")
    if second:
        return first, unquote(second)
    return None, first


def _post_write_table(engine, sql: str, read_only: bool) -> tuple[dict | None, str | None]:
    if read_only:
        return None, None

    target = _get_dml_target(sql)
    if target is None:
        return None, None

    schema_name, table_name = target
    try:
        table = Table(table_name, MetaData(), schema=schema_name, autoload_with=engine)
        with engine.connect() as conn:
            result = conn.execute(select(table))
            columns = list(result.keys())
            rows = [list(row) for row in result.fetchall()]
        return {
            "table_name": table_name,
            "columns": columns,
            "rows": rows,
            "row_count": len(rows),
        }, None
    except SQLAlchemyError as exc:
        return None, f"Write succeeded, but the current table could not be loaded: {exc}"


def nl_to_sql(natural_language: str, schema: dict, db_type: str) -> str:
    schema_text = schema_to_prompt(schema)
    system_prompt = f"""You are an expert SQL assistant. Convert natural language queries into accurate SQL statements.

{schema_text}

Target database: {db_type}

Rules:
1. Return ONLY the SQL statement — no explanations, no markdown code fences, no commentary.
2. Use proper SQL syntax for the target database ({db_type}).
3. Always alias columns for clarity when using aggregation.
4. For potentially destructive operations (DELETE, DROP, TRUNCATE), include a comment warning.
5. Never use SELECT * unless the user specifically asks for all columns.
6. If the request is ambiguous, make a reasonable assumption and generate the best SQL you can.
"""
    response = gemini_client.models.generate_content(
        model="gemini-2.5-pro",
        contents=natural_language,
        config=genai_types.GenerateContentConfig(
            system_instruction=system_prompt,
            max_output_tokens=8192,
        ),
    )
    # response.text may be None with Gemini 2.5 Pro thinking; fall back to parts
    raw = response.text
    if raw is None:
        parts = [p.text for p in response.candidates[0].content.parts if hasattr(p, "text") and p.text]
        raw = "\n".join(parts)
    sql = raw.strip()
    if sql.startswith("```"):
        lines = sql.split("\n")
        sql = "\n".join(lines[1:-1]).strip()
    return sql


# ── Undo SQL generation ──────────────────────────────────────────────────────

def _quote(v) -> str:
    """Safely quote a Python value for inclusion in SQL."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return str(v)
    # String — escape single quotes by doubling them
    return "'" + str(v).replace("'", "''") + "'"


def _get_pk_cols(engine, table: str) -> list[str]:
    try:
        inspector = inspect(engine)
        return inspector.get_pk_constraint(table).get("constrained_columns", [])
    except Exception:
        return []


def _fetch_rows(engine, table: str, where_clause: str | None) -> tuple[list[str], list[dict]]:
    """SELECT * from table with optional WHERE; returns (cols, list_of_dicts)."""
    sql = f"SELECT * FROM {table}"
    if where_clause:
        sql += f" WHERE {where_clause}"
    with engine.connect() as conn:
        result = conn.execute(text(sql))
        cols = list(result.keys())
        rows = [dict(zip(cols, row)) for row in result.fetchall()]
    return cols, rows


def _extract_where(sql: str) -> str | None:
    m = _WHERE_RE.search(sql)
    return m.group(1).strip() if m else None


def generate_undo_sql(engine, sql: str, db_type: str) -> str | None:
    """
    Generate inverse SQL for a DML statement.
    Must be called BEFORE execution for UPDATE/DELETE.
    Returns None if undo is not possible, or the sentinel '__POST_INSERT__' for INSERTs.
    """
    dml_match = _DML_RE.match(sql)
    if not dml_match:
        return None

    dml = dml_match.group(1).upper()

    # ── UPDATE → capture old values, generate reverse UPDATE ────────────────
    if dml == "UPDATE":
        m = _UPDATE_TBL.search(sql)
        if not m:
            return None
        table = m.group(1)
        pk_cols = _get_pk_cols(engine, table)
        where = _extract_where(sql)
        try:
            cols, rows = _fetch_rows(engine, table, where)
        except Exception:
            return None
        if not rows:
            return None

        parts = []
        for row in rows:
            non_pk = [c for c in cols if c not in pk_cols]
            set_clause = ", ".join(f"{c} = {_quote(row[c])}" for c in non_pk)
            if not set_clause:
                continue
            if pk_cols:
                pk_where = " AND ".join(f"{pk} = {_quote(row[pk])}" for pk in pk_cols)
            else:
                # No PK — use all columns to identify the row
                pk_where = " AND ".join(f"{c} = {_quote(row[c])}" for c in cols)
            parts.append(f"UPDATE {table} SET {set_clause} WHERE {pk_where};")
        return "\n".join(parts) if parts else None

    # ── DELETE → capture rows first, generate INSERT to restore them ─────────
    elif dml == "DELETE":
        m = _DELETE_TBL.search(sql)
        if not m:
            return None
        table = m.group(1)
        where = _extract_where(sql)
        try:
            cols, rows = _fetch_rows(engine, table, where)
        except Exception:
            return None
        if not rows:
            return None

        parts = []
        for row in rows:
            col_list = ", ".join(cols)
            val_list = ", ".join(_quote(row[c]) for c in cols)
            parts.append(f"INSERT INTO {table} ({col_list}) VALUES ({val_list});")
        return "\n".join(parts) if parts else None

    # ── INSERT → handled post-execution ─────────────────────────────────────
    elif dml == "INSERT":
        return "__POST_INSERT__"

    return None


def generate_insert_undo(engine, sql: str, db_type: str) -> str | None:
    """
    Generate DELETE undo for an INSERT — called AFTER the INSERT has been executed.
    Uses last_insert_rowid() (SQLite) or LAST_INSERT_ID() (MySQL).
    """
    m = _INSERT_TBL.search(sql)
    if not m:
        return None
    table = m.group(1)
    pk_cols = _get_pk_cols(engine, table)

    try:
        with engine.connect() as conn:
            db = db_type.lower()
            if db == "sqlite":
                result = conn.execute(text(
                    f"SELECT * FROM {table} WHERE rowid = last_insert_rowid()"
                ))
            elif db == "mysql":
                if not pk_cols:
                    return None
                result = conn.execute(text(
                    f"SELECT * FROM {table} WHERE {pk_cols[0]} = LAST_INSERT_ID()"
                ))
            else:
                # PostgreSQL: RETURNING clause needed in original INSERT to capture easily;
                # fall back to None rather than guessing
                return None

            row_data = result.fetchone()
            if not row_data:
                return None
            cols     = list(result.keys())
            row_dict = dict(zip(cols, row_data))

        if pk_cols:
            where = " AND ".join(f"{pk} = {_quote(row_dict[pk])}" for pk in pk_cols)
        else:
            where = " AND ".join(f"{c} = {_quote(row_dict[c])}" for c in cols)

        return f"DELETE FROM {table} WHERE {where};"
    except Exception:
        return None


# ── Routes ───────────────────────────────────────────────────────────────────

@app.get("/api/health")
def health():
    return {"status": "ok", "message": "SQL Copilot API is running"}


@app.post("/api/connect")
def connect(req: ConnectionRequest):
    """
    Connect to a database, store the connection in a server-side session,
    and return a ``session_id``.  Credentials are never needed again after this call.
    """
    _purge_expired()
    try:
        url    = build_connection_url(req)
        engine = create_engine(url, pool_pre_ping=True)
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        schema = get_schema(engine)
        engine.dispose()
    except SQLAlchemyError as e:
        raise HTTPException(status_code=400, detail=f"Database connection failed: {str(e)}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    session_id = str(uuid.uuid4())
    _sessions[session_id] = {
        "url":     url,
        "schema":  schema,
        "db_type": req.db_type,
        "expires": time.time() + _SESSION_TTL,
    }

    return {
        "success":    True,
        "session_id": session_id,
        "schema":     schema,
        "message":    "Connected successfully",
    }


@app.delete("/api/session/{session_id}")
def delete_session(session_id: str):
    """Explicitly invalidate a session (logout / disconnect)."""
    if session_id not in _sessions:
        raise HTTPException(status_code=404, detail="Session not found.")
    del _sessions[session_id]
    return {"success": True, "message": "Session ended."}


@app.post("/api/schema/refresh")
def refresh_schema(req: SessionRequest):
    session = _get_session(req.session_id)
    try:
        engine = create_engine(session["url"], pool_pre_ping=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Schema refresh failed: {str(e)}")
    try:
        schema = get_schema(engine)
        session["schema"] = schema
        return {"success": True, "schema": schema}
    except SQLAlchemyError as e:
        raise HTTPException(status_code=400, detail=f"Schema refresh failed: {str(e)}")
    finally:
        engine.dispose()


@app.post("/api/generate")
def generate(req: QueryRequest):
    """Generate SQL for review without executing it."""
    if req.session_id:
        session = _get_session(req.session_id)
        url = session["url"]
        db_type = session["db_type"]
        schema = req.schema_info or session["schema"]
    elif req.db_type and req.database:
        url = build_connection_url(req)
        db_type = req.db_type
        schema = req.schema_info or {}
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either a session_id or full connection parameters.",
        )

    try:
        engine = create_engine(url, pool_pre_ping=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    try:
        if not schema:
            schema = get_schema(engine)
        sql = nl_to_sql(req.natural_language_query, schema, db_type)
        return {
            "success": True,
            "sql": sql,
            "is_read_only": is_read_only_sql(sql),
        }
    except SQLAlchemyError as e:
        raise HTTPException(status_code=400, detail=f"SQL generation failed: {str(e)}")
    except Exception as e:
        status = 502 if ("google" in type(e).__module__ or "genai" in type(e).__module__) else 500
        raise HTTPException(status_code=status, detail=str(e) or "Internal server error")
    finally:
        engine.dispose()


@app.post("/api/query")
def query(req: QueryRequest):
    """
    Convert a natural-language query to SQL via Gemini, then execute it.

    Preferred: send ``session_id`` (no credentials in transit).
    Fallback:  send full connection params (legacy; credentials travel in body).
    """
    # ── Resolve connection ───────────────────────────────────────────────────
    if req.session_id:
        session   = _get_session(req.session_id)
        url       = session["url"]
        db_type   = session["db_type"]
        schema    = req.schema_info or session["schema"]
    elif req.db_type and req.database:
        # Legacy fallback — build URL from credentials supplied in request body
        url     = build_connection_url(req)
        db_type = req.db_type
        schema  = req.schema_info or {}
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either a session_id or full connection parameters.",
        )

    try:
        engine = create_engine(url, pool_pre_ping=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        if not schema:
            schema = get_schema(engine)

        sql = nl_to_sql(req.natural_language_query, schema, db_type)
        is_read_only = enforce_sql_safety(sql, req.read_only_mode, req.write_confirmed)

        # Generate undo BEFORE execution — fully isolated, never affects the query
        try:
            undo_sql = generate_undo_sql(engine, sql, db_type)
        except Exception:
            undo_sql = None

        result = execute_sql(engine, sql, read_only=is_read_only)
        post_write_table, post_write_table_error = _post_write_table(
            engine, sql, is_read_only
        )

        # Generate undo AFTER execution (INSERT) — also isolated
        if undo_sql == "__POST_INSERT__":
            try:
                undo_sql = generate_insert_undo(engine, sql, db_type)
            except Exception:
                undo_sql = None

        return {
            "success":  True,
            "sql":      sql,
            "columns":  result["columns"],
            "rows":     result["rows"],
            "rowcount": result["rowcount"],
            "undo_sql": undo_sql,
            "post_write_table": post_write_table,
            "post_write_table_error": post_write_table_error,
        }
    except SQLAlchemyError as e:
        raise HTTPException(status_code=400, detail=f"Query execution failed: {str(e)}")
    except HTTPException:
        raise
    except Exception as e:
        status = 502 if ("google" in type(e).__module__ or "genai" in type(e).__module__) else 500
        raise HTTPException(status_code=status, detail=str(e) or "Internal server error")
    finally:
        engine.dispose()


@app.post("/api/execute")
def execute(req: ExecuteRequest):
    """
    Execute raw SQL.

    Preferred: send ``session_id`` (no credentials in transit).
    Fallback:  send full connection params (legacy).
    """
    # ── Resolve connection ───────────────────────────────────────────────────
    if req.session_id:
        session = _get_session(req.session_id)
        url     = session["url"]
        db_type = session["db_type"]
    elif req.db_type and req.database:
        url     = build_connection_url(req)
        db_type = req.db_type
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either a session_id or full connection parameters.",
        )

    try:
        engine = create_engine(url, pool_pre_ping=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        is_read_only = enforce_sql_safety(req.sql, req.read_only_mode, req.write_confirmed)

        # Generate undo BEFORE execution — fully isolated, never affects the query
        try:
            undo_sql = generate_undo_sql(engine, req.sql, db_type)
        except Exception:
            undo_sql = None

        result = execute_sql(engine, req.sql, read_only=is_read_only)
        post_write_table, post_write_table_error = _post_write_table(
            engine, req.sql, is_read_only
        )

        # Generate undo AFTER execution (INSERT) — also isolated
        if undo_sql == "__POST_INSERT__":
            try:
                undo_sql = generate_insert_undo(engine, req.sql, db_type)
            except Exception:
                undo_sql = None

        return {
            "success":  True,
            "sql":      req.sql,
            "columns":  result["columns"],
            "rows":     result["rows"],
            "rowcount": result["rowcount"],
            "undo_sql": undo_sql,
            "post_write_table": post_write_table,
            "post_write_table_error": post_write_table_error,
        }
    except SQLAlchemyError as e:
        raise HTTPException(status_code=400, detail=f"SQL execution failed: {str(e)}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e) or "Internal server error")
    finally:
        engine.dispose()
