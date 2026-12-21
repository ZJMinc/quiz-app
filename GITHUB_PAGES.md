# 把前端部署到 GitHub Pages

GitHub Pages 只能托管静态文件，不能运行后端。因此前端放 GitHub Pages，后端需要单独部署到公网 HTTPS 地址。

前端已经做好两点适配：
- 静态资源用相对路径（`./styles.css`、`./app.js`），部署在 `用户名.github.io/仓库名/` 子路径下不会 404
- API 地址可配置，默认留空表示同源（本地 Docker 不受影响）

## 你需要准备

1. 一个 GitHub 账号
2. 一个公网可访问、支持 HTTPS 的后端地址（现有 Docker 镜像可直接部署到 Render / Railway / Fly.io / 云服务器）

## 步骤一：部署后端并拿到地址

用项目里的 `backend/Dockerfile` 部署，对外暴露 `8000` 端口，并挂载数据卷保存 `data/quiz.db`。部署完成后确认这个地址能返回数据：

```
https://你的后端地址/api/meta
```

带上登录后的 token 访问，应返回题库 JSON。如果返回「请先登录」说明服务正常。

后端已开启 CORS（`allow_origins=["*"]`），跨域调用没问题。

## 步骤二：配置前端 API 地址

有两种方式，二选一：

**方式 A：改配置文件（永久生效）**

编辑 `frontend/config.js`：

```js
window.APP_CONFIG = {
  apiBase: "https://你的后端地址"   // 末尾不要斜杠
};
```

**方式 B：用 URL 参数（临时、方便切换）**

不改文件，访问时在网址后加参数：

```
https://用户名.github.io/仓库名/?api=https://你的后端地址
```

URL 参数优先级高于配置文件。

> 注意：GitHub Pages 是 HTTPS，后端地址也必须是 HTTPS，否则浏览器会拦截请求（混合内容）。

## 步骤三：上传前端到 GitHub

只需上传 `frontend/` 目录下的 4 个文件：

```
index.html
styles.css
config.js
app.js
```

新建一个仓库（例如 `quiz-app`），把这 4 个文件传到仓库根目录。

## 步骤四：开启 Pages

1. 打开仓库页面 → **Settings** → 左侧 **Pages**
2. **Build and deployment** → Source 选 **Deploy from a branch**
3. Branch 选 `main`，目录选 `/ (root)` → Save
4. 等 1–2 分钟，页面会显示访问地址：`https://用户名.github.io/仓库名/`

以后改了前端文件，push 到 `main` 分支会自动重新发布。

## 用自定义域名（可选）

仓库根目录放一个 `CNAME` 文件，内容写你的域名（如 `quiz.example.com`），再到 Pages 设置里填同一个域名并配置 DNS 解析。

## 常见问题

| 现象 | 原因与解决 |
|---|---|
| 页面空白、控制台 404 | 资源路径问题。确认 4 个文件都在仓库根目录，且 `index.html` 里是 `./styles.css` 这样的相对路径 |
| 提示「无法连接后端服务」 | `apiBase` 没填或填错；或后端未启动；或后端是 HTTP 被浏览器拦截 |
| 登录后请求报 CORS 错误 | 确认后端 CORS 允许你的 Pages 域名（当前配置为 `*` 已允许所有来源） |
| 换了设备进度没了 | 进度存在后端数据库里，登录同一账号即可同步；如果没配置后端则会退化成各自本地 |

## 本地 Docker 部署不受影响

`apiBase` 默认为空，本地访问 `http://localhost:8000` 时前后端同源，一切照旧。后端已增加 `/styles.css`、`/config.js`、`/app.js` 根路径路由来配合相对路径。
