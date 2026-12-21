# 刷题背诵网页（教育综合知识）· 多用户版

基于《教育综合知识必刷主观题》索引照片整理题库（610 题 / 8 部分 / 32 章），提供刷题背诵网页。前后端一体，后端可 Docker 部署，支持多用户同时使用。

## 功能

- **多用户**：用户名 + 密码注册登录，每人学习记录独立，互不干扰；可修改密码、清空自己的记录。
- **题库浏览**：按部分 / 章 / 题型 / 掌握状态筛选，关键词搜索；每题显示书中页码与是否已有要点。
- **刷题模式**：按范围抽题，先回忆 → 点「显示答案」直接看参考答案要点 + 书中页码 → 标记掌握情况。
- **背诵模式**：顺序或随机逐条背诵，点击卡片翻面查看参考答案要点，标记掌握情况。
- **答案要点管理**：要点全局共享，任何人录入后所有人可见；支持逐题录入/编辑/删除，也支持 JSON 批量导入。
- **学习进度**：按部分统计个人掌握度和刷题正确率，数据持久化。

## 快速开始

### 方式一：Docker 部署（推荐）

需要 Docker Desktop / Docker Engine 已启动。

```bash
cd quiz-app
docker compose up -d --build
```

访问 <http://localhost:8000> ，用默认账号 **admin / 123456** 登录，或点「注册」创建自己的账号。

数据持久化到宿主机 `./data/quiz.db`（用户、学习记录、答案要点都在里面），容器重启不丢失。

停止服务：`docker compose down`

### 方式二：本地直接运行

```bash
cd quiz-app/backend
pip install -r requirements.txt
python -m uvicorn app:app --host 0.0.0.0 --port 8000
```

访问 <http://localhost:8000> 。本地数据库在 `backend/data/quiz.db`。

## 答案要点说明

题库源自索引照片，本身只有「题目 + 页码」，没有答案正文。因此：

- 内置了 **48 条经典题**的参考答案要点作为初始数据（首次启动自动写入，之后不覆盖用户修改）。
- 没有要点的题，刷题/背诵时点「显示答案」会提示暂未录入；可在「要点」页逐题录入，或批量导入。
- 预置要点仅供参考，具体以原书为准。

### 批量导入格式

在「要点」页点「批量导入」，粘贴 JSON 对象，**键为题目 ID，值为要点文本**（用 `\n` 换行）：

```json
{
  "1": "【定义】教育者根据一定社会要求……\n【要点】①……；②……",
  "2": "①……\n②……"
}
```

导入会覆盖同 ID 的已有要点，不存在的题目 ID 自动跳过。题目 ID 可在「要点」页每题前的 `#编号` 看到。

## 目录结构

```
quiz-app/
├── backend/
│   ├── app.py              # FastAPI 后端（多用户鉴权 / 记录 / 要点）
│   ├── questions.json      # 题库数据（610 题）
│   ├── answers_seed.json   # 预置答案要点（48 条）
│   ├── requirements.txt
│   ├── Dockerfile
│   └── data/               # SQLite 数据库（运行时生成）
├── frontend/
│   ├── index.html
│   ├── styles.css
│   ├── config.js         # API 地址配置（GitHub Pages 部署用）
│   └── app.js
├── docker-compose.yml
├── README.md
└── GITHUB_PAGES.md       # 前端部署到 GitHub Pages 的完整说明
```

想把前端部署到 github.io 见 [GITHUB_PAGES.md](GITHUB_PAGES.md)。

## API 一览

除登录/注册外，其余接口均需在请求头带 `X-Token: <登录返回的 token>`。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/register` | 注册（username / password） |
| POST | `/api/auth/login` | 登录，返回 token |
| POST | `/api/auth/logout` | 退出 |
| GET | `/api/auth/me` | 当前用户 |
| POST | `/api/auth/password` | 修改密码 |
| GET | `/api/meta` | 题库结构与统计 |
| GET | `/api/questions` | 题目列表（part/chapter/qtype/keyword/shuffle/limit/offset） |
| GET | `/api/questions/{id}` | 单题详情 |
| GET | `/api/answers` | 全部答案要点 |
| GET | `/api/answers/{qid}` | 单题要点 |
| PUT | `/api/answers/{qid}` | 写入要点（全局共享） |
| DELETE | `/api/answers/{qid}` | 删除要点 |
| POST | `/api/answers/import` | 批量导入要点 |
| GET | `/api/records` | 当前用户的记录 |
| POST | `/api/records` | 更新当前用户记录 |
| DELETE | `/api/records` | 清空当前用户记录 |
| GET | `/api/stats` | 当前用户统计 |

## 说明

- 题库来自照片 OCR 整理，个别文字与页码如有出入请以原书为准。
- 首次使用请尽快修改默认账号密码，或注册自己的账号。
- 答案要点为共享内容，录入前请核对准确性，避免误导他人。
