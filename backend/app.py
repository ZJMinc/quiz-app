# -*- coding: utf-8 -*-
"""刷题背书网页后端 API (FastAPI + SQLite) —— 多用户版。

- 多用户：用户名 + 密码注册登录，token 鉴权；学习记录按用户隔离。
- 答案要点：全局共享的参考答案要点，支持逐题录入与批量导入。
"""
import hashlib
import json
import os
import random
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
DATA_FILE = BASE_DIR / "questions.json"
SEED_FILE = BASE_DIR / "answers_seed.json"
DB_PATH = Path(os.environ.get("DB_PATH", str(BASE_DIR / "data" / "quiz.db")))
# 兼容两种布局：Docker/旧结构用 frontend/ 子目录；项目移到桌面后前端文件在根目录
_candidate = BASE_DIR.parent / "frontend"
FRONTEND_DIR = _candidate if _candidate.is_dir() else BASE_DIR.parent

# ---------- 加载题库 ----------
with open(DATA_FILE, encoding="utf-8") as f:
    BANK = json.load(f)

QTYPES = []
QUESTIONS = []
for part in BANK["parts"]:
    for ch in part["chapters"]:
        if ch["type"] not in QTYPES:
            QTYPES.append(ch["type"])
        for q in ch["questions"]:
            QUESTIONS.append({
                "id": q["id"],
                "text": q["text"],
                "page": q["page"],
                "part_id": part["id"],
                "part_name": part["name"],
                "chapter_id": ch["id"],
                "chapter_name": ch["name"],
                "type": ch["type"],
            })
QMAP = {q["id"]: q for q in QUESTIONS}


# ---------- 数据库 ----------
def connect():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=8000")
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


@contextmanager
def db():
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def hash_pw(pw: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt.encode("utf-8"), 120000).hex()


def new_salt() -> str:
    return secrets.token_hex(16)


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                created_at TEXT DEFAULT (datetime('now','localtime'))
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at TEXT DEFAULT (datetime('now','localtime'))
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS answers (
                qid INTEGER PRIMARY KEY,
                points TEXT NOT NULL,
                updated_at TEXT DEFAULT (datetime('now','localtime'))
            )
        """)
        # 旧版 records 表（无 user_id）迁移：保留旧记录并挂到系统账号 _legacy
        cols = [r[1] for r in conn.execute("PRAGMA table_info(records)").fetchall()]
        if cols and "user_id" not in cols:
            old = conn.execute("SELECT qid,status,correct,wrong,updated_at FROM records").fetchall()
            conn.execute("DROP TABLE records")
            conn.execute("""
                CREATE TABLE records (
                    user_id INTEGER NOT NULL,
                    qid INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'new',
                    correct INTEGER NOT NULL DEFAULT 0,
                    wrong INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT DEFAULT (datetime('now','localtime')),
                    PRIMARY KEY (user_id, qid)
                )
            """)
            conn.execute("INSERT OR IGNORE INTO users(id,username,password_hash,salt) VALUES(0,'_legacy','!','!')")
            for r in old:
                conn.execute(
                    "INSERT OR IGNORE INTO records(user_id,qid,status,correct,wrong,updated_at) VALUES(0,?,?,?,?,?)",
                    (r["qid"], r["status"], r["correct"], r["wrong"], r["updated_at"]),
                )
        elif not cols:
            conn.execute("""
                CREATE TABLE records (
                    user_id INTEGER NOT NULL,
                    qid INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'new',
                    correct INTEGER NOT NULL DEFAULT 0,
                    wrong INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT DEFAULT (datetime('now','localtime')),
                    PRIMARY KEY (user_id, qid)
                )
            """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_records_user ON records(user_id)")

        # 首次启动创建默认账号 admin / 123456（即使迁移产生了 _legacy 系统账号也创建）
        if not conn.execute("SELECT 1 FROM users WHERE username='admin'").fetchone():
            salt = new_salt()
            conn.execute(
                "INSERT INTO users(username,password_hash,salt) VALUES('admin',?,?)",
                (hash_pw("123456", salt), salt),
            )

    # 预置答案要点（仅在答案表为空时导入，不覆盖用户数据）
    if SEED_FILE.exists():
        with open(SEED_FILE, encoding="utf-8") as f:
            seed = json.load(f)
        with db() as conn:
            if conn.execute("SELECT COUNT(*) FROM answers").fetchone()[0] == 0:
                for qid, points in seed.items():
                    if int(qid) in QMAP:
                        conn.execute(
                            "INSERT OR IGNORE INTO answers(qid,points) VALUES(?,?)",
                            (int(qid), points),
                        )


init_db()


# ---------- App ----------
app = FastAPI(title="刷题背书 API", version="2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- 模型 ----------
class AuthIn(BaseModel):
    username: str
    password: str


class PwIn(BaseModel):
    old_password: str
    new_password: str


class RecordIn(BaseModel):
    qid: int
    status: Optional[str] = None       # new / familiar / unfamiliar
    delta: Optional[str] = None        # correct / wrong


class AnswerIn(BaseModel):
    points: str


class AnswersImportIn(BaseModel):
    answers: dict                      # {"1": "要点文本", "2": "..."}


# ---------- 鉴权 ----------
def issue_token(conn, uid: int) -> str:
    token = secrets.token_urlsafe(32)
    conn.execute("INSERT INTO sessions(token,user_id) VALUES(?,?)", (token, uid))
    return token


def current_user(x_token: Optional[str] = Header(None)) -> dict:
    if not x_token:
        raise HTTPException(401, "请先登录")
    with db() as conn:
        row = conn.execute(
            "SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?",
            (x_token,),
        ).fetchone()
    if not row:
        raise HTTPException(401, "登录已过期，请重新登录")
    return {"id": row["id"], "username": row["username"]}


@app.post("/api/auth/register")
def register(inp: AuthIn):
    username = inp.username.strip()
    if not username or not inp.password:
        raise HTTPException(400, "用户名和密码不能为空")
    if len(username) > 32:
        raise HTTPException(400, "用户名过长")
    with db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise HTTPException(400, "用户名已存在")
        salt = new_salt()
        cur = conn.execute(
            "INSERT INTO users(username,password_hash,salt) VALUES(?,?,?)",
            (username, hash_pw(inp.password, salt), salt),
        )
        uid = cur.lastrowid
        token = issue_token(conn, uid)
    return {"token": token, "user_id": uid, "username": username}


@app.post("/api/auth/login")
def login(inp: AuthIn):
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (inp.username.strip(),)).fetchone()
        if not row or row["password_hash"] != hash_pw(inp.password, row["salt"]):
            raise HTTPException(401, "用户名或密码错误")
        token = issue_token(conn, row["id"])
    return {"token": token, "user_id": row["id"], "username": row["username"]}


@app.post("/api/auth/logout")
def logout(x_token: Optional[str] = Header(None)):
    with db() as conn:
        conn.execute("DELETE FROM sessions WHERE token=?", (x_token or "",))
    return {"ok": True}


@app.get("/api/auth/me")
def me(user=Depends(current_user)):
    return user


@app.post("/api/auth/password")
def change_password(inp: PwIn, user=Depends(current_user)):
    new_pw = inp.new_password.strip()
    if not new_pw:
        raise HTTPException(400, "新密码不能为空")
    if len(new_pw) < 6:
        raise HTTPException(400, "新密码至少 6 位")
    if new_pw == inp.old_password:
        raise HTTPException(400, "新密码不能与原密码相同")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
        if not row or row["password_hash"] != hash_pw(inp.old_password, row["salt"]):
            raise HTTPException(400, "原密码错误")
        salt = new_salt()
        conn.execute(
            "UPDATE users SET password_hash=?,salt=? WHERE id=?",
            (hash_pw(new_pw, salt), salt, user["id"]),
        )
        # 撤销该用户所有会话（含当前），强制用新密码重新登录，防止旧 token 继续使用
        conn.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
    return {"ok": True}


# ---------- 题库接口 ----------
def with_answer_flag(items):
    with db() as conn:
        ids = {r[0] for r in conn.execute("SELECT qid FROM answers").fetchall()}
    return [{**q, "has_answer": q["id"] in ids} for q in items]


@app.get("/api/meta")
def get_meta(user=Depends(current_user)):
    return {
        "title": BANK["title"],
        "total": len(QUESTIONS),
        "qtypes": QTYPES,
        "parts": [
            {
                "id": p["id"],
                "name": p["name"],
                "chapters": [
                    {
                        "id": c["id"],
                        "name": c["name"],
                        "type": c["type"],
                        "start_page": c["start_page"],
                        "count": len(c["questions"]),
                    }
                    for c in p["chapters"]
                ],
            }
            for p in BANK["parts"]
        ],
    }


@app.get("/api/questions")
def list_questions(
    part: int | None = None,
    chapter: str | None = None,
    qtype: str | None = None,
    keyword: str | None = None,
    shuffle: bool = False,
    limit: int = Query(50, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    user=Depends(current_user),
):
    items = QUESTIONS
    if part is not None:
        items = [q for q in items if q["part_id"] == part]
    if chapter:
        items = [q for q in items if q["chapter_id"] == chapter]
    if qtype:
        items = [q for q in items if q["type"] == qtype]
    if keyword:
        kw = keyword.strip().lower()
        items = [q for q in items if kw in q["text"].lower()]
    total = len(items)
    if shuffle:
        items = random.sample(items, min(limit, len(items)))
        page_items = items
    else:
        page_items = items[offset:offset + limit]
    return {"total": total, "items": with_answer_flag(page_items)}


@app.get("/api/questions/ids")
def questions_by_ids(ids: str = "", user=Depends(current_user)):
    try:
        id_list = [int(x) for x in ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(400, "ids 格式错误")
    return with_answer_flag([QMAP[i] for i in id_list if i in QMAP])


@app.get("/api/questions/{qid}")
def get_question(qid: int, user=Depends(current_user)):
    if qid not in QMAP:
        raise HTTPException(404, "题目不存在")
    return with_answer_flag([QMAP[qid]])[0]


# ---------- 答案要点接口（全局共享）----------
@app.get("/api/answers")
def get_answers(user=Depends(current_user)):
    with db() as conn:
        rows = conn.execute("SELECT qid,points,updated_at FROM answers").fetchall()
    return {str(r["qid"]): {"points": r["points"], "updated_at": r["updated_at"]} for r in rows}


@app.get("/api/answers/{qid}")
def get_answer(qid: int, user=Depends(current_user)):
    if qid not in QMAP:
        raise HTTPException(404, "题目不存在")
    with db() as conn:
        row = conn.execute("SELECT * FROM answers WHERE qid=?", (qid,)).fetchone()
    return dict(row) if row else {"qid": qid, "points": "", "exists": False}


@app.put("/api/answers/{qid}")
def put_answer(qid: int, inp: AnswerIn, user=Depends(current_user)):
    if qid not in QMAP:
        raise HTTPException(404, "题目不存在")
    points = inp.points.strip()
    with db() as conn:
        conn.execute(
            """INSERT INTO answers(qid,points,updated_at) VALUES(?,?,datetime('now','localtime'))
               ON CONFLICT(qid) DO UPDATE SET points=excluded.points,updated_at=datetime('now','localtime')""",
            (qid, points),
        )
    return {"ok": True, "qid": qid, "points": points}


@app.delete("/api/answers/{qid}")
def delete_answer(qid: int, user=Depends(current_user)):
    with db() as conn:
        conn.execute("DELETE FROM answers WHERE qid=?", (qid,))
    return {"ok": True}


@app.post("/api/answers/import")
def import_answers(inp: AnswersImportIn, user=Depends(current_user)):
    ok, skipped = 0, 0
    with db() as conn:
        for k, v in inp.answers.items():
            try:
                qid = int(k)
            except (ValueError, TypeError):
                skipped += 1
                continue
            if qid not in QMAP:
                skipped += 1
                continue
            conn.execute(
                """INSERT INTO answers(qid,points,updated_at) VALUES(?,?,datetime('now','localtime'))
                   ON CONFLICT(qid) DO UPDATE SET points=excluded.points,updated_at=datetime('now','localtime')""",
                (qid, str(v).strip()),
            )
            ok += 1
    return {"ok": ok, "skipped": skipped}


# ---------- 学习记录接口（按用户隔离）----------
@app.get("/api/records")
def get_records(user=Depends(current_user)):
    with db() as conn:
        rows = conn.execute("SELECT qid,status,correct,wrong,updated_at FROM records WHERE user_id=?", (user["id"],)).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/records")
def upsert_record(rec: RecordIn, user=Depends(current_user)):
    if rec.qid not in QMAP:
        raise HTTPException(404, "题目不存在")
    with db() as conn:
        conn.execute(
            """INSERT INTO records(user_id,qid,status,correct,wrong,updated_at) VALUES(?,?,?,?,?,datetime('now','localtime'))
               ON CONFLICT(user_id,qid) DO UPDATE SET
                 status=CASE WHEN excluded.status IS NULL THEN records.status ELSE excluded.status END,
                 correct=records.correct+excluded.correct,
                 wrong=records.wrong+excluded.wrong,
                 updated_at=datetime('now','localtime')""",
            (
                user["id"], rec.qid, rec.status or "new",
                1 if rec.delta == "correct" else 0,
                1 if rec.delta == "wrong" else 0,
            ),
        )
        row = conn.execute("SELECT qid,status,correct,wrong,updated_at FROM records WHERE user_id=? AND qid=?", (user["id"], rec.qid)).fetchone()
    return dict(row)


@app.delete("/api/records")
def clear_records(user=Depends(current_user)):
    with db() as conn:
        conn.execute("DELETE FROM records WHERE user_id=?", (user["id"],))
    return {"ok": True}


@app.get("/api/stats")
def get_stats(user=Depends(current_user)):
    with db() as conn:
        uid = user["id"]
        total_records = conn.execute("SELECT COUNT(*) FROM records WHERE user_id=?", (uid,)).fetchone()[0]
        familiar = conn.execute("SELECT COUNT(*) FROM records WHERE user_id=? AND status='familiar'", (uid,)).fetchone()[0]
        unfamiliar = conn.execute("SELECT COUNT(*) FROM records WHERE user_id=? AND status='unfamiliar'", (uid,)).fetchone()[0]
        total_correct = conn.execute("SELECT COALESCE(SUM(correct),0) FROM records WHERE user_id=?", (uid,)).fetchone()[0]
        total_wrong = conn.execute("SELECT COALESCE(SUM(wrong),0) FROM records WHERE user_id=?", (uid,)).fetchone()[0]
        by_part = {}
        for q in QUESTIONS:
            d = by_part.setdefault(q["part_name"], {"total": 0, "familiar": 0, "unfamiliar": 0})
            d["total"] += 1
        rows = conn.execute("SELECT qid,status FROM records WHERE user_id=? AND status!='new'", (uid,)).fetchall()
        for r in rows:
            q = QMAP.get(r["qid"])
            if q and q["part_name"] in by_part:
                by_part[q["part_name"]][r["status"]] += 1
    return {
        "bank_total": len(QUESTIONS),
        "studied": total_records,
        "familiar": familiar,
        "unfamiliar": unfamiliar,
        "total_correct": total_correct,
        "total_wrong": total_wrong,
        "by_part": by_part,
    }


# ---------- 静态前端 ----------
@app.get("/")
def index():
    return FileResponse(FRONTEND_DIR / "index.html")


# 首页用相对路径引用资源（兼容 GitHub Pages 子路径），本地同源部署时由这里提供
@app.get("/styles.css")
@app.get("/config.js")
@app.get("/app.js")
def root_asset(request: Request):
    name = request.url.path.lstrip("/")
    if name not in ("styles.css", "config.js", "app.js"):
        raise HTTPException(404, "资源不存在")
    return FileResponse(FRONTEND_DIR / name)


# 保留 /static 挂载，兼容旧链接
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
