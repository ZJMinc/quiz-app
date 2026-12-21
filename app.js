/* 刷题背书前端逻辑 —— 多用户版 */
// API 地址：优先读 URL 参数 ?api=xxx（便于 GitHub Pages 临时切换后端），否则读 config.js
const API = (function () {
  const fromUrl = new URLSearchParams(location.search).get("api");
  if (fromUrl) return fromUrl.replace(/\/+$/, "");
  const cfg = window.APP_CONFIG && window.APP_CONFIG.apiBase;
  return cfg ? String(cfg).replace(/\/+$/, "") : "";  // 空字符串 = 同源（本地 Docker）
})();

// ---------- 全局状态 ----------
let USER = null;                 // 当前用户 {user_id, username}
let META = null;                 // 题库结构
let ANSWERS = {};                // qid -> {points, updated_at}（全局共享）
let records = {};                // qid -> {status, correct, wrong}
let browseItems = [];
let quizQueue = [], quizIdx = 0, quizRevealed = false;
let reciteQueue = [], reciteIdx = 0, reciteFlipped = false;
let ansItems = [], editingQid = null, authMode = "login";

// ---------- 工具 ----------
const $ = (id) => document.getElementById(id);
function api(path, opts = {}) {
  opts.headers = opts.headers || {};
  const token = localStorage.getItem("quiz_token");
  if (token) opts.headers["X-Token"] = token;
  return fetch(API + path, opts).then(r => {
    if (r.status === 401) { showLogin(); throw new Error("请先登录"); }
    if (!r.ok) return r.json().catch(() => ({})).then(d => {
      throw new Error(typeof d.detail === "string" ? d.detail : "请求失败 " + r.status);
    });
    return r.json();
  });
}
let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}
function statusLabel(s) {
  return s === "familiar" ? "已掌握" : s === "unfamiliar" ? "需巩固" : "未学习";
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function pointsHtml(points) {
  if (!points || !points.trim()) {
    return '<div class="answer-empty">暂未录入要点，可到「要点」页为这道题补充。</div>';
  }
  return points.split("\n").filter(s => s.trim()).map(s => `<div class="point-line">${esc(s)}</div>`).join("");
}
function shuffleArr(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; }
  return a;
}
function showModal(id) { $(id).hidden = false; }
function hideModal(id) { $(id).hidden = true; }

// ---------- 登录 / 注册 ----------
function showLogin() {
  $("loginOverlay").hidden = false;
  $("app").hidden = true;
  $("authError").textContent = "";
}
async function boot() {
  bindAuthEvents();
  const token = localStorage.getItem("quiz_token");
  if (token) {
    try {
      USER = await api("/api/auth/me");
      await enterApp();
      return;
    } catch (e) { /* token 失效，落到登录页 */ }
  }
  showLogin();
}
function bindAuthEvents() {
  document.querySelectorAll(".login-tab").forEach(b => b.onclick = () => {
    authMode = b.dataset.mode;
    document.querySelectorAll(".login-tab").forEach(x => x.classList.toggle("active", x === b));
    $("authSubmit").textContent = authMode === "login" ? "登录" : "注册";
    $("authError").textContent = "";
  });
  $("authForm").onsubmit = async (e) => {
    e.preventDefault();
    const username = $("authUser").value.trim(), password = $("authPass").value;
    if (!username || !password) { $("authError").textContent = "请输入用户名和密码"; return; }
    $("authSubmit").disabled = true;
    try {
      const res = await api(authMode === "login" ? "/api/auth/login" : "/api/auth/register", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({ username, password }),
      });
      localStorage.setItem("quiz_token", res.token);
      USER = res;
      $("authError").textContent = "";
      await enterApp();
    } catch (err) {
      $("authError").textContent = err.message || "操作失败";
    } finally {
      $("authSubmit").disabled = false;
    }
  };
  $("logoutBtn").onclick = async () => {
    try { await api("/api/auth/logout", { method: "POST" }); } catch (e) {}
    localStorage.removeItem("quiz_token");
    USER = null;
    showLogin();
  };
}

// ---------- 进入应用 ----------
async function enterApp() {
  $("loginOverlay").hidden = true;
  $("app").hidden = false;
  $("currentUser").textContent = USER.username;
  $("userAvatar").textContent = USER.username.slice(0, 1).toUpperCase();
  try {
    META = await api("/api/meta");
    ANSWERS = await api("/api/answers");
    records = await loadRecords();
    buildPartSelects();
    buildTypeSelects();
    buildAnsSelects();
    $("bankSubtitle").textContent = META.title + ` · ${META.total} 题`;
    $("footTotal").textContent = META.total;
    bindEvents();
    await loadBrowse();
    await refreshStats();
    await loadAnswerList();
  } catch (e) {
    toast("加载数据失败：" + e.message);
    console.error(e);
  }
}

async function loadRecords() {
  const list = await api("/api/records");
  const m = {};
  list.forEach(r => m[r.qid] = r);
  return m;
}

function buildPartSelects() {
  ["filterPart", "quizPart", "recitePart", "ansPart"].forEach(id => {
    const sel = $(id);
    sel.innerHTML = '<option value="">全部部分</option>';
    META.parts.forEach(p => {
      const o = document.createElement("option");
      o.value = p.id; o.textContent = p.name;
      sel.appendChild(o);
    });
  });
}
function buildTypeSelects() {
  ["filterType", "quizType", "reciteType", "ansType"].forEach(id => {
    const sel = $(id);
    sel.innerHTML = '<option value="">全部题型</option>';
    META.qtypes.forEach(t => {
      const o = document.createElement("option");
      o.value = t; o.textContent = t;
      sel.appendChild(o);
    });
  });
}
function buildAnsSelects() {
  // 与上面共用，此处保留扩展位
}
function onPartChange(partSel, chapterSel) {
  const pid = partSel.value;
  chapterSel.innerHTML = '<option value="">全部章节</option>';
  const parts = pid ? META.parts.filter(x => x.id == pid) : META.parts;
  parts.forEach(p => p.chapters.forEach(c => addChapterOpt(chapterSel, c)));
}
function addChapterOpt(sel, c) {
  const o = document.createElement("option");
  o.value = c.id; o.textContent = `${c.name} ${c.type}（${c.count}）`;
  sel.appendChild(o);
}

// ---------- 视图切换 ----------
function switchView(name) {
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + name));
  if (name === "stats") refreshStats();
  if (name === "answers") loadAnswerList();
}

// ---------- 题库浏览 ----------
async function loadBrowse(reset = true) {
  const params = new URLSearchParams();
  const part = $("filterPart").value, chapter = $("filterChapter").value;
  const type = $("filterType").value, status = $("filterStatus").value;
  const kw = $("searchInput").value.trim();
  if (part) params.set("part", part);
  if (chapter) params.set("chapter", chapter);
  if (type) params.set("qtype", type);
  params.set("limit", "2000");
  const data = await api("/api/questions?" + params.toString());
  let items = data.items;
  if (status) items = items.filter(q => (records[q.id]?.status || "new") === status);
  if (kw) {
    const k = kw.toLowerCase();
    items = items.filter(q => q.text.toLowerCase().includes(k));
  }
  browseItems = items;
  $("resultCount").textContent = `共 ${items.length} 题`;
  renderBrowse(items);
}
function renderBrowse(items) {
  const box = $("questionList");
  if (!items.length) {
    box.innerHTML = '<div class="load-more">没有匹配的题目</div>';
    return;
  }
  const show = items.slice(0, 60);
  box.innerHTML = show.map((q, i) => {
    const st = records[q.id]?.status || "new";
    const stTag = st !== "new" ? `<span class="tag st-${st}">${statusLabel(st)}</span>` : "";
    const hasAns = !!ANSWERS[String(q.id)];
    const ansTag = hasAns ? '<span class="tag ans-yes">有要点</span>' : "";
    return `<div class="q-card ${st}">
      <div class="q-num">${i + 1}</div>
      <div class="q-body">
        <div class="q-text">${esc(q.text)}</div>
        <div class="q-meta">
          <span class="tag">${esc(q.part_name)}</span>
          <span class="tag">${esc(q.type)}</span>
          <span class="tag page">P${q.page}</span>
          ${ansTag}${stTag}
        </div>
        <div class="q-answer-slot" id="slot-${q.id}" hidden></div>
      </div>
      <button class="btn btn-mini ans-toggle" data-ans="${q.id}">${hasAns ? "看要点" : "录要点"}</button>
    </div>`;
  }).join("");
  $("browseMore").textContent = items.length > 60 ? `仅显示前 60 条，共 ${items.length} 条（可用筛选缩小范围）` : "";
}
function resetFilters() {
  ["filterPart","filterChapter","filterType","filterStatus","searchInput"].forEach(id => $(id).value = "");
  loadBrowse();
}

// ---------- 刷题 ----------
async function startQuiz() {
  const params = new URLSearchParams();
  const part = $("quizPart").value, type = $("quizType").value;
  const scope = $("quizScope").value, count = parseInt($("quizCount").value, 10);
  if (part) params.set("part", part);
  if (type) params.set("qtype", type);
  if (scope === "unfamiliar" || scope === "new") params.set("limit", "2000");
  else { params.set("shuffle", "true"); params.set("limit", String(count)); }
  const data = await api("/api/questions?" + params.toString());
  let items = data.items;
  if (scope === "unfamiliar") items = items.filter(q => records[q.id]?.status === "unfamiliar");
  else if (scope === "new") items = items.filter(q => !records[q.id] || records[q.id].status === "new");
  if (scope !== "all") items = shuffleArr(items).slice(0, count);
  if (!items.length) { toast("该范围没有题目"); return; }
  quizQueue = items; quizIdx = 0;
  $("quizSetup").hidden = true; $("quizSession").hidden = false;
  renderQuiz();
}
function renderQuiz() {
  const q = quizQueue[quizIdx];
  quizRevealed = false;
  $("quizMeta").innerHTML = `<span class="tag">${esc(q.part_name)}</span><span class="tag">${esc(q.type)}</span>`;
  $("quizQuestion").textContent = q.text;
  $("quizAnswer").hidden = true;
  $("quizReveal").hidden = false;
  $("quizJudge").hidden = true;
  $("quizActions").hidden = false;
  $("quizProgress").style.width = `${(quizIdx/quizQueue.length)*100}%`;
  $("quizCounter").textContent = `${quizIdx} / ${quizQueue.length}`;
}
function revealQuiz() {
  const q = quizQueue[quizIdx];
  quizRevealed = true;
  const a = ANSWERS[String(q.id)];
  $("quizPoints").innerHTML = pointsHtml(a?.points);
  $("quizPage").textContent = `P${q.page}`;
  $("quizAnswer").hidden = false;
  $("quizReveal").hidden = true;
  $("quizJudge").hidden = false;
}
async function judgeQuiz(judge) {
  const q = quizQueue[quizIdx];
  const st = judge === "familiar" ? "familiar" : "unfamiliar";
  const delta = judge === "familiar" ? "correct" : "wrong";
  await updateRecord(q.id, st, delta);
  quizIdx++;
  if (quizIdx >= quizQueue.length) {
    $("quizProgress").style.width = "100%";
    $("quizActions").hidden = true;
    $("quizQuestion").textContent = "🎉 本轮刷题完成！";
    $("quizMeta").innerHTML = `<span class="tag">共 ${quizQueue.length} 题已记录</span>`;
    $("quizAnswer").hidden = true;
    toast("刷题完成，进度已保存");
  } else renderQuiz();
}
function exitQuiz() { $("quizSession").hidden = true; $("quizSetup").hidden = false; refreshStats(); }

// ---------- 背诵 ----------
async function startRecite() {
  const params = new URLSearchParams();
  const part = $("recitePart").value, type = $("reciteType").value;
  const order = $("reciteOrder").value, scope = $("reciteScope").value;
  if (part) params.set("part", part);
  if (type) params.set("qtype", type);
  params.set("limit", "2000");
  const data = await api("/api/questions?" + params.toString());
  let items = data.items;
  if (scope === "unfamiliar") items = items.filter(q => records[q.id]?.status === "unfamiliar");
  else if (scope === "new") items = items.filter(q => !records[q.id] || records[q.id].status === "new");
  if (order === "random") items = shuffleArr(items);
  if (!items.length) { toast("该范围没有题目"); return; }
  reciteQueue = items; reciteIdx = 0;
  $("reciteSetup").hidden = true; $("reciteSession").hidden = false;
  renderRecite();
}
function renderRecite() {
  const q = reciteQueue[reciteIdx];
  reciteFlipped = false;
  const card = $("reciteCard");
  card.classList.remove("flipped");
  $("reciteMeta").innerHTML = `<span class="tag">${esc(q.part_name)}</span><span class="tag">${esc(q.type)}</span>`;
  $("reciteQuestion").innerHTML = esc(q.text);
  $("reciteProgress").style.width = `${((reciteIdx+1)/reciteQueue.length)*100}%`;
  $("reciteCounter").textContent = `${reciteIdx+1} / ${reciteQueue.length}`;
}
function flipRecite() {
  const q = reciteQueue[reciteIdx];
  reciteFlipped = !reciteFlipped;
  const card = $("reciteCard");
  card.classList.toggle("flipped", reciteFlipped);
  if (reciteFlipped) {
    const a = ANSWERS[String(q.id)];
    $("reciteQuestion").innerHTML = `
      <div class="recite-ans-title">参考答案要点 <span class="answer-disclaimer">以原书为准</span></div>
      <div class="answer-points">${pointsHtml(a?.points)}</div>
      <div class="answer-page-row">书中页码 <b>P${q.page}</b></div>`;
  } else {
    $("reciteQuestion").innerHTML = esc(q.text);
  }
}
async function markRecite(st) {
  const q = reciteQueue[reciteIdx];
  await updateRecord(q.id, st, null);
  toast(st === "familiar" ? "已标记：掌握" : "已标记：需巩固");
  if (reciteIdx < reciteQueue.length - 1) { reciteIdx++; renderRecite(); }
  else toast("已经是最后一条了");
}
function exitRecite() { $("reciteSession").hidden = true; $("reciteSetup").hidden = false; refreshStats(); }

// ---------- 记录 ----------
async function updateRecord(qid, status, delta) {
  const body = { qid };
  if (status) body.status = status;
  if (delta) body.delta = delta;
  const rec = await api("/api/records", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)
  });
  records[qid] = rec;
}

// ---------- 统计 ----------
async function refreshStats() {
  const s = await api("/api/stats");
  $("statTotal").textContent = s.bank_total;
  $("statFamiliar").textContent = s.familiar;
  $("statUnfamiliar").textContent = s.unfamiliar;
  const totalAns = s.total_correct + s.total_wrong;
  $("statAccuracy").textContent = totalAns ? Math.round(s.total_correct/totalAns*100) + "%" : "—";
  const box = $("partStats");
  box.innerHTML = Object.entries(s.by_part).map(([name, d]) => {
    const fp = d.total ? (d.familiar/d.total*100) : 0;
    const up = d.total ? (d.unfamiliar/d.total*100) : 0;
    return `<div class="part-stat-row">
      <div class="part-stat-name">${esc(name)}</div>
      <div class="part-stat-bar">
        <div class="seg-familiar" style="width:${fp}%"></div>
        <div class="seg-unfamiliar" style="width:${up}%"></div>
      </div>
      <div class="part-stat-val">${d.familiar}/${d.total} 掌握</div>
    </div>`;
  }).join("");
}

// ---------- 答案要点管理 ----------
async function loadAnswerList() {
  const params = new URLSearchParams({ limit: "2000" });
  const part = $("ansPart").value, type = $("ansType").value;
  const kw = $("ansSearch").value.trim();
  if (part) params.set("part", part);
  if (type) params.set("qtype", type);
  if (kw) params.set("keyword", kw);
  const data = await api("/api/questions?" + params.toString());
  let items = data.items;
  if ($("ansOnlyEmpty").checked) items = items.filter(q => !ANSWERS[String(q.id)]);
  ansItems = items;
  $("answerCoverage").textContent = `已录要点 ${Object.keys(ANSWERS).length} / ${META.total} 题`;
  renderAnswerList(items.slice(0, 60), items.length);
}
function renderAnswerList(items, total) {
  const box = $("answerList");
  if (!items.length) { box.innerHTML = '<div class="load-more">没有匹配的题目</div>'; $("answerMore").textContent = ""; return; }
  box.innerHTML = items.map(q => {
    const a = ANSWERS[String(q.id)];
    const preview = a?.points ? esc(a.points.split("\n")[0].slice(0, 60)) : "";
    return `<div class="ans-row ${a ? "has" : ""}">
      <div class="ans-row-main">
        <div class="ans-row-q"><span class="ans-id">#${q.id}</span> ${esc(q.text)}</div>
        <div class="ans-row-meta"><span class="tag">${esc(q.part_name)}</span><span class="tag">${esc(q.type)}</span><span class="tag page">P${q.page}</span></div>
        ${a ? `<div class="ans-row-preview">${preview}${a.points.split("\n").length > 1 ? " …" : ""}</div>` : '<div class="ans-row-empty">未录入要点</div>'}
      </div>
      <button class="btn btn-mini ${a ? "btn-ghost" : "btn-primary"}" data-edit="${q.id}">${a ? "编辑" : "录入"}</button>
    </div>`;
  }).join("");
  $("answerMore").textContent = total > 60 ? `仅显示前 60 条，共 ${total} 条（可用筛选缩小范围）` : "";
}
async function openEditAnswer(qid) {
  editingQid = qid;
  let q = ansItems.find(x => x.id === qid) || browseItems.find(x => x.id === qid);
  if (!q) { try { q = await api("/api/questions/" + qid); } catch (e) {} }
  $("editQuestion").textContent = q ? `#${qid} ${q.text}` : `题目 #${qid}`;
  $("editPoints").value = ANSWERS[String(qid)]?.points || "";
  $("deleteAnswer").hidden = !ANSWERS[String(qid)];
  showModal("editModal");
  $("editPoints").focus();
}
async function saveAnswer() {
  if (!editingQid) return;
  const points = $("editPoints").value;
  try {
    const res = await api("/api/answers/" + editingQid, {
      method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ points }),
    });
    ANSWERS[String(editingQid)] = { points: res.points, updated_at: new Date().toISOString() };
    hideModal("editModal");
    toast("要点已保存");
    await loadAnswerList();
  } catch (e) { toast("保存失败：" + e.message); }
}
async function deleteAnswer() {
  if (!editingQid || !confirm("确定删除这道题的要点吗？")) return;
  await api("/api/answers/" + editingQid, { method: "DELETE" });
  delete ANSWERS[String(editingQid)];
  hideModal("editModal");
  toast("要点已删除");
  await loadAnswerList();
}
async function doImport() {
  let obj;
  try { obj = JSON.parse($("importText").value); }
  catch (e) { toast("JSON 格式错误，请检查"); return; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) { toast("请输入 JSON 对象"); return; }
  try {
    const res = await api("/api/answers/import", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ answers: obj }),
    });
    ANSWERS = await api("/api/answers");
    hideModal("importModal");
    $("importText").value = "";
    toast(`导入成功 ${res.ok} 条${res.skipped ? "，跳过 " + res.skipped + " 条" : ""}`);
    await loadAnswerList();
  } catch (e) { toast("导入失败：" + e.message); }
}

// ---------- 事件绑定 ----------
function bindEvents() {
  document.querySelectorAll(".nav-item").forEach(b => b.onclick = () => switchView(b.dataset.view));

  $("filterPart").onchange = () => { onPartChange($("filterPart"), $("filterChapter")); loadBrowse(); };
  $("filterChapter").onchange = loadBrowse;
  $("filterType").onchange = loadBrowse;
  $("filterStatus").onchange = loadBrowse;
  let searchTimer;
  $("searchInput").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadBrowse, 300); };
  $("resetFilter").onclick = resetFilters;
  $("startQuizFromList").onclick = () => {
    if (!browseItems.length) { toast("当前范围没有题目"); return; }
    quizQueue = shuffleArr(browseItems); quizIdx = 0;
    $("quizSetup").hidden = true; $("quizSession").hidden = false;
    switchView("quiz"); renderQuiz();
  };

  $("quizStart").onclick = startQuiz;
  $("quizExit").onclick = exitQuiz;
  $("quizReveal").onclick = revealQuiz;
  $("quizCard").onclick = (e) => { if (!quizRevealed && !e.target.closest(".card-answer")) revealQuiz(); };
  document.querySelectorAll("#quizJudge button").forEach(b => b.onclick = () => judgeQuiz(b.dataset.judge));

  $("reciteStart").onclick = startRecite;
  $("reciteExit").onclick = exitRecite;
  $("reciteCard").onclick = (e) => { if (!e.target.closest(".answer-points") && !e.target.closest(".answer-page-row")) flipRecite(); };
  $("recitePrev").onclick = () => { if (reciteIdx > 0) { reciteIdx--; renderRecite(); } };
  $("reciteNext").onclick = () => { if (reciteIdx < reciteQueue.length - 1) { reciteIdx++; renderRecite(); } else toast("已经是最后一条了"); };
  $("reciteFamiliar").onclick = () => markRecite("familiar");
  $("reciteUnfamiliar").onclick = () => markRecite("unfamiliar");

  // 题库浏览：看要点 / 录要点
  $("questionList").onclick = (e) => {
    const btn = e.target.closest("[data-ans]");
    if (!btn) return;
    const qid = parseInt(btn.dataset.ans, 10);
    const slot = $("slot-" + qid);
    if (slot && !slot.hidden) { slot.hidden = true; btn.textContent = ANSWERS[String(qid)] ? "看要点" : "录要点"; return; }
    const a = ANSWERS[String(qid)];
    if (slot) {
      const q = browseItems.find(x => x.id === qid);
      slot.innerHTML = `<div class="q-answer-box"><div class="answer-label">参考答案要点</div><div class="answer-points">${pointsHtml(a?.points)}</div><div class="answer-page-row">书中页码 <b>P${q?.page ?? ""}</b></div></div>`;
      slot.hidden = false;
      btn.textContent = "收起";
    }
  };

  // 要点管理
  $("ansPart").onchange = loadAnswerList;
  $("ansType").onchange = loadAnswerList;
  $("ansSearch").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadAnswerList, 300); };
  $("ansOnlyEmpty").onchange = loadAnswerList;
  $("answerList").onclick = (e) => {
    const btn = e.target.closest("[data-edit]");
    if (btn) openEditAnswer(parseInt(btn.dataset.edit, 10));
  };
  $("importAnswersBtn").onclick = () => { $("importText").value = ""; showModal("importModal"); };
  $("saveAnswer").onclick = saveAnswer;
  $("deleteAnswer").onclick = deleteAnswer;
  $("doImport").onclick = doImport;
  document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => hideModal(b.dataset.close));
  document.querySelectorAll(".modal").forEach(m => m.onclick = (e) => { if (e.target === m) hideModal(m.id); });

  // 统计 / 账号
  $("clearRecords").onclick = async () => {
    if (!confirm("确定清空你自己的所有学习记录吗？此操作不可恢复，不影响其他用户。")) return;
    await api("/api/records", { method: "DELETE" });
    records = {}; await refreshStats(); await loadBrowse(); toast("已清空你的学习记录");
  };
  $("changePwBtn").onclick = () => {
    $("pwOld").value = ""; $("pwNew").value = ""; $("pwNew2").value = "";
    showModal("pwModal");
  };
  $("doChangePw").onclick = async () => {
    const oldPw = $("pwOld").value, newPw = $("pwNew").value.trim(), newPw2 = $("pwNew2").value;
    if (!oldPw) { toast("请输入原密码"); return; }
    if (newPw.length < 6) { toast("新密码至少 6 位"); return; }
    if (newPw !== newPw2) { toast("两次输入的新密码不一致"); return; }
    try {
      const btn = $("doChangePw");
      btn.disabled = true;
      await api("/api/auth/password", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({ old_password: oldPw, new_password: newPw }),
      });
      hideModal("pwModal");
      localStorage.removeItem("quiz_token");
      USER = null;
      showLogin();
      toast("密码已修改，请用新密码重新登录");
    } catch (e) { toast("修改失败：" + e.message); }
    finally { $("doChangePw").disabled = false; }
  };
}

boot();
