"use strict";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(path, opts);
  return resp.json();
}

/* ============================================================
 *  文件资源管理器（左侧栏）
 * ============================================================ */
let currentPath = "";
let selectedFile = null;

async function refreshFiles(path) {
  currentPath = path || "";
  const res = await api("GET", "/api/files?path=" + encodeURIComponent(currentPath));
  if (!res.ok) { alert(res.error); return; }
  $("ws-label").textContent = (res.path && res.path !== ".") ? res.path : "CODE";
  const tree = $("file-tree");
  tree.innerHTML = "";
  if (currentPath) {
    const up = document.createElement("div");
    up.className = "file-row";
    up.innerHTML = `<span class="indent"></span>📁 ..`;
    up.onclick = () => refreshFiles(parentPath(currentPath));
    tree.appendChild(up);
  }
  for (const e of res.entries) {
    const row = document.createElement("div");
    row.className = "file-row" + (e.is_dir ? " dir" : "");
    const icon = e.is_dir ? "📁" : `<span class="ficon">📄</span>`;
    row.innerHTML = `<span class="indent"></span>${icon} <span>${esc(e.name)}</span>`;
    const rel = currentPath ? currentPath + "/" + e.name : e.name;
    if (e.is_dir) {
      row.onclick = () => refreshFiles(rel);
    } else {
      row.onclick = () => { document.querySelectorAll(".file-row.selected").forEach(r => r.classList.remove("selected")); row.classList.add("selected"); openInEditor(rel); };
    }
    tree.appendChild(row);
  }
}
function parentPath(p) { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }

/* ============================================================
 *  编辑器（中间区）
 * ============================================================ */
let editorFile = "";     // 当前打开文件的相对路径
let editorDirty = false;
let breakpoints = new Set();   // 当前文件的断点行号集合

async function openInEditor(rel) {
  const res = await api("POST", "/api/tool/read", { path: rel });
  if (!res.ok) { alert(res.error); return; }
  editorFile = rel;
  editorDirty = false;
  breakpoints = new Set();
  const rf = $("run-file");
  if (rf) rf.textContent = rel;
  const ta = $("code-area");
  ta.value = res.content || "";
  ta.readOnly = false;
  updateGutter();
  updateTab(rel, false);
  updateStatusFromEditor();
}

function updateGutter() {
  const ta = $("code-area");
  const lines = ta.value.split("\n").length;
  const g = $("gutter");
  let html = "";
  for (let i = 1; i <= lines; i++) {
    const bp = breakpoints.has(i) ? " bp" : "";
    html += `<div class="gl${bp}" data-line="${i}"><span class="bpdot"></span>${i}</div>`;
  }
  g.innerHTML = html;
  g.scrollTop = ta.scrollTop;
}

function updateTab(name, dirty) {
  const tab = $("active-tab");
  tab.dataset.file = name || "";
  tab.querySelector(".tab-name").textContent = name ? name.split("/").pop() : "欢迎";
  tab.querySelector(".tab-dot").classList.toggle("hidden", !dirty);
}

function markDirty(dirty) {
  editorDirty = dirty;
  $("active-tab").querySelector(".tab-dot").classList.toggle("hidden", !dirty);
}

async function saveCurrent() {
  if (!editorFile) return;
  const res = await api("POST", "/api/tool/write", { path: editorFile, content: $("code-area").value });
  if (res.ok) { markDirty(false); }
  else alert("保存失败: " + res.error);
}

function updateStatusFromEditor() {
  const ta = $("code-area");
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const line = before.split("\n").length;
  const col = pos - before.lastIndexOf("\n");
  $("st-pos").textContent = `行 ${line}, 列 ${col}`;
}

/* ============================================================
 *  终端（编辑器底部）
 * ============================================================ */
async function runTerminal(cmd) {
  if (!cmd.trim()) return;
  appendTerm(`PS> ${cmd}`, "cmd");
  const res = await api("POST", "/api/tool/bash", { command: cmd, timeout: 30 });
  if (res.ok) {
    const out = (res.output || "").trim();
    if (out) appendTerm(out, "ok");
  } else {
    appendTerm(res.error || "执行失败", "err");
  }
}
function appendTerm(text, cls) {
  const log = $("term-log");
  const div = document.createElement("div");
  if (cls) div.className = cls;
  div.textContent = text;
  log.appendChild(div);
  $("term-body").scrollTop = $("term-body").scrollHeight;
}

/* ============================================================
 *  AI 对话（右侧面板）
 * ============================================================ */
let currentAssistant = null;
let pendingCard = null;
let pendingTool = null;
let lastChatMessage = "";

/* 无可用 API 时的本地降级回复：让常用指令仍能产出实际内容 */
function localFallback(text) {
  const q = String(text || "");
  let body = "";
  if (/幻灯片|ppt|演示|汇报/i.test(q)) {
    body = [
      "幻灯片大纲（本地生成）",
      "1. 封面：标题 / 副标题 / 汇报人",
      "2. 背景与问题：现状、痛点、目标",
      "3. 方案概览：核心思路与执行路径",
      "4. 重点模块：分 3 个要点展开",
      "5. 成果展示：数据、截图、前后对比",
      "6. 时间规划：里程碑与排期",
      "7. 风险与对策",
      "8. 总结与下一步",
    ].join("\n");
  } else if (/文档|大纲|整理|周报|总结|报告/i.test(q)) {
    body = [
      "文档大纲（本地生成）",
      "一、概述：背景 / 目标 / 范围",
      "二、核心内容",
      "  1. 关键概念",
      "  2. 流程与步骤",
      "  3. 注意事项",
      "三、示例与案例",
      "四、常见问题",
      "五、总结与附录",
    ].join("\n");
  } else if (/数据|分析|可视化|统计|图表/i.test(q)) {
    body = [
      "数据分析步骤（本地生成）",
      "1. 明确问题与衡量指标",
      "2. 数据清洗：缺失值 / 异常值 / 格式统一",
      "3. 描述性统计：均值、分布、趋势",
      "4. 可视化：折线（趋势）、柱状（对比）、饼图（占比）",
      "5. 结论与建议",
      "提示：可先在工作区准备 CSV，再用 pandas 读取分析。",
    ].join("\n");
  } else if (/代码|函数|脚本|写|实现|排序|类/i.test(q)) {
    body = [
      "实现思路（本地生成）",
      "1. 明确输入 / 输出与边界条件",
      "2. 拆分核心步骤，先写主干逻辑",
      "3. 补充异常处理与边界校验",
      "4. 用示例数据验证结果",
      "提示：配置有效 API Key 后可生成完整代码并直接写入工作区。",
    ].join("\n");
  } else {
    body = [
      "任务拆解（本地生成）",
      "1. 明确目标与预期结果",
      "2. 列出所需资料与步骤",
      "3. 分步执行并验证",
      "4. 汇总输出",
    ].join("\n");
  }
  return body + "\n\n（当前为本地离线回复；配置有效 API Key 后可获得完整 AI 生成内容）";
}
function isApiFailure(msg) {
  return /402|insufficient|balance|api key|apikey|未配置|余额|连接失败|请求失败/i.test(String(msg || ""));
}

/* ============================================================
 *  本地可执行任务：API 不可用时仍真正"生成代码 + 运行 + 出结果"
 * ============================================================ */
function localExecutablePlan(text) {
  const q = String(text || "");
  const wantsCode = /代码|程序|脚本|生成|写|实现|算法/.test(q);
  const wantsRun = /执行|运行|跑|打印|输出|结果|测试/.test(q);
  if (!wantsCode || !wantsRun) return null;

  if (/99|九九|乘法表/.test(q)) {
    return {
      title: "99 乘法表",
      filename: "codepal_99_table.py",
      code: "# 99 乘法表\nfor i in range(1, 10):\n    print('  '.join(f'{j}×{i}={i*j:2d}' for j in range(1, i + 1)))\n",
    };
  }
  if (/斐波那契|fibonacci|fib/i.test(q)) {
    return {
      title: "斐波那契数列",
      filename: "codepal_fibonacci.py",
      code: "# 斐波那契数列（前 12 项）\na, b = 0, 1\nfor _ in range(12):\n    print(a, end=' ')\n    a, b = b, a + b\nprint()\n",
    };
  }
  if (/冒泡/.test(q)) {
    return {
      title: "冒泡排序",
      filename: "codepal_bubble_sort.py",
      code: "# 冒泡排序\nnums = [5, 3, 8, 4, 2, 7, 1, 10]\nfor i in range(len(nums)):\n    for j in range(len(nums) - i - 1):\n        if nums[j] > nums[j + 1]:\n            nums[j], nums[j + 1] = nums[j + 1], nums[j]\nprint('排序结果:', nums)\n",
    };
  }
  if (/快速排序|快排/.test(q)) {
    return {
      title: "快速排序",
      filename: "codepal_quick_sort.py",
      code: "# 快速排序\ndef quick_sort(a):\n    if len(a) <= 1:\n        return a\n    p = a[0]\n    return quick_sort([x for x in a[1:] if x < p]) + [p] + quick_sort([x for x in a[1:] if x >= p])\n\nprint('排序结果:', quick_sort([5, 3, 8, 4, 2, 7, 1, 10]))\n",
    };
  }
  if (/金字塔|三角形|星号|图案/.test(q)) {
    return {
      title: "星号金字塔",
      filename: "codepal_pyramid.py",
      code: "# 星号金字塔\nfor i in range(1, 7):\n    print(' ' * (6 - i) + '*' * (2 * i - 1))\n",
    };
  }
  return {
    title: "示例脚本",
    filename: "codepal_task.py",
    code: "# 本地生成的示例脚本\nimport json\nTASK = " + JSON.stringify(q) + "\nprint('任务:', TASK)\nprint('状态: 脚本已成功运行')\n",
  };
}

async function execLocalPlan(plan) {
  const wResp = await fetch("/api/tool/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: plan.filename, content: plan.code }),
  });
  const w = await wResp.json();
  if (!w.ok) throw new Error(w.error || "写入文件失败");
  const rResp = await fetch("/api/tool/bash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: "python " + plan.filename, timeout: 20 }),
  });
  const r = await rResp.json();
  return {
    ok: !!r.ok,
    output: r.output || r.error || "(无输出)",
    filename: plan.filename,
    code: plan.code,
    title: plan.title,
  };
}

async function renderLocalPlan(plan, mode, agentsReply) {
  const status = "正在本地生成并运行「" + plan.title + "」…";
  let bubble = null;
  if (mode === "agents") {
    if (agentsReply) agentsReply.textContent = status;
  } else {
    hideWelcome();
    if (!currentAssistant) {
      currentAssistant = document.createElement("div");
      currentAssistant.className = "msg assistant";
      currentAssistant.innerHTML = '<div class="who">CodePal</div>';
      $("messages").appendChild(currentAssistant);
    }
    bubble = currentAssistant.querySelector(".bubble");
    if (!bubble) {
      bubble = document.createElement("div");
      bubble.className = "bubble";
      currentAssistant.appendChild(bubble);
    }
    bubble.textContent = status;
    scrollMessages();
  }
  try {
    const r = await execLocalPlan(plan);
    const head = "已生成 " + r.filename + " 并运行（" + (r.ok ? "成功" : "失败") + "）：";
    if (mode === "agents") {
      if (agentsReply) agentsReply.textContent = head + "\n\n代码：\n" + r.code + "\n运行结果：\n" + r.output;
    } else {
      bubble.textContent = head;
      const pre = document.createElement("pre");
      pre.className = "local-code";
      pre.textContent = "# " + r.filename + "\n" + r.code;
      const out = document.createElement("pre");
      out.className = "local-out" + (r.ok ? "" : " fail");
      out.textContent = r.output;
      bubble.appendChild(pre);
      bubble.appendChild(out);
      scrollMessages();
    }
    try { appendTerm("[本地执行] " + r.filename + "\n" + r.output + "\n"); } catch (e) {}
    try { openInEditor(r.filename); } catch (e) {}
    return head + "\n" + r.code + "\n运行结果：\n" + r.output;
  } catch (e) {
    const msg = "执行失败：" + (e.message || e);
    if (mode === "agents") { if (agentsReply) agentsReply.textContent = msg; }
    else bubble.textContent = msg;
    return msg;
  }
}

function addUserMessage(text) {
  hideWelcome();
  const m = document.createElement("div");
  m.className = "msg user";
  m.innerHTML = `<div class="bubble">${esc(text)}</div>`;
  $("messages").appendChild(m);
  scrollMessages();
}
function hideWelcome() { const w = $("ai-welcome"); if (w) w.style.display = "none"; }
function scrollMessages() { const el = $("messages"); el.scrollTop = el.scrollHeight; }

function welcomeHTML() {
  return (
    `<div class="ai-cover-title">让想法成为现实 ✨</div>` +
    `<div class="ai-cover-sub">一站式产品工作室，助你规划、开发和发布应用。</div>` +
    `<div class="ai-card"><div class="ai-card-text">` +
    `<div class="ai-card-title">👋 欢迎来到 vibe 编程的世界</div>` +
    `<ul><li>快速 MVP 原型开发</li><li>Figma 设计稿映射维护代码</li><li>0 后端经验开发动态网站</li></ul>` +
    `</div><div class="ai-card-art">🤖</div></div>`
  );
}

function initWelcomeChips() {
  document.querySelectorAll(".ex-chip").forEach((b) => {
    b.onclick = () => {
      const q = b.dataset.q || "";
      const input = $("chat-input");
      input.value = q;
      input.focus();
    };
  });
}

function handleEvent(ev) {
  if (ev.type === "run_start") {
    hideWelcome();
    currentAssistant = document.createElement("div");
    currentAssistant.className = "msg assistant";
    currentAssistant.innerHTML = `<div class="who">CodePal</div>`;
    $("messages").appendChild(currentAssistant);
    pendingCard = null;
    return;
  }
  if (ev.type === "assistant") {
    let bubble = currentAssistant.querySelector(".bubble");
    if (!bubble) {
      bubble = document.createElement("div");
      bubble.className = "bubble";
      currentAssistant.appendChild(bubble);
    }
    bubble.textContent += ev.content || "";
    scrollMessages();
    return;
  }
  if (ev.type === "tool_call") {
    pendingTool = { name: ev.name, path: ev.arguments ? ev.arguments.path : null };
    const card = document.createElement("div");
    card.className = "tool-card";
    const args = esc(JSON.stringify(ev.arguments ?? {}, null, 2));
    card.innerHTML =
      `<div class="tc-head"><span><span class="name">🔧 ${esc(ev.name)}</span></span></div>` +
      `<pre style="display:none">${args}</pre>`;
    card.querySelector(".tc-head").addEventListener("click", () => {
      const p = card.querySelector("pre");
      p.style.display = p.style.display === "none" ? "block" : "none";
    });
    currentAssistant.appendChild(card);
    pendingCard = card;
    scrollMessages();
    return;
  }
  if (ev.type === "tool_result") {
    if (pendingCard) {
      const badge = ev.ok
        ? `<span class="badge ok">成功</span>`
        : `<span class="badge fail">失败</span>`;
      pendingCard.querySelector(".tc-head").insertAdjacentHTML("beforeend", badge);
      const pre = pendingCard.querySelector("pre");
      pre.style.display = "block";
      pre.textContent = ev.output || "";
      pendingCard = null;
    }
    if (ev.ok && pendingTool && pendingTool.path &&
        (pendingTool.name === "write_file" || pendingTool.name === "edit_file")) {
      // AI 写/改文件后，自动在中间编辑器打开
      openInEditor(pendingTool.path);
    }
    pendingTool = null;
    scrollMessages();
    return;
  }
  if (ev.type === "error") {
    hideWelcome();
    const m = document.createElement("div");
    m.className = "msg assistant";
    if (isApiFailure(ev.message)) {
      // API 不可用（余额不足 / 未配 Key / 连接失败）：给本地实用回复，功能仍可用
      const reply = localFallback(lastChatMessage);
      if (currentAssistant) {
        let bubble = currentAssistant.querySelector(".bubble");
        if (!bubble) { bubble = document.createElement("div"); bubble.className = "bubble"; currentAssistant.appendChild(bubble); }
        bubble.textContent = reply;
      } else {
        m.innerHTML = `<div class="who">CodePal</div><div class="bubble">${esc(reply)}</div>`;
        $("messages").appendChild(m);
      }
    } else {
      m.innerHTML = `<div class="who">CodePal</div><div class="bubble" style="border-color:#f48771">⚠ ${esc(ev.message)}</div>`;
      $("messages").appendChild(m);
    }
    scrollMessages();
    return;
  }
}

async function sendChat() {
  const input = $("chat-input");
  const message = input.value.trim();
  if (!message) return;
  lastChatMessage = message;
  input.value = "";
  addUserMessage(message);

  // 「生成…代码并执行」类指令：本地生成真实文件并运行，不依赖 API 余额
  const plan = localExecutablePlan(message);
  if (plan) { await renderLocalPlan(plan, "main"); return; }

  const resp = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history: [] }),
  });
  if (!resp.ok) {
    handleEvent({ type: "error", message: `HTTP ${resp.status}` });
    return;
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      try { handleEvent(JSON.parse(line)); } catch (e) { /* ignore */ }
    }
  }
}

function newChat() {
  $("messages").innerHTML = "";
  const w = document.createElement("div");
  w.className = "ai-welcome"; w.id = "ai-welcome";
  w.innerHTML = welcomeHTML();
  $("messages").appendChild(w);
  initWelcomeChips();
}

/* 无 API Key 时的醒目标识，放在对话区顶部，避免用户以为软件坏了 */
function maybeShowKeyBanner() {
  api("GET", "/api/config").then((cfg) => {
    const hasKey = cfg.llm && cfg.llm.api_key === "********";
    const existing = document.getElementById("key-banner");
    if (hasKey) { if (existing) existing.remove(); return; }
    if (existing) return;
    const b = document.createElement("div");
    b.id = "key-banner";
    b.className = "ai-banner";
    b.innerHTML =
      `<div class="ai-banner-text">⚠ 未配置 API Key，AI 对话不可用。</div>` +
      `<button class="ai-banner-btn" onclick="openSettings()">打开设置</button>`;
    const msgs = $("messages");
    msgs.insertBefore(b, msgs.firstChild);
  }).catch(() => {});
}

/* ============================================================
 *  MCP / 设置
 * ============================================================ */
async function loadMcp() {
  const res = await api("GET", "/api/mcp");
  const list = $("mcp-list");
  list.innerHTML = "";
  if (!res.servers.length) { list.innerHTML = `<div class="mcp-empty">尚未连接任何 MCP 服务。</div>`; return; }
  for (const s of res.servers) {
    const box = document.createElement("div");
    box.className = "mcp-server";
    const chips = (s.tools || []).map((t) => `<span class="tool-chip">${esc(t)}</span>`).join("");
    box.innerHTML =
      `<div class="srv-name">🔌 ${esc(s.server)} <button class="btn ghost sm" data-name="${esc(s.server)}">断开</button></div><div>${chips}</div>`;
    box.querySelector("button").onclick = () => disconnectMcp(s.server);
    list.appendChild(box);
  }
}
async function connectMcp() {
  const name = $("mcp-name").value.trim();
  const cmd = $("mcp-cmd").value.trim();
  const args = $("mcp-args").value.trim().split(/\s+/).filter(Boolean);
  if (!name || !cmd) { alert("请填写名称和命令"); return; }
  const res = await api("POST", "/api/mcp/connect", { name, command: cmd, args });
  if (res.ok) { $("mcp-name").value = ""; $("mcp-cmd").value = ""; $("mcp-args").value = ""; loadMcp(); }
  else alert("连接失败: " + res.error);
}
async function disconnectMcp(name) {
  const res = await api("POST", "/api/mcp/disconnect", { name });
  if (res.ok) loadMcp();
}
async function openSettings() {
  const cfg = await api("GET", "/api/config");
  const llm = cfg.llm || {};
  $("cfg-base-url").value = llm.base_url || "";
  $("cfg-api-key").value = llm.api_key === "********" ? "" : (llm.api_key || "");
  $("cfg-api-key").placeholder = llm.api_key === "********" ? "（已保存，留空则不修改）" : "sk-...";
  $("cfg-model").value = llm.model || "";
  $("cfg-temperature").value = llm.temperature ?? 0.3;
  $("cfg-max-tokens").value = llm.max_tokens ?? 2048;
  $("cfg-workspace").value = cfg.workspace || "";
  loadMcp();
  $("settings-modal").classList.remove("hidden");
}
async function saveSettings() {
  const cfg = {
    llm: {
      base_url: $("cfg-base-url").value.trim(),
      api_key: $("cfg-api-key").value,
      model: $("cfg-model").value.trim(),
      temperature: parseFloat($("cfg-temperature").value) || 0.3,
      max_tokens: parseInt($("cfg-max-tokens").value) || 2048,
    },
    workspace: $("cfg-workspace").value.trim(),
    mcp_servers: [],
  };
  const res = await api("POST", "/api/config", cfg);
  if (res.ok) { $("settings-modal").classList.add("hidden"); refreshFiles(""); updatePrompt(); maybeShowKeyBanner(); }
  else alert("保存失败");
}

/* ============================================================
 *  活动栏 / 侧栏切换 / 菜单 / 状态栏
 * ============================================================ */
function initActivityBar() {
  document.querySelectorAll(".ab-icon").forEach(btn => {
    btn.onclick = () => {
      const panel = btn.dataset.panel;
      if (panel === "settings") { openSettings(); return; }
      // 点击已激活图标则收起侧栏（给出明确反馈）；切换面板时确保侧栏可见
      const already = btn.classList.contains("active");
      if (already) { toggleSidebar(); return; }
      $("sidebar").style.display = "flex";
      $("res-sidebar").style.display = "";
      document.querySelectorAll(".ab-icon").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".side-panel").forEach(p => p.classList.remove("active"));
      const target = document.querySelector(`.side-panel[data-panel="${panel}"]`);
      if (target) target.classList.add("active");
    };
  });
}
function toggleAiPanel() {
  $("aipanel").classList.toggle("collapsed");
}
function openAiPanel() {
  $("aipanel").classList.remove("collapsed");
}

function initMenu() {
  const items = {
    file: [["新建文件", () => openNewFile()], ["打开文件…", () => openFileBrowser()], ["—", null], ["保存 (Ctrl+S)", () => saveCurrent()], ["全部保存", () => saveCurrent()]],
    edit: [["撤销", () => { const ta=$("code-area"); ta.focus(); document.execCommand("undo"); }], ["重做", () => { const ta=$("code-area"); ta.focus(); document.execCommand("redo"); }], ["—", null], ["查找", () => findInEditor()]],
    select: [["全选", () => { const ta=$("code-area"); ta.focus(); ta.select(); }]],
    view: [["切换资源管理器", () => toggleSidebar()], ["切换 AI 面板", () => toggleAiPanel()], ["切换深色/浅色主题", () => toggleTheme()], ["命令面板…", () => openCommandPalette()]],
    goto: [["转到文件…", () => openFileBrowser()], ["转到行…", () => gotoLine()]],
    run: [["运行当前文件", () => runCurrentFile()], ["启动调试", () => startDebug()]],
    terminal: [["新建终端", () => $("term-input").focus()], ["运行所选文本", () => runSelectedText()]],
    help: [["查看帮助", () => showHelp()], ["关于 CodePal", () => alert("CodePal · 本地 AI 编程助手平台（仿桌面 IDE 风格）")], ["—", null], ["退出 CodePal…", () => openExitModal()]],
  };
  document.querySelectorAll(".mb-item").forEach(btn => {
    btn.onclick = (e) => {
      const menu = items[btn.dataset.menu];
      if (!menu) return;
      const dd = $("mb-dropdown");
      dd.innerHTML = menu.map(([label, fn]) =>
        label === "—" ? `<div class="dd-sep"></div>` : `<div class="dd-item" data-act="${esc(label)}">${esc(label)}</div>`
      ).join("");
      const rect = btn.getBoundingClientRect();
      dd.style.left = rect.left + "px";
      dd.style.top = (rect.bottom + 2) + "px";
      dd.classList.remove("hidden");
      dd.querySelectorAll(".dd-item").forEach(it => {
        it.onclick = () => {
          const entry = menu.find(([l]) => l === it.dataset.act);
          if (entry && entry[1]) entry[1]();
          dd.classList.add("hidden");
        };
      });
    };
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".mb-item") && !e.target.closest(".mb-dropdown")) $("mb-dropdown").classList.add("hidden");
  });
}
function toggleSidebar() {
  const sb = $("sidebar");
  const hidden = sb.style.display === "none";
  sb.style.display = hidden ? "flex" : "none";
  $("res-sidebar").style.display = hidden ? "" : "none";
}

function updatePrompt() {
  api("GET", "/api/config").then(cfg => {
    const ws = (cfg.workspace || "C:\\").replace(/\//g, "\\");
    $("term-prompt").textContent = `PS ${ws}>`;
  });
}

/* ============================================================
 *  可拖拽分隔条
 * ============================================================ */
function initResizers() {
  const sb = $("sidebar");
  const ai = $("aipanel");
  const resS = $("res-sidebar");
  const resA = $("res-ai");
  function start(e, side) {
    e.preventDefault();
    const startX = e.clientX;
    const sw = sb.getBoundingClientRect().width;
    const aw = ai.getBoundingClientRect().width;
    document.body.classList.add("resizing");
    function move(ev) {
      if (side === "sidebar") {
        const w = Math.min(Math.max(sw + (ev.clientX - startX), 160), 480);
        sb.style.flexBasis = w + "px"; sb.style.width = w + "px";
      } else if (side === "ai") {
        const w = Math.min(Math.max(aw - (ev.clientX - startX), 260), 640);
        ai.style.flexBasis = w + "px"; ai.style.width = w + "px";
      }
    }
    function up() { document.body.classList.remove("resizing"); window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }
  resS.addEventListener("mousedown", (e) => start(e, "sidebar"));
  resA.addEventListener("mousedown", (e) => start(e, "ai"));
}

/* ============================================================
 *  输入框工具栏（@ / 图片 / 代码块 / 表格 / 列表 / 文件夹 / 回到顶部）
 * ============================================================ */
function insertAtCursor(input, text) {
  const s = input.selectionStart ?? input.value.length;
  const e = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, s) + text + input.value.slice(e);
  const pos = s + text.length;
  try { input.setSelectionRange(pos, pos); } catch (err) {}
  input.focus();
}
/* 打开系统原生文件夹选择框（后端弹窗），返回绝对路径或空串 */
async function pickNativeFolder() {
  try {
    const r = await fetch("/api/pickfolder");
    const d = await r.json();
    return d.ok ? (d.path || "") : "";
  } catch (e) { return ""; }
}

function initComposerToolbar(selector, inputId, scrollId) {
  document.querySelectorAll(selector + " [data-act]").forEach((btn) => {
    btn.onclick = () => {
      const input = $(inputId);
      const act = btn.dataset.act;
      if (act === "code") insertAtCursor(input, "\n```python\n\n```\n");
      else if (act === "table") insertAtCursor(input, "\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n|     |     |     |\n");
      else if (act === "list") insertAtCursor(input, "\n- 项目1\n- 项目2\n- 项目3\n");
      else if (act === "image") { insertAtCursor(input, "![](图片路径)"); }
      else if (act === "at") { insertAtCursor(input, "@"); agFileMention(input); }
      else if (act === "folder") { pickNativeFolder().then((p) => { if (p) { agFolder = p; insertAtCursor(input, "@" + p); } }); }
      else if (act === "top") {
        const box = $(scrollId);
        if (box) box.scrollTop = 0;
      }
    };
  });
}
async function agFileMention(input) {
  try {
    const d = await api("GET", "/api/files?path=");
    if (!d || !d.ok || !d.entries) return;
    const names = d.entries.filter((e) => e.name && !e.name.startsWith(".")).slice(0, 40).map((e) => e.name);
    if (!names.length) return;
    const pick = prompt("提及文件（输入序号或文件名）：\n" + names.map((n, i) => `${i + 1}. ${n}`).join("\n"));
    if (!pick) return;
    let name = pick;
    if (/^\d+$/.test(pick)) name = names[parseInt(pick, 10) - 1] || pick;
    const v = input.value.replace(/@$/, "");
    input.value = v + "@" + name + " ";
    input.focus();
  } catch (e) {}
}

/* ============================================================
 *  事件绑定
 * ============================================================ */
initComposerToolbar(".ai-toolbar", "chat-input", "messages");

/* 主面板下拉 + 选择文件夹：全局绑定，确保页面加载即可用 */
let aiModel = "Craft", aiEngine = "Hv3", aiSkill = "Skills";
let agFolder = "";  // 提前声明，避免暂时性死区中断绑定
const aiModelBtn = $("ai-model"), aiEngineBtn = $("ai-engine"), aiSkillsBtn = $("ai-skills");
if (aiModelBtn) aiModelBtn.onclick = () => agToggleMenu(aiModelBtn, ["Craft", "Chat", "Code"], aiModel, (v) => { aiModel = v; aiModelBtn.textContent = v + " ▾"; });
if (aiEngineBtn) aiEngineBtn.onclick = () => agToggleMenu(aiEngineBtn, ["Hv3", "Hy4 flash 300K", "GPT-4o", "Claude"], aiEngine, (v) => { aiEngine = v; aiEngineBtn.textContent = v + " ▾"; });
if (aiSkillsBtn) aiSkillsBtn.onclick = () => agToggleMenu(aiSkillsBtn, ["Skills", "代码生成", "文档处理", "数据分析", "联网搜索"], aiSkill, (v) => { aiSkill = v; aiSkillsBtn.textContent = v + " ▾"; });
document.querySelectorAll(".ai-folder").forEach((b) => {
  b.onclick = () => {
    pickNativeFolder().then((p) => {
      if (p) {
        agFolder = p;
        const input = $("chat-input");
        if (input && input.value.indexOf("@" + p) < 0) input.value = "@" + p + " " + input.value;
        input && input.focus();
      }
    });
  };
});

$("btn-send").onclick = sendChat;
$("chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
});
$("btn-newchat").onclick = newChat;
$("btn-settings").onclick = openSettings;
$("btn-settings-top").onclick = openSettings;
$("btn-close-settings").onclick = () => $("settings-modal").classList.add("hidden");
$("btn-save-settings").onclick = saveSettings;
$("btn-mcp-connect").onclick = connectMcp;
$("btn-agents").onclick = () => openAgents();
$("btn-close-ai").onclick = () => $("aipanel").classList.add("collapsed");
/* Agents 独立窗口 */
/* ============================================================
 *  Agents 独立窗口（任务可操作 + 对话 + 本地持久化）
 * ============================================================ */
const AG_STORE = "codepal_agents";
let agTasks = [];
let agCurrentId = null;
let agExpanded = false;
let agFilter = "";
let agBusy = false;

function agLoad() {
  try {
    const raw = localStorage.getItem(AG_STORE);
    if (raw) {
      const d = JSON.parse(raw);
      if (Array.isArray(d.tasks)) agTasks = d.tasks;
      if (d.currentId) agCurrentId = d.currentId;
    }
  } catch (e) {}
  if (!agTasks.length) {
    const seed = [
      ["submission.py能输出10个结果吗", "47天前"],
      ["清空之前所有指令", "53天前"],
      ["定义TrafficData类并打印时间戳", "66天前"],
      ["TrafficData类实现练习", "66天前"],
      ["Python补全苏雅芳矩阵相关阵", "67天前"],
      ["整理本周工作周报", "70天前"],
    ];
    agTasks = seed.map(([title, ago], i) => ({ id: "t" + Date.now() + i, title, ago, messages: [] }));
  }
}
function agSave() {
  try { localStorage.setItem(AG_STORE, JSON.stringify({ tasks: agTasks, currentId: agCurrentId })); } catch (e) {}
}
function timeAgo() { return "刚刚"; }

function agRenderTasks() {
  const box = $("ag-tasklist");
  if (!box) return;
  const list = agTasks.filter((t) => !agFilter || t.title.toLowerCase().includes(agFilter.toLowerCase()));
  const shown = agExpanded ? list : list.slice(0, 5);
  box.innerHTML = "";
  shown.forEach((t) => {
    const row = document.createElement("div");
    row.className = "ag-task" + (t.id === agCurrentId ? " active" : "");
    row.innerHTML =
      `<span>${esc(t.title)}</span>` +
      `<time class="ag-x" title="删除">✕</time><time>${esc(t.ago || "")}</time>`;
    row.onclick = (e) => {
      if (e.target.classList.contains("ag-x")) { agDeleteTask(t.id); return; }
      agCurrentId = t.id; agSave(); agRenderTasks(); agRenderMessages();
    };
    box.appendChild(row);
  });
  const more = $("ag-more");
  if (more) {
    more.classList.toggle("hidden", list.length <= 5);
    more.textContent = agExpanded ? "收起" : `展开更多 (${Math.max(0, list.length - 5)})`;
  }
}

function agNewTask() {
  const title = prompt("新任务名称：", "新任务 " + (agTasks.length + 1));
  if (!title || !title.trim()) return;
  const t = { id: "t" + Date.now(), title: title.trim(), ago: timeAgo(), messages: [] };
  agTasks.unshift(t);
  agCurrentId = t.id;
  agSave(); agRenderTasks(); agRenderMessages();
}
function agDeleteTask(id) {
  const t = agTasks.find((x) => x.id === id);
  if (!t || !confirm(`删除任务「${t.title}」？`)) return;
  agTasks = agTasks.filter((x) => x.id !== id);
  if (agCurrentId === id) agCurrentId = agTasks.length ? agTasks[0].id : null;
  agSave(); agRenderTasks(); agRenderMessages();
}
function agRenameTask() {
  const t = agTasks.find((x) => x.id === agCurrentId);
  if (!t) { alert("请先选择一个任务"); return; }
  const name = prompt("重命名任务：", t.title);
  if (!name || !name.trim()) return;
  t.title = name.trim(); agSave(); agRenderTasks();
}

function agCurrent() { return agTasks.find((x) => x.id === agCurrentId) || null; }

function agRenderMessages() {
  const welcome = $("ag-welcome");
  const box = $("ag-messages");
  if (!welcome || !box) return;
  const t = agCurrent();
  if (!t || !t.messages.length) { welcome.classList.remove("hidden"); box.classList.add("hidden"); return; }
  welcome.classList.add("hidden"); box.classList.remove("hidden");
  box.innerHTML = "";
  t.messages.forEach((m) => {
    const d = document.createElement("div");
    d.className = "ag-msg " + (m.role === "user" ? "user" : "assistant");
    d.textContent = m.content || "";
    box.appendChild(d);
  });
  box.scrollTop = box.scrollHeight;
}

async function agSend() {
  if (agBusy) return;
  const input = $("ag-input");
  const text = (input.value || "").trim();
  if (!text) return;
  let t = agCurrent();
  if (!t) { agNewTask(); t = agCurrent(); if (!t) return; }
  input.value = "";
  t.messages.push({ role: "user", content: text });
  agSave(); agRenderMessages();

  agBusy = true;
  $("ag-send").classList.add("ag-busy");
  const box = $("ag-messages");
  const reply = document.createElement("div");
  reply.className = "ag-msg assistant";
  reply.textContent = "正在思考…";
  box.appendChild(reply);
  box.scrollTop = box.scrollHeight;
  try {
    const plan = localExecutablePlan(text);
    if (plan) {
      const result = await renderLocalPlan(plan, "agents", reply);
      t.messages.push({ role: "assistant", content: result });
      agSave();
      return;
    }
    const resp = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, history: [] }),
    });
    let full = "";
    let gotAssistant = false;
    let gotApiFailure = false;
    if (resp.ok) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.type === "assistant") { full += ev.content || ""; gotAssistant = true; reply.textContent = full; box.scrollTop = box.scrollHeight; }
            else if (ev.type === "error") {
              if (isApiFailure(ev.message)) { gotApiFailure = true; }
              else { full += (full ? "\n" : "") + "⚠ " + (ev.message || "出错了"); reply.textContent = full; }
            }
          } catch (e) {}
        }
      }
      // 未收到任何正常内容（或只有 API 失败）时，降级为本地回复
      if (!gotAssistant || (gotApiFailure && !full)) { full = localFallback(text); reply.textContent = full; }
    } else {
      full = localFallback(text);
      reply.textContent = full;
    }
    t.messages.push({ role: "assistant", content: full });
    agSave();
  } catch (e) {
    const msg = localFallback(text);
    reply.textContent = msg;
    t.messages.push({ role: "assistant", content: msg });
    agSave();
  } finally {
    agBusy = false;
    $("ag-send").classList.remove("ag-busy");
  }
}

function agToggleMenu(btn, items, current, onPick) {
  document.querySelectorAll(".ag-menu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "ag-menu";
  items.forEach((it) => {
    const b = document.createElement("button");
    b.textContent = it;
    if (it === current) b.classList.add("active");
    b.onclick = (e) => { e.stopPropagation(); onPick(it); menu.remove(); };
    menu.appendChild(b);
  });
  // 挂到 body 并用 fixed 定位，避免被面板 overflow 裁剪导致"点不出"
  document.body.appendChild(menu);
  menu.style.position = "fixed";
  const r = btn.getBoundingClientRect();
  menu.style.left = Math.max(4, r.left) + "px";
  menu.style.bottom = (window.innerHeight - r.top + 6) + "px";
  setTimeout(() => document.addEventListener("click", closeOnce, { once: true }), 0);
  function closeOnce(e) { if (!menu.contains(e.target) && e.target !== btn) menu.remove(); }
}

function initAgents() {
  agLoad(); agRenderTasks(); agRenderMessages();
  initComposerToolbar(".ag-toolbar", "ag-input", "ag-messages");
  const ag = (id) => $(id);
  if (ag("ag-search")) ag("ag-search").addEventListener("input", (e) => { agFilter = e.target.value.trim(); agRenderTasks(); });
  if (ag("ag-newtask")) ag("ag-newtask").onclick = agNewTask;
  if (ag("ag-stage-new")) ag("ag-stage-new").onclick = agNewTask;
  if (ag("ag-stage-edit")) ag("ag-stage-edit").onclick = agRenameTask;
  if (ag("ag-more")) ag("ag-more").onclick = () => { agExpanded = !agExpanded; agRenderTasks(); };

  document.querySelectorAll(".ag-nav-item").forEach((n) => {
    n.onclick = () => {
      document.querySelectorAll(".ag-nav-item").forEach((x) => x.classList.remove("active"));
      n.classList.add("active");
      const map = { claw: "🐾 Claw", skills: "⚡ 技能", auto: "◷ 自动化", code: "📁 code" };
      const sub = $("ag-slogan-sub");
      if (sub) sub.textContent = map[n.dataset.nav] || "";
    };
  });
  document.querySelectorAll(".ag-seg").forEach((s) => {
    s.onclick = () => {
      document.querySelectorAll(".ag-seg").forEach((x) => x.classList.remove("active", "primary"));
      s.classList.add("active");
      $("ag-slogan").textContent = s.dataset.seg === "开始" ? "Claw Your Ideas Into Reality" : "「" + s.dataset.seg + "」工作区";
    };
  });
  document.querySelectorAll(".ag-tag").forEach((tag) => {
    tag.onclick = () => {
      document.querySelectorAll(".ag-tag").forEach((x) => x.classList.remove("active"));
      tag.classList.add("active");
      $("ag-input").value = tag.dataset.prompt || "";
      $("ag-input").focus();
    };
  });

  if (ag("ag-send")) ag("ag-send").onclick = agSend;
  if (ag("ag-input")) ag("ag-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); agSend(); } });
  if (ag("ag-folder")) ag("ag-folder").onclick = () => {
    pickNativeFolder().then((p) => {
      if (p) { agFolder = p; $("ag-folder").textContent = "📁 " + (agFolder.split(/[\\/]/).pop() || agFolder); }
    });
  };

  const modelBtn = ag("ag-model"), engineBtn = ag("ag-engine"), skillsBtn = ag("ag-skills");
  let model = "Craft", engine = "Hy4 flash 300K", skill = "Skills";
  if (modelBtn) modelBtn.onclick = () => agToggleMenu(modelBtn, ["Craft", "Chat", "Code"], model, (v) => { model = v; modelBtn.textContent = v + " ▾"; });
  if (engineBtn) engineBtn.onclick = () => agToggleMenu(engineBtn, ["Hy4 flash 300K", "Hy3", "GPT-4o", "Claude"], engine, (v) => { engine = v; engineBtn.textContent = v + " ▾"; });
  if (skillsBtn) skillsBtn.onclick = () => agToggleMenu(skillsBtn, ["Skills", "代码生成", "文档处理", "数据分析", "联网搜索"], skill, (v) => { skill = v; skillsBtn.textContent = v + " ▾"; });

}

function openAgents() { $("agents-modal").classList.remove("hidden"); }
function closeAgents() { $("agents-modal").classList.add("hidden"); document.querySelectorAll(".ag-menu").forEach((m) => m.remove()); }
$("btn-close-agents").onclick = closeAgents;
$("agents-modal").addEventListener("click", (e) => { if (e.target === $("agents-modal")) closeAgents(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("agents-modal").classList.contains("hidden")) closeAgents(); });
const _awMin = document.querySelector('.aw-ctrl[title="最小化"]'); if (_awMin) _awMin.onclick = closeAgents;
const _awMax = document.querySelector('.aw-ctrl[title="最大化"]'); if (_awMax) _awMax.onclick = () => { const w = document.querySelector(".agents-window"); w.classList.toggle("ag-max"); };
initAgents();

/* ============ 退出：彻底结束 / 保持后台 ============ */
function openExitModal() { $("exit-modal").classList.remove("hidden"); }
function closeExitModal() { $("exit-modal").classList.add("hidden"); }
$("btn-close-exit").onclick = closeExitModal;
$("exit-modal").addEventListener("click", (e) => { if (e.target === $("exit-modal")) closeExitModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("exit-modal").classList.contains("hidden")) closeExitModal(); });
$("exit-quit").onclick = async () => {
  if (!confirm("确定要彻底结束 CodePal 吗？后台服务将关闭。")) return;
  try { await api("POST", "/api/exit", {}); } catch (e) {}
  document.body.innerHTML =
    '<div style="height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;color:#888;font-family:sans-serif">' +
    '<div style="font-size:20px">CodePal 已退出</div><div style="font-size:13px">可以关闭此标签页了</div></div>';
};
$("exit-background").onclick = () => {
  closeExitModal();
  alert("服务继续在后台运行。直接关闭浏览器标签页即可，下次可重新打开访问地址。");
};
/* 顶部窗口控制按钮 */
$("win-close").onclick = openExitModal;
$("win-min").onclick = () => $("exit-background").onclick();
$("win-max").onclick = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); };

$("code-area").addEventListener("input", () => { updateGutter(); if (!editorDirty && editorFile) markDirty(true); });
$("code-area").addEventListener("scroll", () => { $("gutter").scrollTop = $("code-area").scrollTop; });
$("code-area").addEventListener("keyup", updateStatusFromEditor);
$("code-area").addEventListener("click", updateStatusFromEditor);
$("code-area").addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveCurrent(); }
});

$("term-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { const v = e.target.value; e.target.value = ""; runTerminal(v); }
});

// init
initActivityBar();
initMenu();
initResizers();
updatePrompt();
refreshFiles("");
// 初始化欢迎页（含示例指令），并按配置显示「未配置 Key」横幅
const _w = $("ai-welcome");
if (_w) { _w.innerHTML = welcomeHTML(); initWelcomeChips(); }
maybeShowKeyBanner();

/* ============================================================
 *  文件：新建 / 打开 / 命令面板 / 转到行 / 运行 / 查找 / 帮助
 * ============================================================ */
const SKIP_DIRS = new Set([".git", "__pycache__", "build", "dist", "node_modules", ".venv", "venv"]);

async function openNewFile() {
  $("nf-dir").textContent = currentPath || "(工作区根目录)";
  $("nf-name").value = "";
  $("new-file-modal").classList.remove("hidden");
  $("nf-name").focus();
}
async function doCreateFile() {
  const name = $("nf-name").value.trim();
  if (!name) { alert("请输入文件名"); return; }
  const rel = currentPath ? currentPath + "/" + name : name;
  const res = await api("POST", "/api/tool/write", { path: rel, content: "" });
  if (!res.ok) { alert("创建失败: " + res.error); return; }
  $("new-file-modal").classList.add("hidden");
  await refreshFiles(currentPath);
  openInEditor(rel);
}

async function doCreateFolder() {
  const name = $("nfd-name").value.trim();
  if (!name) { alert("请输入文件夹名称"); return; }
  const rel = currentPath ? currentPath + "/" + name : name;
  const res = await api("POST", "/api/tool/mkdir", { path: rel });
  if (!res.ok) { alert("创建失败: " + res.error); return; }
  $("new-folder-modal").classList.add("hidden");
  await refreshFiles(currentPath);
}

let ofAllFiles = [];
async function collectFiles(path) {
  const res = await api("GET", "/api/files?path=" + encodeURIComponent(path || ""));
  if (!res.ok) return [];
  let out = [];
  for (const e of res.entries) {
    if (e.is_dir && SKIP_DIRS.has(e.name)) continue;
    const rel = path ? path + "/" + e.name : e.name;
    if (e.is_dir) out = out.concat(await collectFiles(rel));
    else out.push(rel);
  }
  return out;
}
async function openFileBrowser() {
  $("of-search").value = "";
  $("open-file-modal").classList.remove("hidden");
  $("of-search").focus();
  if (!ofAllFiles.length) ofAllFiles = await collectFiles("");
  renderOpenList(ofAllFiles);
}
function renderOpenList(list) {
  const box = $("of-list");
  box.innerHTML = "";
  if (!list.length) { box.innerHTML = `<div class="of-empty">没有可打开的文件</div>`; return; }
  for (const f of list) {
    const row = document.createElement("div");
    row.className = "of-row";
    row.textContent = f;
    row.onclick = () => { $("open-file-modal").classList.add("hidden"); openInEditor(f); };
    box.appendChild(row);
  }
}

const COMMANDS = [
  { label: "新建文件", fn: () => openNewFile() },
  { label: "打开文件…", fn: () => openFileBrowser() },
  { label: "保存", fn: () => saveCurrent() },
  { label: "切换资源管理器", fn: () => toggleSidebar() },
  { label: "切换 AI 面板", fn: () => toggleAiPanel() },
  { label: "运行当前文件", fn: () => runCurrentFile() },
  { label: "启动调试", fn: () => startDebug() },
  { label: "查看帮助", fn: () => showHelp() },
];
let cmdFiles = [];
async function openCommandPalette() {
  $("cmd-input").value = "";
  $("cmd-palette-modal").classList.remove("hidden");
  $("cmd-input").focus();
  if (!cmdFiles.length) cmdFiles = await collectFiles("");
  renderCmdList("");
}
function renderCmdList(q) {
  const box = $("cmd-list");
  box.innerHTML = "";
  const ql = (q || "").toLowerCase();
  const cmds = COMMANDS.filter(c => c.label.toLowerCase().includes(ql)).map(c => ({ tag: "⚙", text: c.label, fn: c.fn }));
  const files = cmdFiles.filter(f => f.toLowerCase().includes(ql)).map(f => ({ tag: "📄", text: f, fn: () => openInEditor(f) }));
  const all = cmds.concat(files).slice(0, 300);
  if (!all.length) { box.innerHTML = `<div class="of-empty">无匹配</div>`; return; }
  for (const item of all) {
    const row = document.createElement("div");
    row.className = "of-row";
    row.textContent = item.tag + " " + item.text;
    row.onclick = () => { $("cmd-palette-modal").classList.add("hidden"); item.fn(); };
    box.appendChild(row);
  }
}

async function gotoLine() {
  const s = prompt("跳转到行号：");
  if (!s) return;
  const n = parseInt(s, 10);
  if (!n || n < 1) return;
  const ta = $("code-area");
  const lines = ta.value.split("\n");
  if (n > lines.length) { alert("行号超出范围（共 " + lines.length + " 行）"); return; }
  let pos = 0;
  for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
  ta.focus();
  ta.setSelectionRange(pos, pos + lines[n - 1].length);
  ta.scrollTop = Math.floor((n - 1) / lines.length * ta.scrollHeight);
}

async function runCurrentFile() {
  if (!editorFile) { alert("请先在左侧或编辑器打开一个文件"); return; }
  const ext = editorFile.split(".").pop().toLowerCase();
  let cmd;
  if (ext === "py") cmd = "python \"" + editorFile + "\"";
  else if (ext === "js") cmd = "node \"" + editorFile + "\"";
  else if (ext === "bat" || ext === "cmd") cmd = "cmd /c \"" + editorFile + "\"";
  else if (ext === "sh") cmd = "bash \"" + editorFile + "\"";
  else { alert("暂不支持运行该类型文件：" + ext); return; }
  await runTerminal(cmd);
}
async function runSelectedText() {
  const ta = $("code-area");
  const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
  if (!sel) { alert("请先在编辑器中选中要作为命令运行的文本"); return; }
  await runTerminal(sel);
}

/* ============================================================
 *  调试（断点 / 变量查看 / 继续 / 单步 / 停止）
 * ============================================================ */
let debugSession = null;   // 当前调试会话 id
let debugAfter = -1;       // 已消费的调试事件游标
let debugActive = false;   // 是否停在断点处（继续/单步可用）

async function startDebug() {
  if (debugSession) stopDebug();              // 先结束上一次
  if (!editorFile) { alert("请先在左侧或编辑器打开一个 Python 文件"); return; }
  const ext = editorFile.split(".").pop().toLowerCase();
  if (ext !== "py") {
    alert("调试目前仅支持 Python 文件（.py）。已为你改用「运行当前文件」。");
    return runCurrentFile();
  }
  await saveCurrent();                        // 先保存，确保运行的是最新内容
  const bps = [...breakpoints].sort((a, b) => a - b);
  appendTerm(`▶ 启动调试: ${editorFile}` + (bps.length ? `  (断点: 行 ${bps.join(", ")})` : "  (无断点)"), "dbg");
  showDebugBar(true);
  setDebugActive(false);
  const res = await api("POST", "/api/debug/start", { path: editorFile, breakpoints: bps });
  if (!res.ok) { appendTerm("调试启动失败: " + res.error, "err"); showDebugBar(false); return; }
  debugSession = res.session;
  debugAfter = -1;
  pollDebug();
}

async function pollDebug() {
  if (!debugSession) return;
  while (debugSession) {
    const res = await api("GET", `/api/debug/events?session=${encodeURIComponent(debugSession)}&after=${debugAfter}`);
    if (!res || !res.ok) break;
    for (const ev of (res.events || [])) {
      if (typeof ev._id === "number") debugAfter = Math.max(debugAfter, ev._id);
      handleDebugEvent(ev);
    }
    if (res.ended) { endDebug(); break; }
    await new Promise(r => setTimeout(r, 400));
  }
}

function handleDebugEvent(ev) {
  if (ev.event === "output") {
    appendTerm(ev.text, "ok");
  } else if (ev.event === "break") {
    appendTerm(`⏸ 命中断点  行 ${ev.line}`, "dbg");
    const loc = ev.locals || {};
    const keys = Object.keys(loc);
    if (keys.length) {
      let s = "   变量:";
      for (const k of keys.slice(0, 40)) s += `  ${k} = ${loc[k]}`;
      appendTerm(s, "var");
    } else {
      appendTerm("   变量: (当前作用域无局部变量)", "var");
    }
    setDebugActive(true);
  } else if (ev.event === "error") {
    appendTerm("❌ 运行出错: " + ev.message, "err");
  } else if (ev.event === "done") {
    appendTerm("✔ 调试结束", "dbg");
  }
}

function debugCmd(c) {
  if (!debugSession) return;
  if (c === "c" || c === "s") setDebugActive(false);
  api("POST", "/api/debug/command", { session: debugSession, command: c });
}
function stopDebug() {
  if (!debugSession) return;
  api("POST", "/api/debug/stop", { session: debugSession });
  endDebug();
}
function endDebug() {
  debugSession = null;
  showDebugBar(false);
}
function showDebugBar(on) {
  const bar = $("debug-bar");
  if (bar) bar.classList.toggle("hidden", !on);
}
function setDebugActive(on) {
  debugActive = on;
  ["dbg-continue", "dbg-step"].forEach(id => {
    const b = $(id); if (b) b.disabled = !on;
  });
}

let findPos = 0;
async function findInEditor() {
  const q = prompt("查找：");
  if (!q) return;
  const ta = $("code-area");
  const text = ta.value;
  let idx = text.indexOf(q, findPos);
  if (idx < 0) {
    findPos = 0;
    idx = text.indexOf(q);
    if (idx < 0) { alert("未找到：" + q); return; }
    alert("已回到第一处匹配");
  }
  ta.focus();
  ta.setSelectionRange(idx, idx + q.length);
  findPos = idx + q.length;
}

async function showHelp() {
  $("help-modal").classList.remove("hidden");
}

/* ============================================================
 *  新增模态框事件绑定
 * ============================================================ */
$("btn-close-newfile").onclick = () => $("new-file-modal").classList.add("hidden");
$("btn-newfile-cancel").onclick = () => $("new-file-modal").classList.add("hidden");
$("btn-newfile-ok").onclick = doCreateFile;
$("nf-name").addEventListener("keydown", (e) => { if (e.key === "Enter") doCreateFile(); });

$("btn-close-open").onclick = () => $("open-file-modal").classList.add("hidden");
$("of-search").addEventListener("input", () => renderOpenList(ofAllFiles.filter(f => f.toLowerCase().includes($("of-search").value.toLowerCase()))));

$("btn-close-cmd").onclick = () => $("cmd-palette-modal").classList.add("hidden");
$("cmd-input").addEventListener("input", () => renderCmdList($("cmd-input").value));

$("btn-close-help").onclick = () => $("help-modal").classList.add("hidden");

["open-file-modal", "new-file-modal", "cmd-palette-modal", "help-modal", "new-folder-modal"].forEach(id => {
  $(id).addEventListener("click", (e) => { if (e.target === $(id)) $(id).classList.add("hidden"); });
});

/* 资源管理器操作按钮 + 新建文件夹 */
$("exp-newfile").onclick = () => openNewFile();
$("exp-newfolder").onclick = () => { $("nfd-dir").textContent = currentPath || "(工作区根目录)"; $("nfd-name").value = ""; $("new-folder-modal").classList.remove("hidden"); $("nfd-name").focus(); };
$("exp-refresh").onclick = () => refreshFiles(currentPath);
$("exp-collapse").onclick = () => toggleSidebar();
$("btn-newfolder-ok").onclick = doCreateFolder;
$("btn-newfolder-cancel").onclick = () => $("new-folder-modal").classList.add("hidden");
$("btn-close-newfolder").onclick = () => $("new-folder-modal").classList.add("hidden");
$("nfd-name").addEventListener("keydown", (e) => { if (e.key === "Enter") doCreateFolder(); });

/* 断点：点击行号切换 */
$("gutter").addEventListener("click", (e) => {
  const div = e.target.closest(".gl");
  if (!div) return;
  const ln = parseInt(div.dataset.line, 10);
  if (breakpoints.has(ln)) breakpoints.delete(ln); else breakpoints.add(ln);
  div.classList.toggle("bp");
});
/* 调试工具栏 */
$("dbg-continue").onclick = () => debugCmd("c");
$("dbg-step").onclick = () => debugCmd("s");
$("dbg-stop").onclick = () => stopDebug();
/* 运行和调试面板 */
const _rdb = $("run-debug-btn"); if (_rdb) _rdb.onclick = () => startDebug();
const _rrb = $("run-run-btn"); if (_rrb) _rrb.onclick = () => runCurrentFile();
/* 调试快捷键：F5 继续 / F10 单步 / Shift+F5 停止 */
document.addEventListener("keydown", (e) => {
  if (!debugSession) return;
  if (e.key === "F5") { e.preventDefault(); e.shiftKey ? stopDebug() : debugCmd("c"); }
  else if (e.key === "F10") { e.preventDefault(); debugCmd("s"); }
});

/* ============ 主题：深色 / 浅色切换 ============ */
function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light") root.classList.add("theme-light");
  else root.classList.remove("theme-light");
  try { localStorage.setItem("codepal-theme", theme); } catch (e) {}
  const btn = $("btn-theme");
  if (btn) btn.textContent = theme === "light" ? "☀" : "🌙";
  const st = $("st-theme");
  if (st) st.textContent = theme === "light" ? "浅色" : "深色";
}
function toggleTheme() {
  const cur = document.documentElement.classList.contains("theme-light") ? "light" : "dark";
  applyTheme(cur === "light" ? "dark" : "light");
}
const _themeBtn = $("btn-theme");
if (_themeBtn) _themeBtn.onclick = toggleTheme;
(function () {
  let saved = "dark";
  try { saved = localStorage.getItem("codepal-theme") || "dark"; } catch (e) {}
  applyTheme(saved);
})();

/* 状态栏主题指示项：点击切换 */
const _stTheme = $("st-theme");
if (_stTheme) _stTheme.onclick = toggleTheme;

/* ============================================================
 *  补齐所有静态按钮功能：布局 / 账户 / 历史 / 终端标签 / 大纲时间线 / 侧栏占位
 * ============================================================ */

/* 布局：重置为默认三栏布局 */
(function () {
  const b = $("btn-layout");
  if (b) b.onclick = () => {
    $("sidebar").style.display = "flex";
    $("res-sidebar").style.display = "";
    $("aipanel").classList.remove("collapsed");
    $("terminal").style.display = "";
    document.querySelectorAll(".side-panel").forEach(p => p.classList.remove("active"));
    const ex = document.querySelector('.side-panel[data-panel="explorer"]');
    if (ex) ex.classList.add("active");
    document.querySelectorAll(".ab-icon").forEach(x => x.classList.remove("active"));
    const exIcon = document.querySelector('.ab-icon[data-panel="explorer"]');
    if (exIcon) exIcon.classList.add("active");
    appendTerm("[布局] 已恢复默认布局\n");
  };
})();

/* 账户：弹出账户信息 */
(function () {
  const b = $("btn-account");
  if (b) b.onclick = () => {
    alert("CodePal · 本地 AI 编程助手\n版本 1.0.1\n工作区：" + (currentPath || "工作区根目录"));
  };
})();

/* AI 历史：列出本地任务/对话历史，点击载入 */
(function () {
  const b = $("btn-history");
  if (b) b.onclick = () => {
    const msgs = $("messages");
    const items = Array.from(msgs.querySelectorAll(".msg.user")).map((m, i) => (i + 1) + ". " + (m.querySelector(".bubble")?.textContent || "").slice(0, 60));
    alert(items.length ? "本对话历史：\n\n" + items.join("\n") + "\n\n（完整历史在 Agents 窗口的任务列表中）" : "当前对话暂无历史消息");
  };
})();

/* 终端标签页切换：问题/输出/调试控制台/终端/端口 */
(function () {
  const log = $("term-log");
  if (!log) return;
  const original = log.innerHTML;
  const views = {
    problems: () => "问题\n\n暂无问题。",
    output: () => "输出\n\n最近运行输出会显示在这里。",
    debug: () => "调试控制台\n\n启动调试后，断点与变量信息会显示在这里。",
    ports: () => "端口\n\nCodePal 服务：http://127.0.0.1:8731",
  };
  document.querySelectorAll(".term-tab").forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll(".term-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const key = tab.dataset.tab;
      const inputLine = document.querySelector(".term-input-line");
      if (key === "terminal") {
        log.innerHTML = original;
        if (inputLine) inputLine.style.display = "";
      } else {
        log.textContent = (views[key] || (() => ""))();
        if (inputLine) inputLine.style.display = "none";
      }
    };
  });
  const newT = $("term-new");
  if (newT) newT.onclick = () => {
    document.querySelectorAll(".term-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === "terminal"));
    log.innerHTML = original;
    const il = document.querySelector(".term-input-line"); if (il) il.style.display = "";
    $("term-input").focus();
    appendTerm("[新终端] 已就绪\n");
  };
  const clearT = $("term-clear");
  if (clearT) clearT.onclick = () => { log.innerHTML = ""; appendTerm("[已清除终端]\n"); };
  const moreT = $("term-more");
  if (moreT) moreT.onclick = () => alert("终端选项：\n- 新建终端：⊞\n- 清除：🗑\n- 快捷键：↑↓ 历史命令，Enter 执行");
})();

/* 侧栏大纲 / 时间线展开折叠 */
(function () {
  document.querySelectorAll(".side-sub").forEach(sub => {
    sub.onclick = () => {
      const collapsed = sub.classList.toggle("collapsed");
      const key = sub.dataset.sub;
      let extra = sub.nextElementSibling;
      if (extra && extra.classList.contains("sub-content")) { extra.remove(); extra = null; }
      if (!collapsed) {
        const d = document.createElement("div");
        d.className = "sub-content";
        d.style.cssText = "padding:4px 12px 8px 28px;font-size:13px;color:var(--text-dim);line-height:1.6";
        if (key === "outline") {
          const code = $("code-area");
          const text = code ? code.value : "";
          const defs = text.split("\n").map((l, i) => [l, i + 1]).filter(([l]) => /^\s*(def |class |function |async def )/.test(l));
          d.textContent = defs.length ? defs.map(([l, n]) => `L${n}: ${l.trim().slice(0, 40)}`).join("\n") : "当前文件未检测到函数/类定义";
        } else {
          d.textContent = "时间线：文件编辑历史（当前会话）\n" + (editorFile ? "· " + editorFile : "· 未打开文件");
        }
        sub.insertAdjacentElement("afterend", d);
      }
    };
  });
})();

/* 侧栏搜索 / SCM / 扩展面板：填入可用内容 */
(function () {
  const search = document.querySelector('.side-panel[data-panel="search"] .side-ph');
  if (search) {
    search.innerHTML = '<input id="side-search-input" placeholder="搜索文件..." style="width:100%;background:var(--surface-3);color:var(--text);border:1px solid var(--border-soft);border-radius:4px;padding:7px 9px;font-size:14px;outline:none" />' +
      '<div id="side-search-results" style="margin-top:8px;font-size:13px;line-height:1.6"></div>';
    $("side-search-input").addEventListener("input", async (e) => {
      const q = e.target.value.trim();
      const box = $("side-search-results");
      if (!q) { box.textContent = ""; return; }
      const files = await collectFiles("");
      const hits = files.filter(f => f.toLowerCase().includes(q.toLowerCase())).slice(0, 30);
      box.innerHTML = hits.length ? hits.map(f => `<div class="of-row" data-f="${esc(f)}">${esc(f)}</div>`).join("") : "无匹配文件";
      box.querySelectorAll(".of-row").forEach(r => r.onclick = () => openInEditor(r.dataset.f));
    });
  }
  const scm = document.querySelector('.side-panel[data-panel="scm"] .side-ph');
  if (scm) {
    scm.innerHTML = '<div style="font-size:13px;line-height:1.7">源代码管理<br><button id="scm-refresh" class="btn" style="margin-top:8px">刷新状态</button><div id="scm-out" style="margin-top:8px;color:var(--text-dim)"></div></div>';
    $("scm-refresh").onclick = async () => {
      const out = $("scm-out");
      out.textContent = "检查中…";
      try {
        const r = await (await fetch("/api/tool/bash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command: "git status --short" }) })).json();
        out.textContent = r.output || "无变更";
      } catch (e) { out.textContent = "无法获取状态"; }
    };
  }
  const ext = document.querySelector('.side-panel[data-panel="ext"] .side-ph');
  if (ext) {
    ext.innerHTML = '<div style="font-size:13px;line-height:1.7">已安装扩展<br><div style="margin-top:6px">· Python 运行与调试（内置）<br>· 文件工具集（内置）<br>· MCP 连接器（设置中配置）<br>· GitHub 更新插件（顶部「☁ GitHub」）</div></div>';
  }
})();

/* 资源管理器 ··· 菜单 */
(function () {
  const d = $("side-dots");
  if (d) d.onclick = () => {
    const choice = prompt("资源管理器操作：\n1 = 新建文件\n2 = 新建文件夹\n3 = 刷新\n4 = 收起侧栏");
    if (choice === "1") openNewFile();
    else if (choice === "2") { $("nfd-dir").textContent = currentPath || "(工作区根目录)"; $("nfd-name").value = ""; $("new-folder-modal").classList.remove("hidden"); $("nfd-name").focus(); }
    else if (choice === "3") refreshFiles(currentPath);
    else if (choice === "4") toggleSidebar();
  };
})();

/* ============================================================
 *  GitHub 更新插件：配置、连接检查、同步 / 发布与实时日志
 * ============================================================ */
(function () {
  const modal = $("github-modal");
  if (!modal) return;
  let pollTimer = null;

  function logLine(text, kind) {
    const box = $("gh-log");
    const line = document.createElement("div");
    if (kind) line.className = kind;
    line.textContent = text;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  function payload() {
    return {
      token: $("gh-token").value.trim(),
      owner: $("gh-owner").value.trim(),
      repo: $("gh-repo").value.trim(),
      branch: $("gh-branch").value.trim() || "main",
      release: $("gh-release").checked,
      version: $("gh-version").value.trim(),
      exe_path: $("gh-exe").value.trim() || "dist/CodePal.exe",
    };
  }

  async function loadStatus() {
    try {
      const s = await api("GET", "/api/github/status");
      $("gh-owner").value = s.owner || "";
      $("gh-repo").value = s.repo || "";
      $("gh-branch").value = s.branch || "main";
      $("gh-token").value = s.token_masked || "";
      $("gh-version").value = s.version || "";
      $("gh-exe").value = s.exe_path || "dist/CodePal.exe";
      $("gh-release").checked = !!s.release;
      $("gh-status").textContent = s.configured
        ? `已配置：${s.owner}/${s.repo}（分支 ${s.branch}，Token ${s.token_hint || "已保存"}）`
        : "未配置：请填写 Token、owner 与 repo。";
    } catch (e) {
      $("gh-status").textContent = "状态读取失败：" + e.message;
    }
  }

  $("btn-github").onclick = () => { modal.classList.remove("hidden"); loadStatus(); };
  $("btn-close-github").onclick = () => modal.classList.add("hidden");

  $("gh-save").onclick = async () => {
    const r = await api("POST", "/api/github/config", payload());
    $("gh-status").textContent = r.ok ? "配置已保存。" : "保存失败。";
    if (r.ok) loadStatus();
  };

  $("gh-check").onclick = async () => {
    const r = await api("POST", "/api/github/check", payload());
    $("gh-status").textContent = r.ok
      ? `连接成功：${r.full_name}，分支 ${r.branch}，HEAD ${r.head}`
      : "连接失败：" + r.error;
  };

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function poll(sid) {
    let after = -1;
    stopPolling();
    pollTimer = setInterval(async () => {
      try {
        const r = await api("GET", `/api/github/events?session=${encodeURIComponent(sid)}&after=${after}`);
        if (!r.ok) { logLine(r.error || "事件读取失败", "error"); stopPolling(); return; }
        for (const ev of r.events || []) {
          logLine(ev.message || JSON.stringify(ev), ev.type === "log" ? "" : ev.type);
        }
        after = r.cursor;
        if (r.ended) {
          stopPolling();
          $("gh-status").textContent = "同步已结束，请查看上方日志。";
        }
      } catch (e) {
        logLine("轮询失败：" + e.message, "error");
        stopPolling();
      }
    }, 700);
  }

  $("gh-sync").onclick = async () => {
    const cfg = payload();
    const saved = await api("POST", "/api/github/config", cfg);
    if (!saved.ok) { logLine("配置保存失败", "error"); return; }
    const message = $("gh-message").value.trim() || "chore: 从 CodePal 更新代码";
    const r = await api("POST", "/api/github/sync", {
      message, release: cfg.release, version: cfg.version,
    });
    if (!r.ok) { logLine("启动失败：" + r.error, "error"); return; }
    $("gh-log").innerHTML = "";
    logLine(`任务已启动（${r.session}）`, "ok");
    poll(r.session);
  };
})();
