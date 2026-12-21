# 用 Tailscale Funnel 把飞牛 NAS 后端暴露给 GitHub Pages

## 为什么必须是 Funnel，不能只组网

| | 普通 Tailscale 组网 | Tailscale Funnel |
|---|---|---|
| 谁能访问 | 只有装了 Tailscale 并登录同一账号的设备 | 任何能上网的人 |
| 地址 | `100.x.x.x:8080`（内网 IP） | `https://设备名.ts.net`（公网 HTTPS） |
| 访客要装客户端 | 要 | 不要 |
| 配合 GitHub Pages | ❌ 访客浏览器不在你的 tailnet | ✅ 正是所需 |

GitHub Pages 前端是公开的，访客浏览器不在你的 Tailscale 网络里，所以后端必须用 **Funnel** 暴露成公网 HTTPS 地址。

## 前置条件（重要）

1. **后端要映射到 NAS 本机 8080**，且 Funnel 只能转发到 `127.0.0.1`。先在飞牛 SSH 里确认：

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/meta
   ```

   返回 `401`（要求登录）或 `200` 都说明后端在本机可达。返回 `000` 说明端口映射不对，先修好再往下走。

2. 一个 Tailscale 账号（用 GitHub / Google / Microsoft 登录即可，免费 Personal 版够用）。

3. 在 Tailscale 管理后台开启 Funnel 权限：
   - 打开 <https://login.tailscale.com/admin/acls/file>
   - 确认 ACL 里有这一段（没有就加上）：

     ```json
     "nodeAttrs": [
       { "target": ["autogroup:member"], "attr": ["funnel"] }
     ]
     ```

   - 保存。另外在 <https://login.tailscale.com/admin/settings/general> 确认 **Funnel** 没有被全局关闭。

## 步骤

### 第 1 步：生成 auth key

打开 <https://login.tailscale.com/admin/settings/keys> → **Generate auth key**：
- 勾选 **Reusable**（可重复使用）
- 有效期选最长
- 生成后复制保存（只显示一次）

### 第 2 步：在飞牛 NAS 部署 Tailscale 容器

用项目里的 `tailscale-compose.yml`，把 auth key 写进 `.env`：

```bash
cd /path/to/quiz-app
echo "TS_AUTHKEY=tskey-auth-你的key" > .env
docker compose -f tailscale-compose.yml up -d
```

飞牛图形界面方式：Docker → Compose → 新增项目 → 选 `tailscale-compose.yml` 所在目录 → 环境变量里加 `TS_AUTHKEY`。

> 容器用的是 `network_mode: host`，必须这样，Funnel 才能转发到本机 8080。

在管理后台 <https://login.tailscale.com/admin/machines> 确认设备 `quiz-nas` 已出现且在线。

### 第 3 步：开启 Funnel

> **端口必须对上（常见坑）**：项目 `docker-compose.yml` 里是 `8080:8000`——容器里 uvicorn 监听 **8000**，映射成宿主机 **8080**。Funnel 转发的是**宿主机端口 8080**，所以下面命令用 8080。若你改过 compose 映射，这里要跟着改成宿主机那一侧的端口。先确认宿主机 8080 有服务：
>
> ```bash
> curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/meta
> ```
>
> 返回 `401` 或 `200` 才是对的；返回 `000` 说明这个端口没服务，Funnel 指向它会报 **502**（前端表现为 CORS error）。

进入容器执行（注意设备名 `quiz-nas` 对应域名 `quiz-nas.ts.net`，实际域名带你的 tailnet 后缀，以后台显示为准）：

```bash
docker exec -it tailscale tailscale funnel --bg 8080
```

看到类似输出即成功：

```
Funnel started on https://quiz-nas.<你的tailnet>.ts.net
```

说明：把公网 HTTPS（443）转发到本机 8080。验证：

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://quiz-nas.<你的tailnet>.ts.net/api/meta
```

返回 `401`（未登录）说明通了。

> 如果提示 funnel 参数不对，先执行 `tailscale serve --bg 8080` 再执行 `tailscale funnel 443 on`（旧版语法）。用 `tailscale funnel --help` 看当前版本支持哪种。

### 第 4 步：前端指向这个地址

编辑 `frontend/config.js`（或根目录的 `config.js`，看你上传哪份）：

```js
window.APP_CONFIG = {
  apiBase: "https://quiz-nas.<你的tailnet>.ts.net"
};
```

末尾不要斜杠。本地 Docker 部署不受影响——想切回本地，把 `apiBase` 改回 `""` 即可。

### 第 5 步：上传前端到 GitHub Pages

把 4 个文件传到仓库根目录：`index.html`、`styles.css`、`config.js`、`app.js`。Settings → Pages → Source 选 `main` 分支根目录 → Save。

仓库已配置远程：`https://github.com/ZJMinc/quiz-app.git`

```bash
git add index.html styles.css config.js app.js
git commit -m "配置 Funnel 后端地址"
git push
```

## Funnel 的限制与注意

| 限制 | 说明 |
|---|---|
| 只转发本机 | 目标必须是 `127.0.0.1`，所以 Tailscale 必须和后端在同一台 NAS，且后端映射到本机 8080 |
| 对外端口 | 只能 443 / 8443 / 10000，默认 443，不能改成别的 |
| 域名固定 | 只能是 `设备名.ts.net`，不能绑定自己的域名 |
| 带宽上限 | 官方未公布具体数字，适合几个人刷题这种小流量，不适合大文件传输 |
| 域名公开 | `*.ts.net` 会出现在证书透明日志，扫描器能找到。**但应用本身有登录保护**，别人打不开数据 |
| 免费版 | Personal 版可用，几个人用没问题 |
| 国内速度 | 走 Tailscale 中继，通常可用；打洞成功则直连更快 |

## 关掉 Funnel

```bash
docker exec -it tailscale tailscale funnel --bg 8080 off
```

## 常见问题

| 现象 | 原因与解决 |
|---|---|
| `funnel` 命令报权限错误 | ACL 没加 `funnel` 属性，或后台全局关闭了 Funnel，见前置条件第 3 步 |
| `curl` 返回 `000` | 后端没映射到 `127.0.0.1:8080`，或容器不是 host 网络 |
| 前端报 CORS | 后端已允许所有来源（`*`），一般不会；若仍报错看浏览器控制台具体信息 |
| 前端报混合内容 | 后端地址必须是 `https://`，不能是 `http://` 或纯 IP |
| 换了域名不生效 | 浏览器缓存了旧页面，强制刷新（Cmd+Shift+R） |

## 备选方案

如果 Funnel 的带宽或域名限制不能接受，**Cloudflare Tunnel** 是同类方案：免费、无带宽限制、可绑自己的域名、能加 Cloudflare Access 做邮箱验证。飞牛 Docker 里跑 `cloudflared` 容器，指向 `http://127.0.0.1:8080` 即可，前端配置方式一样。需要的话我可以给出对应配置。
