# SQL Copilot ⚡

An AI-powered SQL assistant that converts natural language to SQL using **Gemini Helium** (`gemini-helium`), with a light database-workbench UI and a FastAPI backend.

## Features

- 🤖 **Natural language → SQL** — powered by Gemini Helium (`gemini-helium`)
- 🗄️ **Multi-database support** — PostgreSQL, MySQL, SQLite
- 🌳 **Schema explorer** — search tables and columns, refresh metadata, and insert names into the SQL editor
- 🔍 **Syntax-highlighted SQL** display with one-click copy
- 📊 **Paginated results table** for large result sets
- ✏️ **Edit & re-run** AI-generated SQL directly in the editor
- ↩️ **Undo stack** — revert INSERT / UPDATE / DELETE operations
- 🔒 **Safer execution** — read-only mode by default, review generated SQL before running, and confirm write queries
- 🔄 **Mode toggle** — switch between Natural Language and Raw SQL mode
- 🔐 **Session-based connections** — credentials sent once on connect, never in subsequent requests

---

## Project Structure

```
sql-copilot/
├── backend/
│   ├── main.py              # FastAPI application (all routes + logic)
│   ├── benchmark.py         # Performance & accuracy evaluator (40 queries)
│   ├── requirements.txt     # Python dependencies
│   ├── sample_store.db      # Sample SQLite database for quick demo
│   └── .env                 # Environment variables (not committed)
└── frontend/
    ├── src/
    │   ├── App.tsx                    # Root component, state & layout
    │   ├── index.css                  # Global light workbench design system
    │   ├── main.tsx                   # React entry point
    │   ├── api/
    │   │   └── client.ts              # Axios API client (session-aware)
    │   └── components/
    │       ├── ConnectionForm.tsx     # Database connection panel
    │       ├── QueryInput.tsx         # NL / SQL input + mode toggle
    │       ├── SqlPreview.tsx         # Generated SQL review before execution
    │       ├── ResultsTable.tsx       # Syntax-highlighted SQL + data table
    │       └── SchemaViewer.tsx       # Searchable schema browser with refresh and insert actions
    ├── index.html
    ├── vite.config.ts
    ├── tsconfig.json
    └── package.json
```

---

## Prerequisites

| Requirement | Version |
|---|---|
| Python | 3.10 or newer |
| React (Node.js) | Node.js 18 or newer - needed to run the React frontend |
| Gemini API Key | Free at https://aistudio.google.com/ |

> **Database drivers** — `psycopg2-binary` (PostgreSQL) and `pymysql` (MySQL) are included in `requirements.txt`. SQLite is built into Python — no extra install needed.

---

## Installation & Setup

### Step 1 — Get a Gemini API Key

Go to https://aistudio.google.com/, sign in, and create a free API key.

---

### Step 2 — Backend Setup

Open a terminal and run:

```bash
cd backend
```

**Create and activate a virtual environment:**

```bash
# Create
python -m venv venv

# Activate (Windows)
venv\Scripts\activate

# Activate (macOS / Linux)
source venv/bin/activate
```

**Install dependencies:**

```bash
pip install -r requirements.txt
```

**Configure your API key locally** (from the `backend` directory):

Copy `.env.example` to `.env` and set your key in `.env`:

```powershell
Copy-Item .env.example .env
```

The `.env` file is excluded from Git. Never commit your real key.

For deployment, add `GEMINI_API_KEY` to your hosting provider's **backend service** environment variables/secrets, then redeploy. Do not add it to frontend/Vite variables; anything bundled into React is public.

---

### Step 3 — Frontend Setup

Open a **second terminal** and run:

```bash
cd frontend
npm install
```

---

## Running the App

### Terminal 1 — Start the Backend

```bash
cd backend
venv\Scripts\activate
uvicorn main:app --reload --port 8000
```

- API base URL: http://localhost:8000
- Interactive Swagger docs: http://localhost:8000/docs

### Terminal 2 — Start the Frontend

```bash
cd frontend
npm run dev
```

- App URL: http://localhost:5173

Open http://localhost:5173 in your browser and you're ready to go.

---

## Quick Start with the Sample Database

A ready-to-use SQLite database (`backend/sample_store.db`) is included. To connect:

1. Open the app at http://localhost:5173
2. In the **Connection** panel, select **SQLite**
3. Enter the full path to `sample_store.db`, e.g.:
   ```
   C:\Users\YourName\Desktop\sql copliot\backend\sample_store.db
   ```
4. Click **Connect**
5. Try asking: *"Show me all products sorted by price"*

---

## Creating Your Own SQLite Database

```python
import sqlite3

conn = sqlite3.connect("mydb.db")
conn.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, score REAL)")
conn.execute("INSERT INTO users VALUES (1, 'Alice', 'alice@example.com', 98.5)")
conn.execute("INSERT INTO users VALUES (2, 'Bob',   'bob@example.com',   82.1)")
conn.commit()
conn.close()
print("Created mydb.db")
```

Then connect using the full path to `mydb.db`.

---

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check |
| POST | `/api/connect` | Connect to a database — returns `session_id` |
| DELETE | `/api/session/{id}` | Invalidate a session (disconnect) |
| POST | `/api/generate` | Generate SQL for review without executing it |
| POST | `/api/query` | Legacy generate-and-execute route; read-only by default |
| POST | `/api/execute` | Execute SQL with read-only and write-confirmation checks |
| POST | `/api/schema/refresh` | Refresh schema metadata for a session |

### POST /api/connect

```json
{
  "db_type": "postgresql",
  "host": "localhost",
  "port": 5432,
  "database": "mydb",
  "username": "postgres",
  "password": "secret"
}
```

For SQLite, only `db_type` and `database` (file path) are required.

**Response** includes a `session_id` — pass this in all subsequent requests. Credentials are never sent again.

### POST /api/generate

```json
{
  "session_id": "550e8400-e29b-41d4-a716-446655440000",
  "natural_language_query": "Show me the top 10 customers by revenue"
}
```

Returns generated SQL and an `is_read_only` classification. The SQL is not executed until the user reviews and runs it.

### POST /api/execute

```json
{
  "session_id": "550e8400-e29b-41d4-a716-446655440000",
  "sql": "SELECT id, name FROM customers LIMIT 5;",
  "read_only_mode": true
}
```

`read_only_mode` defaults to `true`. Write queries are blocked in that mode. When write mode is enabled, the request must also include `write_confirmed: true` after the user confirms the operation.

### POST /api/schema/refresh

```json
{
  "session_id": "550e8400-e29b-41d4-a716-446655440000"
}
```

Refreshes the active session's table and column metadata.

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | ✅ Yes | Your Gemini API key from Google AI Studio. Set it in `backend\.env` locally or in the backend host's secret settings. |

The local `.env` file lives at `backend\.env` and is excluded from version control by `.gitignore`. `backend\.env.example` is a safe template without a real key.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | FastAPI + Uvicorn |
| AI | Google Gemini Helium (`gemini-helium`, google-genai SDK) |
| Database | SQLAlchemy + psycopg2 / pymysql |
| Frontend | React 18 + TypeScript + Vite |
| Styling | Vanilla CSS (dark design system) |
| HTTP Client | Axios |
| Syntax Highlighting | react-syntax-highlighter |

---

## Security Design

Credentials travel over the wire **only once** — in the `POST /api/connect` request. The server stores the connection URL in a server-side session (1-hour TTL) and returns a UUID `session_id`. All subsequent query and execute requests carry only the `session_id`. The app starts in read-only mode, previews generated SQL before execution, and requires confirmation for writes. This means:

- Passwords never appear in browser network logs for normal query traffic
- Sessions auto-expire after 1 hour of inactivity
- Clients can explicitly disconnect via `DELETE /api/session/{id}`

---

## Performance & Metrics

### Response Time

The estimates below are historical Gemini 2.5 Pro estimates, not measured Gemini Helium results. Run the benchmark with the current model to measure actual latency.

| Query Type | Expected Response Time |
|---|---|
| Simple (e.g. "List all products") | **3 – 6 s** |
| Filter (WHERE, ORDER BY, LIMIT) | **4 – 8 s** |
| Aggregation (GROUP BY, SUM, COUNT) | **6 – 12 s** |
| Multi-table JOIN | **8 – 15 s** |
| Analytical (window functions, LAG, RANK) | **10 – 25 s** |
| Edge cases (anti-joins, data integrity) | **12 – 30 s** |

> Latency is dominated by Gemini's internal reasoning time, not the database or FastAPI layer.

---

### SQL Accuracy

These are historical Gemini 2.5 Pro estimates, not measured Gemini Helium results. Run the benchmark with the current model to measure actual accuracy.

| Tier | Expected Accuracy | Notes |
|---|---|---|
| Simple | **95 – 100%** | Near-perfect on basic SELECTs |
| Filter | **85 – 95%** | Date range formats can vary |
| Aggregation | **80 – 90%** | HAVING clauses occasionally missed |
| Multi-join | **75 – 90%** | 3-table joins may need prompt tuning |
| Analytical | **60 – 80%** | Window functions are the hardest NL-to-SQL task |
| Edge cases | **50 – 75%** | Anti-joins, relational division are genuinely hard |
| **Overall** | **~80 – 88%** | Consistent with Spider / BIRD-SQL benchmark results |

---

### Time Saved vs Writing SQL Manually

| Query Complexity | Manual Time (developer) | SQL Copilot | Time Saved |
|---|---|---|---|
| Simple SELECT | 1 – 2 min | ~5 s | **~97%** |
| Filter + ORDER BY | 2 – 4 min | ~7 s | **~97%** |
| GROUP BY + aggregation | 4 – 8 min | ~10 s | **~98%** |
| Multi-table JOIN | 8 – 20 min | ~12 s | **~98%** |
| Window functions | 15 – 45 min | ~20 s | **~99%** |
| Edge cases / anti-joins | 20 – 60 min | ~25 s | **~99%** |

**For non-developers / analysts with no SQL knowledge** — queries that would require raising a ticket and waiting hours or days can now be answered in under 30 seconds.

Example: A user running 20 queries per day saves approximately **3+ hours per day**.

---

### Running the Benchmark Yourself

The included `benchmark.py` runs 40 real queries across 6 difficulty tiers and measures accuracy, keyword correctness, and latency.

```bash
# Terminal 1 — start the backend
cd backend
venv\Scripts\activate
uvicorn main:app --reload

# Terminal 2 — run the benchmark
venv\Scripts\activate
python benchmark.py

# Optional flags
python benchmark.py --tier simple        # run one tier only
python benchmark.py --save-sql           # include full SQL in JSON output
python benchmark.py --timeout 120        # increase per-query timeout
```

Results are saved to `backend/benchmark_results.json` with per-tier accuracy, latency percentiles (avg, median, P90), and keyword scores.

---

## Troubleshooting

**`ModuleNotFoundError` on startup**
→ Make sure your venv is activated (`venv\Scripts\activate`) and `pip install -r requirements.txt` has been run.

**`401 Unauthorized` from the API**
→ Your session has expired (1-hour TTL). Click **Connect** in the app to start a new session.

**`401 Unauthorized` / Gemini errors**
→ Check that `GEMINI_API_KEY` is set correctly in `backend\.env`.

**CORS errors in the browser**
→ The backend must be running on port 8000. The Vite proxy in `vite.config.ts` handles CORS automatically during development.

**PostgreSQL connection refused**
→ Check that your PostgreSQL server is running and that the host, port, and credentials are correct.

**SQLite path not found**
→ Use the full absolute path, e.g. `C:\Users\YourName\Desktop\sql copliot\backend\sample_store.db`. Backslashes are fine on Windows.

**Frontend shows blank page / network errors**
→ Make sure both the backend (port 8000) and frontend dev server (port 5173) are running at the same time.
