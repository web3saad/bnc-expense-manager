#!/usr/bin/env python3
"""BNC Solutions accounts API. Python standard library only, SQLite storage.

Environment:
  BNC_PASSCODE  shared passcode the partners type in (required)
  BNC_ORIGIN    exact site origin allowed by CORS, e.g. https://bnc.example.com
  BNC_DB        database file   (default /var/lib/bnc-accounts/bnc.db)
  BNC_HOST      bind address    (default 127.0.0.1)
  BNC_PORT      bind port       (default 8787)
"""
import datetime
import hmac
import json
import os
import re
import sqlite3
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DB_PATH = os.environ.get("BNC_DB", "/var/lib/bnc-accounts/bnc.db")
PASSCODE = os.environ.get("BNC_PASSCODE", "")
ORIGIN = os.environ.get("BNC_ORIGIN", "").rstrip("/")
HOST = os.environ.get("BNC_HOST", "127.0.0.1")
PORT = int(os.environ.get("BNC_PORT", "8787"))
SEED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed.json")

PARTNERS = ("Jazil", "Saad", "Arshak")
TYPES = ("expense", "income", "payment")
CURRENCIES = ("INR", "AED")

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK(type IN ('expense','income','payment')),
  title TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL CHECK(amount > 0),
  currency TEXT NOT NULL CHECK(currency IN ('INR','AED')),
  partner TEXT NOT NULL,
  to_partner TEXT,
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with db() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript(SCHEMA)
        c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES('aed_rate','25.9')")
        empty = c.execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 0
        if empty and os.path.exists(SEED):
            with open(SEED, encoding="utf-8") as f:
                seed = json.load(f)
            now = int(time.time())
            for i, e in enumerate(seed.get("entries", [])):
                c.execute(
                    "INSERT INTO entries(type,title,amount,currency,partner,to_partner,date,created_at)"
                    " VALUES(?,?,?,?,?,?,?,?)",
                    (e["type"], e["title"], e["amount"], e["currency"], e["by"], e.get("to"), e["date"], now + i),
                )
            if "rate" in seed:
                c.execute("UPDATE settings SET value=? WHERE key='aed_rate'", (str(seed["rate"]),))
            print(f"Seeded {len(seed.get('entries', []))} entries from seed.json", flush=True)


def row_to_dict(r):
    return {"id": r["id"], "type": r["type"], "title": r["title"], "amount": r["amount"],
            "currency": r["currency"], "by": r["partner"], "to": r["to_partner"], "date": r["date"]}


def clean(d):
    if not isinstance(d, dict):
        raise ValueError("Invalid request")
    t = d.get("type")
    if t not in TYPES:
        raise ValueError("Invalid entry type")
    try:
        amount = round(float(d.get("amount")), 2)
    except (TypeError, ValueError):
        raise ValueError("Enter a valid amount")
    if not (0 < amount < 10_000_000):
        raise ValueError("Enter an amount greater than zero")
    cur = d.get("currency", "INR")
    if cur not in CURRENCIES:
        raise ValueError("Invalid currency")
    by = d.get("by")
    if by not in PARTNERS:
        raise ValueError("Pick a partner")
    try:
        date = datetime.date.fromisoformat(str(d.get("date", ""))).isoformat()
    except ValueError:
        raise ValueError("Invalid date")
    title = str(d.get("title") or "").strip()[:80]
    to = None
    if t == "payment":
        to = d.get("to")
        if to not in PARTNERS or to == by:
            raise ValueError("Pick two different partners")
    elif not title:
        raise ValueError("Add a short description")
    return t, title, amount, cur, by, to, date


FAILS = {}  # ip -> [count, window_start]


class Handler(BaseHTTPRequestHandler):
    server_version = "BNC"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path))

    # ----- helpers -----
    def send_json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        self.wfile.write(body)

    def cors(self):
        origin = self.headers.get("Origin", "")
        if ORIGIN and origin == ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Max-Age", "86400")

    def client_ip(self):
        xff = self.headers.get("X-Forwarded-For", "")
        return xff.split(",")[0].strip() or self.client_address[0]

    def authorized(self):
        ip = self.client_ip()
        count, start = FAILS.get(ip, (0, 0))
        if time.time() - start > 900:
            count, start = 0, time.time()
        if count >= 10:
            self.send_json(429, {"error": "Too many wrong attempts. Try again in 15 minutes."})
            return False
        auth = self.headers.get("Authorization", "")
        given = auth[7:] if auth.startswith("Bearer ") else ""
        if hmac.compare_digest(given.encode(), PASSCODE.encode()):
            FAILS.pop(ip, None)
            return True
        FAILS[ip] = (count + 1, start or time.time())
        self.send_json(401, {"error": "Wrong passcode"})
        return False

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 10_000:
            raise ValueError("Request too large")
        return json.loads(self.rfile.read(n) or b"{}")

    # ----- routing -----
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.cors()
        self.end_headers()

    def route(self, method):
        path = self.path.split("?")[0].rstrip("/")
        if path == "/api/health":
            return self.send_json(200, {"ok": True})
        if not path.startswith("/api/"):
            return self.send_json(404, {"error": "Not found"})
        if not self.authorized():
            return
        m = re.fullmatch(r"/api/entries/(\d+)", path)
        with db() as c:
            if method == "GET" and path == "/api/state":
                rows = c.execute("SELECT * FROM entries ORDER BY date DESC, id DESC").fetchall()
                rate = float(c.execute("SELECT value FROM settings WHERE key='aed_rate'").fetchone()[0])
                return self.send_json(200, {"entries": [row_to_dict(r) for r in rows], "rate": rate})
            if method == "POST" and path == "/api/entries":
                t, title, amount, cur, by, to, date = clean(self.body())
                cid = c.execute(
                    "INSERT INTO entries(type,title,amount,currency,partner,to_partner,date,created_at)"
                    " VALUES(?,?,?,?,?,?,?,?)", (t, title, amount, cur, by, to, date, int(time.time()))).lastrowid
                return self.send_json(201, {"id": cid})
            if method == "PUT" and m:
                t, title, amount, cur, by, to, date = clean(self.body())
                n = c.execute(
                    "UPDATE entries SET type=?,title=?,amount=?,currency=?,partner=?,to_partner=?,date=? WHERE id=?",
                    (t, title, amount, cur, by, to, date, int(m.group(1)))).rowcount
                return self.send_json(200 if n else 404, {"ok": bool(n)})
            if method == "DELETE" and m:
                c.execute("DELETE FROM entries WHERE id=?", (int(m.group(1)),))
                return self.send_json(200, {"ok": True})
            if method == "PUT" and path == "/api/rate":
                try:
                    rate = round(float(self.body().get("rate")), 4)
                except (TypeError, ValueError):
                    raise ValueError("Enter a valid rate")
                if not (0 < rate < 1000):
                    raise ValueError("Enter a valid rate")
                c.execute("UPDATE settings SET value=? WHERE key='aed_rate'", (str(rate),))
                return self.send_json(200, {"rate": rate})
        return self.send_json(404, {"error": "Not found"})

    def handle_any(self, method):
        try:
            self.route(method)
        except (ValueError, json.JSONDecodeError) as e:
            self.send_json(400, {"error": str(e) or "Bad request"})
        except Exception as e:  # noqa: BLE001
            sys.stderr.write("ERROR %r\n" % (e,))
            self.send_json(500, {"error": "Server error"})

    def do_GET(self): self.handle_any("GET")
    def do_POST(self): self.handle_any("POST")
    def do_PUT(self): self.handle_any("PUT")
    def do_DELETE(self): self.handle_any("DELETE")


if __name__ == "__main__":
    if len(PASSCODE) < 6:
        sys.exit("Set BNC_PASSCODE (at least 6 characters) before starting.")
    init_db()
    print(f"BNC API listening on {HOST}:{PORT}, database {DB_PATH}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
