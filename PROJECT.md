# quiz-app 项目说明

刷题背书网页，基于《教育综合知识必刷主观题》一书的 610 道题目索引制作。
前端部署在 GitHub Pages，后端部署在飞牛 NAS，多用户共用。

- 前端：https://zjminc.github.io/quiz-app/
- 后端：https://quiz-nas.tailcdf6cb.ts.net （Tailscale Funnel）
- 默认管理员账号：`admin / 123456`（首次登录后请改密码；以 `backend/app.py` 中 init_db 为准）
- 源码位置：`/Users/minczhao/Desktop/quiz-app/`
- GitHub 仓库：`https://github.com/ZJMinc/quiz-app.git`

---

## 一、功能点

### 1. 用户系统
- 注册 / 登录 / 退出 / 修改密码
- 密码用 PBKDF2-HMAC-SHA256（12 万次迭代）+ 随机盐哈希存储，不明文
- 登录凭证 token 存浏览器 localStorage，通过 `X-Token` 请求头传递
- 每个用户的学习记录、掌握度、正确率完全隔离；答案要点全员共享

**修改密码（进度页 → 修改密码）**：
- 前端需填「原密码 / 新密码（≥6 位）/ 确认新密码」，两次不一致会拦截
- 后端校验：新密码非空、≥6 位、不得与原密码相同、原密码必须正确
- 改成功后**撤销该用户全部会话**，强制用新密码重新登录（其它设备同时失效）
- 相关端点：`POST /api/auth/password`，请求体 `{old_password, new_password}`

### 2. 题库浏览（browse）
- 按部分 / 章 / 题型 / 掌握状态筛选
- 关键词搜索题目文字
- 每题显示书中页码 + 「有要点」标记
- 可就地展开查看参考答案要点

### 3. 刷题（quiz）
- 按范围（部分 / 章 / 题型 / 数量）抽题
- 流程：先回忆 → 点「显示答案」→ 看要点 + 页码 → 标记「记住 / 没记住」
- 支持打乱顺序

### 4. 背诵（recite）
- 顺序或随机逐条背诵
- 点卡片翻面看要点 + 页码
- 标记掌握情况

### 5. 进度（stats）
- 各部分掌握度可视化
- 刷题正确率统计
- 只清空自己的记录

### 6. 答案要点（answers）
- 题库源自索引照片，本身只有题目 + 页码、没有答案正文
- 预置 48 条经典题参考答案要点，覆盖八部分各题型
- 按部分 / 题型筛选、搜索、只看未录入
- 逐题录入 / 编辑 / 删除；支持批量导入 JSON（`{"题号": "要点"}`）
- 要点全员共享，一人录入大家都看得到

### 7. 后端 API（全部需登录，除注册/登录）
| 分组 | 端点 |
|---|---|
| 认证 | `POST /api/auth/register`、`/login`、`/logout`、`/password`，`GET /api/auth/me` |
| 题库 | `GET /api/meta`、`/api/questions`（筛选/搜索/随机）、`/api/questions/ids`、`/api/questions/{qid}` |
| 要点 | `GET /api/answers`、`/api/answers/{qid}`，`PUT`/`DELETE /api/answers/{qid}`，`POST /api/answers/import` |
| 记录 | `GET`/`POST`/`DELETE /api/records` |
| 统计 | `GET /api/stats` |

---

## 二、技术架构

- **数据规模**：8 部分 / 32 章 / 610 题 / 9 种题型，48 条预置要点
- **前端**：原生 HTML + CSS + JS，无构建步骤，移动友好；5 个视图在同一页面切换
- **后端**：Python FastAPI + SQLite（WAL 模式 + busy_timeout 支持并发）
- **部署**：单 Docker 镜像同时包含前后端；sqlite 数据库通过数据卷持久化
  - 本地：`docker compose up -d --build`，数据库在 `./data/quiz.db`
  - 公网：前端 GitHub Pages 静态托管，后端飞牛 NAS Docker + Tailscale Funnel 暴露公网 HTTPS

### 关键文件
| 文件 | 作用 |
|---|---|
| `backend/app.py` | 后端全部逻辑（API、鉴权、数据库、静态托管）|
| `backend/questions.json` | 题库结构化数据 |
| `backend/answers_seed.json` | 48 条预置答案要点 |
| `backend/Dockerfile` | 单镜像构建（前后端一起）|
| `docker-compose.yml` | 本地 / NAS 部署配置 |
| `index.html` / `styles.css` / `app.js` | 前端三件套（项目根目录）|
| `config.js` | 前端 API 地址配置 |
| `GITHUB_PAGES.md` | 前端部署说明 |
| `TAILSCALE.md` | 后端公网暴露说明 |
| `tailscale-compose.yml` | Tailscale 容器配置 |

---

## 三、开发重点与踩坑记录

### 1. 数据来源与清洗
- 源是 26 张索引页照片，只有「题目 + 页码」，无答案正文
- 用 Vision OCR 识别后大量噪声：页码符号错位、错别字、双栏错位、跨行断裂
- 逐条清洗后录入，抽 7 条回原图核对页码与关键文字均正确

### 2. 多用户隔离
- `records` 表以 `(user_id, qid)` 为复合主键，实现记录隔离
- 旧单用户数据库自动迁移挂到 `_legacy` 账号
- 坑：迁移产生 `_legacy` 后，「首次启动建 admin」的判断不能写成「users 表为空」，否则默认账号缺失；应判断 admin 是否存在

### 3. 前端 API 地址可配置（GitHub Pages 关键）
- API 地址优先级：URL 参数 `?api=` > `config.js` 的 `apiBase` > 空字符串（同源）
- `config.js` 留空 = 本地 Docker 同源；部署 Pages 时填后端 HTTPS 地址
- 静态资源必须用相对路径 `./styles.css` 等，否则 Pages 子路径 `/quiz-app/` 下 404
- 后端为此加了 `/styles.css`、`/config.js`、`/app.js` 根路由

### 4. 部署踩过的三个坑（重要）
| 现象 | 真正原因 | 修复 |
|---|---|---|
| 405 Method Not Allowed | 浏览器缓存了旧的空 `apiBase`，POST 登录发到 GitHub Pages（nginx 只收 GET/HEAD）| 强刷 / `?api=` 参数强制指定；确保线上 config.js 已填后端地址 |
| CORS error | 其实是 502 无 CORS 头被浏览器伪装显示；真因是端口映射错（`8080:8080`，容器 8080 无服务）| `docker-compose.yml` 改为 `8080:8000`（宿主机 8080 → 容器 8000）|
| `/frontend not found` 构建失败 | 前端文件移到项目根目录后，Dockerfile 仍在 `COPY frontend/` | 改为 `COPY index.html styles.css config.js app.js ./frontend/` |

### 5. 端口与路径约定（务必记住）
- 容器里 uvicorn 监听 **8000**
- `docker-compose.yml` 映射 **8080:8000**（宿主机 8080 对外，Funnel 转发到宿主机 8080）
- Funnel 命令：`docker exec -it tailscale tailscale funnel --bg 8080`
- 前端文件在**项目根目录**，不在 `frontend/` 子目录（后端 `FRONTEND_DIR` 已做兼容）

### 6. 安全处理
- `.gitignore` 排除 `.env`、`data/`、`*.db`、`tailscale-state/`、`.DS_Store`
- 曾从 git 跟踪中移除两个 quiz.db（含账号哈希），本地文件保留
- 注意：桌面 `config.js` 填的是线上 Funnel 地址；本地 Docker 跑要改回 `apiBase: ""`，`git push` 前确认没覆盖线上配置

---

## 四、部署快查

```bash
cd /path/to/quiz-app
docker compose down
docker compose up -d --build
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/meta   # 期望 401
docker exec -it tailscale tailscale funnel --bg 8080
```

前端改动：把 `index.html`、`styles.css`、`config.js`、`app.js` 推到 GitHub 根目录，自动发布到 Pages。
