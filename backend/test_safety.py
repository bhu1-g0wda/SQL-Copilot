import os
import time

os.environ.setdefault("GEMINI_API_KEY", "test-api-key")

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

import main
from main import (
    ExecuteRequest,
    QueryRequest,
    SessionRequest,
    enforce_sql_safety,
    execute_sql,
    is_read_only_sql,
)


def create_test_session(tmp_path, session_id):
    database = tmp_path / "session.db"
    url = f"sqlite:///{database.as_posix()}"
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT)"))
        conn.execute(text("INSERT INTO records (id, value) VALUES (1, 'original')"))
    schema = main.get_schema(engine)
    engine.dispose()
    main._sessions[session_id] = {
        "url": url,
        "schema": schema,
        "db_type": "sqlite",
        "expires": time.time() + 60,
    }
    return url


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ("SELECT id FROM records", True),
        ("-- query\nWITH recent AS (SELECT id FROM records) SELECT id FROM recent;", True),
        ("SHOW TABLES", True),
        ("SELECT 'DELETE; DROP' AS sample", True),
        ("INSERT INTO records (id) VALUES (1)", False),
        ("WITH recent AS (SELECT id FROM records) DELETE FROM records", False),
        ("SELECT id INTO backup FROM records", False),
        ("SELECT 1; DROP TABLE records", False),
    ],
)
def test_read_only_sql_classification(sql, expected):
    assert is_read_only_sql(sql) is expected


def test_writes_require_read_only_mode_off_and_confirmation():
    with pytest.raises(HTTPException) as read_only_error:
        enforce_sql_safety("UPDATE records SET id = 1", True, True)
    assert read_only_error.value.status_code == 403

    with pytest.raises(HTTPException) as confirmation_error:
        enforce_sql_safety("UPDATE records SET id = 1", False, False)
    assert confirmation_error.value.status_code == 409

    assert enforce_sql_safety("UPDATE records SET id = 1", False, True) is False


def test_dml_target_supports_comments_and_qualified_identifiers():
    assert main._get_dml_target('/* update */ UPDATE "records" SET value = 1') == (
        None,
        "records",
    )
    assert main._get_dml_target("DELETE FROM main.records WHERE id = 1") == (
        "main",
        "records",
    )


def test_sqlite_read_only_execution_blocks_writes_and_resets_connection(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'safety.db'}")
    try:
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE records (id INTEGER PRIMARY KEY)"))
            conn.execute(text("INSERT INTO records (id) VALUES (1)"))

        result = execute_sql(engine, "SELECT id FROM records", read_only=True)
        assert result["rows"] == [[1]]

        with pytest.raises(SQLAlchemyError):
            execute_sql(engine, "INSERT INTO records (id) VALUES (2)", read_only=True)

        result = execute_sql(engine, "INSERT INTO records (id) VALUES (2)")
        assert result["rowcount"] == 1
    finally:
        engine.dispose()


def test_generate_returns_sql_without_executing_it(monkeypatch, tmp_path):
    session_id = "generate-preview-test"
    url = create_test_session(tmp_path, session_id)
    monkeypatch.setattr(main, "nl_to_sql", lambda *_: "UPDATE records SET value = 'changed'")
    try:
        response = main.generate(QueryRequest(
            session_id=session_id,
            natural_language_query="Change the value",
        ))
        assert response["is_read_only"] is False

        engine = create_engine(url)
        with engine.connect() as conn:
            value = conn.execute(text("SELECT value FROM records WHERE id = 1")).scalar_one()
        engine.dispose()
        assert value == "original"
    finally:
        main._sessions.pop(session_id, None)


def test_schema_refresh_updates_the_session_schema(tmp_path):
    session_id = "schema-refresh-test"
    url = create_test_session(tmp_path, session_id)
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE new_records (id INTEGER PRIMARY KEY)"))
    engine.dispose()

    try:
        response = main.refresh_schema(SessionRequest(session_id=session_id))
        assert "new_records" in response["schema"]
        assert "new_records" in main._sessions[session_id]["schema"]
    finally:
        main._sessions.pop(session_id, None)


def test_execute_endpoint_enforces_read_only_and_confirmation(tmp_path):
    session_id = "execute-safety-test"
    url = create_test_session(tmp_path, session_id)
    try:
        request = ExecuteRequest(
            session_id=session_id,
            sql="UPDATE records SET value = 'changed'",
        )
        with pytest.raises(HTTPException) as read_only_error:
            main.execute(request)
        assert read_only_error.value.status_code == 403

        request.read_only_mode = False
        with pytest.raises(HTTPException) as confirmation_error:
            main.execute(request)
        assert confirmation_error.value.status_code == 409

        request.write_confirmed = True
        response = main.execute(request)
        assert response["rowcount"] == 1
        assert response["post_write_table"] == {
            "table_name": "records",
            "columns": ["id", "value"],
            "rows": [[1, "changed"]],
            "row_count": 1,
        }
        assert response["post_write_table_error"] is None

        engine = create_engine(url)
        with engine.connect() as conn:
            value = conn.execute(text("SELECT value FROM records WHERE id = 1")).scalar_one()
        engine.dispose()
        assert value == "changed"
    finally:
        main._sessions.pop(session_id, None)
