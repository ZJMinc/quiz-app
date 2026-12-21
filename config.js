/* 部署配置
 *
 * 本地 Docker 部署：保持 apiBase 为空字符串即可（网页与 API 同源）。
 * GitHub Pages 部署：把 apiBase 改成后端公网地址（必须以 https:// 开头，末尾不要斜杠）。
 *   例：apiBase: "https://your-backend.onrender.com"
 *   例（Tailscale Funnel）：apiBase: "https://quiz-nas.<你的tailnet>.ts.net"
 *
 * 也可以不改本文件，直接在网址后加参数临时指定后端地址，例如：
 *   https://用户名.github.io/仓库名/?api=https://your-backend.onrender.com
 * URL 参数的优先级高于下面的 apiBase。
 */
window.APP_CONFIG = {
  apiBase: "https://quiz-nas.tailcdf6cb.ts.net"
};
