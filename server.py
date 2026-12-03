#!/usr/bin/env python3
"""Tiny local web server and streaming proxy for the Radxa Ollama instance."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
import sqlite3
import time
import json
import mimetypes
import os

ROOT = Path(__file__).resolve().parent / "dist"
OLLAMA = "http://127.0.0.1:11434"
HOST = os.environ.get("RADXA_CHAT_HOST", "0.0.0.0")
PORT = int(os.environ.get("RADXA_CHAT_PORT", "7860"))
ALLOWED_MODELS = {
    "huihui_ai/qwen3.5-abliterated:2B-q4_K",
    "huihui_ai/qwen3.5-abliterated:4B-q4_K",
}
DB_PATH = os.environ.get("RADXA_CHAT_JOBS_DB", "/run/cyberdeck-ai/jobs.sqlite3")
JOBS_LOCK = Lock()
WORKERS = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ollama-job")


def db_connect():
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_jobs():
    with db_connect() as conn:
        # Runtime state lives in /run (RAM); avoid a separate WAL file.
        conn.execute("PRAGMA journal_mode=MEMORY")
        conn.execute("PRAGMA synchronous=OFF")
        conn.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, model TEXT NOT NULL, messages TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', created REAL NOT NULL, updated REAL NOT NULL)")
        # Keep only a tiny recovery window. The device never stores chat history long-term.
        conn.execute("DELETE FROM jobs WHERE status IN ('completed','failed') AND updated < ?", (time.time() - 3600,))
        conn.execute("UPDATE jobs SET status='failed', error='Radxa перезапустилась во время генерации.', updated=? WHERE status IN ('queued','running')", (time.time(),))


def run_job(job_id):
    with db_connect() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not row or row["status"] != "queued":
            return
        model, messages = row["model"], json.loads(row["messages"])
        conn.execute("UPDATE jobs SET status='running', updated=? WHERE id=?", (time.time(), job_id))
    try:
        body = json.dumps({"model": model, "messages": messages, "stream": True, "think": False, "keep_alive": "10m",
            "options": {"temperature": 0.7, "top_k": 20, "top_p": 0.95, "min_p": 0.05, "repeat_penalty": 1.05,
                        "num_ctx": 4096, "num_predict": 1024, "num_thread": 4, "num_batch": 256}}).encode()
        req = Request(OLLAMA + "/api/chat", data=body, headers={"Content-Type": "application/json"})
        answer = ""
        with urlopen(req, timeout=600) as upstream:
            for line in upstream:
                obj = json.loads(line)
                if obj.get("error"):
                    raise RuntimeError(str(obj["error"]))
                answer += obj.get("message", {}).get("content", "")
                with db_connect() as conn:
                    conn.execute("UPDATE jobs SET answer=?, updated=? WHERE id=?", (answer, time.time(), job_id))
                if obj.get("done"):
                    break
        with db_connect() as conn:
            conn.execute("UPDATE jobs SET status='completed', updated=? WHERE id=?", (time.time(), job_id))
            conn.execute("DELETE FROM jobs WHERE status IN ('completed','failed') AND updated < ?", (time.time() - 3600,))
    except Exception as exc:
        with db_connect() as conn:
            conn.execute("UPDATE jobs SET status='failed', error=?, updated=? WHERE id=?", (str(exc)[:240], time.time(), job_id))


class Handler(BaseHTTPRequestHandler):
    server_version = "RadxaChat/1.0"

    def log_message(self, fmt, *args):
        return

    def send_json(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            try:
                with urlopen(OLLAMA + "/api/tags", timeout=4) as response:
                    models = json.load(response).get("models", [])
                return self.send_json(200, {"ok": True, "models": [m.get("name") for m in models]})
            except Exception as exc:
                return self.send_json(503, {"ok": False, "error": str(exc)[:180]})
        if self.path.startswith("/api/jobs/"):
            job_id = self.path.rsplit("/", 1)[-1]
            with db_connect() as conn:
                job = conn.execute("SELECT id,model,answer,status,error FROM jobs WHERE id=?", (job_id,)).fetchone()
            if not job:
                return self.send_json(404, {"error": "Задание не найдено"})
            return self.send_json(200, dict(job))
        path = self.path.split("?", 1)[0]
        if path == "/":
            path = "/index.html"
        target = (ROOT / path.lstrip("/")).resolve()
        if ROOT not in target.parents and target != ROOT:
            return self.send_error(404)
        if not target.is_file():
            return self.send_error(404)
        content = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(str(target))[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache" if target.name == "index.html" else "public, max-age=31536000, immutable")
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        if self.path not in ("/api/chat", "/api/jobs"):
            return self.send_error(404)
        if int(self.headers.get("Content-Length", "0")) > 1_000_000:
            return self.send_json(413, {"error": "Запрос слишком большой"})
        try:
            payload = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            model = payload.get("model")
            messages = payload.get("messages")
            if model not in ALLOWED_MODELS or not isinstance(messages, list) or not messages:
                return self.send_json(400, {"error": "Некорректная модель или история сообщений"})
            clean_messages = []
            for msg in messages[-40:]:
                role, content = msg.get("role"), msg.get("content")
                if role not in ("user", "assistant") or not isinstance(content, str):
                    continue
                clean_messages.append({"role": role, "content": content[:100_000]})
            if not clean_messages or clean_messages[-1]["role"] != "user":
                return self.send_json(400, {"error": "Последнее сообщение должно быть от пользователя"})
            if self.path == "/api/jobs":
                request_id = payload.get("request_id")
                if not isinstance(request_id, str) or not request_id or len(request_id) > 100:
                    return self.send_json(400, {"error": "Неверный request_id"})
                with JOBS_LOCK, db_connect() as conn:
                    conn.execute("DELETE FROM jobs WHERE status IN ('completed','failed') AND updated < ?", (time.time() - 3600,))
                    row = conn.execute("SELECT id,status FROM jobs WHERE request_id=?", (request_id,)).fetchone()
                    if row:
                        job_id, job_status = row["id"], row["status"]
                    else:
                        job_id = f"{int(time.time()*1000):x}-{os.urandom(5).hex()}"
                        conn.execute("INSERT INTO jobs(id,request_id,model,messages,status,created,updated) VALUES(?,?,?,?,?,?,?)", (job_id, request_id, model, json.dumps(clean_messages), "queued", time.time(), time.time()))
                        job_status = "queued"
                        should_submit = True
                    if row:
                        should_submit = False
                if should_submit:
                    WORKERS.submit(run_job, job_id)
                return self.send_json(200, {"job_id": job_id, "status": job_status})
            body = json.dumps({
                "model": model,
                "messages": clean_messages,
                "stream": True,
                "think": False,
                "keep_alive": "10m",
                "options": {"temperature": 0.7, "top_k": 20, "top_p": 0.95, "min_p": 0.05,
                             "repeat_penalty": 1.05, "num_ctx": 4096, "num_predict": 1024,
                             "num_thread": 4, "num_batch": 256},
            }).encode()
            req = Request(OLLAMA + "/api/chat", data=body, headers={"Content-Type": "application/json"})
            upstream = urlopen(req, timeout=600)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.close_connection = True
            self.end_headers()
            for line in upstream:
                obj = json.loads(line)
                if obj.get("error"):
                    chunk = {"error": str(obj["error"])}
                else:
                    chunk = {"message": {"content": obj.get("message", {}).get("content", "")}, "done": obj.get("done", False)}
                self.wfile.write(b"data: " + json.dumps(chunk, ensure_ascii=False).encode() + b"\n\n")
                self.wfile.flush()
                if obj.get("done"):
                    break
            upstream.close()
        except HTTPError as exc:
            try:
                detail = exc.read().decode("utf-8", "replace")[:300]
            except Exception:
                detail = str(exc)
            if not self.wfile.closed:
                try:
                    self.send_json(exc.code, {"error": detail})
                except (BrokenPipeError, ConnectionResetError):
                    pass
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            try:
                if not self.wfile.closed:
                    self.send_json(502, {"error": str(exc)[:240]})
            except (BrokenPipeError, ConnectionResetError):
                pass


if __name__ == "__main__":
    init_jobs()
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()

