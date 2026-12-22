(() => {
  const API = location.hostname === "localhost" ? "http://localhost:3000" : "https://api.rayyroomfilms.com";
  const IDLE_MS = 10 * 60e3;
  const app = document.getElementById("app");
  const mark = document.getElementById("mark");
  let idleTimer;

  // Clickjacking: GitHub Pages can't send frame-ancestors, so refuse to run inside a frame.
  if (top !== self) { document.documentElement.remove(); throw 0; }
  document.documentElement.style.display = "block";

  const api = (p, body) => fetch(API + p, {
    method: body === undefined ? "GET" : "POST", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const esc = s => s.replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
  const $ = id => document.getElementById(id);

  // ---- Deterrents only: they stop casual copying. The per-user watermark + NDA log are the real protection.
  const inField = ev => ev.target.closest?.("input, [data-copy]");
  ["contextmenu", "copy", "cut", "dragstart", "selectstart"].forEach(e =>
    document.addEventListener(e, ev => inField(ev) || ev.preventDefault()));
  document.addEventListener("keydown", e => {
    const k = e.key.toLowerCase();
    if (((e.ctrlKey || e.metaKey) && ["s", "p", "c", "u", "a"].includes(k) && !inField(e)) || k === "printscreen" || k === "f12") {
      e.preventDefault();
      if (k === "printscreen") navigator.clipboard?.writeText("Confidential").catch(() => {});
    }
  });
  window.addEventListener("beforeprint", () => document.body.classList.add("blur"));
  window.addEventListener("afterprint", () => document.body.classList.remove("blur"));
  window.addEventListener("blur", () => document.body.classList.add("blur"));
  window.addEventListener("focus", () => document.body.classList.remove("blur"));
  document.addEventListener("visibilitychange", () => document.body.classList.toggle("blur", document.hidden));

  // Visible watermark on top of everything (screen photos / recordings of the whole window carry the reader's email).
  function watermark(email) {
    const t = esc(`${email} · ${new Date().toISOString().slice(0, 10)}`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="280"><text x="230" y="140" text-anchor="middle" transform="rotate(-25 230 140)" font-family="monospace" font-size="15" fill="rgba(200,0,0,0.14)">${t}</text></svg>`;
    mark.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  // Auto sign-out when idle: a reader who walks away leaves nothing on screen.
  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(async () => { await api("/api/logout", {}); login("Signed out after 10 minutes of inactivity."); }, IDLE_MS);
  }
  ["mousemove", "keydown", "scroll", "touchstart"].forEach(e => document.addEventListener(e, () => idleTimer && armIdle(), { passive: true }));

  // ---- Reading telemetry (readers only): seconds each page is on screen while the reader is actually active.
  // Cumulative counters are re-sent in full, so a lost request costs nothing. The server also keeps its own
  // tamper-proof record of every page served; this adds the "how long" part.
  let tracker = null, actTimer = 0;
  const lastInput = { t: Date.now() };
  ["mousemove", "keydown", "scroll", "touchstart", "wheel"].forEach(e => document.addEventListener(e, () => lastInput.t = Date.now(), { passive: true }));

  function startTracking() {
    stopTracking();
    const visible = new Set(), pageSecs = {};
    let active = 0, dirty = false;
    const io = new IntersectionObserver(es => es.forEach(e => {
      const n = e.target.dataset.page;
      e.isIntersecting ? visible.add(n) : visible.delete(n);
    }), { threshold: 0.4 });
    const tick = setInterval(() => {
      if (document.hidden || !document.hasFocus() || Date.now() - lastInput.t > 60e3 || !visible.size) return;
      active++; dirty = true;
      visible.forEach(n => pageSecs[n] = (pageSecs[n] || 0) + 1);
    }, 1000);
    const flush = () => {
      if (!dirty) return;
      dirty = false;
      fetch(API + "/api/track", { method: "POST", credentials: "include", keepalive: true, cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active, pages: pageSecs }) }).catch(() => dirty = true);
    };
    const send = setInterval(flush, 20e3);
    const onHide = () => document.hidden && flush();
    document.addEventListener("visibilitychange", onHide); window.addEventListener("pagehide", flush);
    tracker = { io, stop() { flush(); clearInterval(tick); clearInterval(send); io.disconnect();
      document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", flush); } };
  }
  function stopTracking() { tracker?.stop(); tracker = null; pageLoader?.disconnect(); pageLoader = null; clearInterval(actTimer); actTimer = 0; }

  function login(note = "") {
    stopTracking();
    clearTimeout(idleTimer); idleTimer = 0; mark.style.backgroundImage = "";
    app.innerHTML = `<form class="card"><h1>Rayyroom · Confidential</h1>
      <input id="e" type="email" placeholder="Email" required maxlength="200" autocomplete="username">
      <input id="p" type="password" placeholder="Password" required maxlength="200" autocomplete="current-password">
      <div id="err"></div><button>Sign in</button></form>`;
    $("err").textContent = note;
    app.querySelector("form").onsubmit = async ev => {
      ev.preventDefault();
      let r;
      try { r = await api("/api/login", { email: $("e").value, password: $("p").value }); }
      catch { $("err").textContent = "Cannot reach the server. Try again."; return; }
      $("err").textContent = r.ok ? "" : r.status === 429 ? "Too many attempts. Try again later." : "Invalid credentials";
      if (r.ok) start();
    };
  }

  async function start() {
    let r;
    try { r = await api("/api/me"); } catch { return login("Cannot reach the server. Try again."); }
    if (!r.ok) return login();
    const me = await r.json();
    me.ndaAccepted ? viewer(me) : nda(me);
  }

  function nda(me) {
    app.innerHTML = `<div class="card" style="max-width:640px"><h1>Confidentiality terms</h1><pre id="t"></pre>
      <label><input type="checkbox" id="ok" style="width:auto"> I accept these terms (<span id="who"></span>)</label>
      <button id="go" disabled>Accept and continue</button></div>`;
    $("t").textContent = me.nda; $("who").textContent = me.email;
    $("ok").onchange = () => $("go").disabled = !$("ok").checked;
    $("go").onclick = async () => { $("go").disabled = true; await api("/api/nda/accept", {}); start(); };
  }

  async function viewer(me) {
    app.innerHTML = `<div class="bar"><span id="who"></span><button id="out">Sign out</button></div>
      <div id="adm"></div><p id="msg">Loading…</p><div id="pages"></div>`;
    $("who").textContent = `Signed in · ${me.email} · view-only`;
    watermark(me.email); armIdle();
    $("out").onclick = async () => { stopTracking(); await api("/api/logout", {}); login(); };
    if (me.admin) adminPanel(me.admin); else startTracking();
    loadPages();
  }

  // Pages load only when the reader scrolls near them, so server-side "pages viewed" reflects what was actually reached.
  let pageLoader = null;
  async function loadPages() {
    pageLoader?.disconnect();
    const box = $("pages"), msg = $("msg");
    box.replaceChildren(); msg.textContent = "Loading…"; msg.hidden = false;
    const fail = r => r.status === 401 ? login("Session expired. Please sign in again.") : (msg.textContent = r.status === 503 ? "No script uploaded yet." : "Could not load the script. Please try again later.");
    const info = await api("/api/script/info");
    if (!info.ok) return fail(info);
    const { pages } = await info.json();
    const fetchPage = async n => {
      const pr = await fetch(`${API}/api/script/page/${n}`, { credentials: "include", cache: "no-store" });
      if (!pr.ok) { fail(pr); return null; }
      const bmp = await createImageBitmap(await pr.blob()); // canvas, not <img>: no "save image as"
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0); bmp.close?.();
      c.dataset.page = n;
      return c;
    };
    const first = await fetchPage(1);
    if (!first || !box.isConnected) return;
    msg.hidden = true; box.append(first); tracker?.io.observe(first);
    const loader = pageLoader = new IntersectionObserver(es => es.forEach(async e => {
      if (!e.isIntersecting) return;
      loader.unobserve(e.target);
      const ph = e.target, c = await fetchPage(ph.dataset.page);
      if (!c || !ph.isConnected) return;
      ph.replaceWith(c); tracker?.io.observe(c);
    }), { rootMargin: "1500px 0px" });
    for (let n = 2; n <= pages; n++) {
      const ph = document.createElement("div"); ph.className = "ph"; ph.dataset.page = n;
      ph.style.aspectRatio = `${first.width} / ${first.height}`;
      box.append(ph); loader.observe(ph);
    }
  }

  const fmtDur = sec => sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.floor(sec % 3600 / 60)}m` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  function table(head, rows) {
    const t = document.createElement("table");
    t.append(Object.assign(document.createElement("tr"), {}));
    head.forEach(h => t.firstChild.append(Object.assign(document.createElement("th"), { textContent: h })));
    rows.forEach(r => { const tr = document.createElement("tr"); r.forEach(c => tr.append(Object.assign(document.createElement("td"), { textContent: c }))); t.append(tr); });
    return t;
  }
  async function loadActivity(base) {
    const box = $("act"); if (!box) return;
    const r = await api(`${base}/activity`).catch(() => null);
    if (!r || !r.ok) { box.textContent = "Could not load activity."; return; }
    const { events, visits, now } = await r.json();
    const when = ts => new Date(ts).toLocaleString();
    box.replaceChildren(
      Object.assign(document.createElement("h3"), { textContent: "Reading sessions" }),
      visits.length ? table(["Reader", "Started", "Reading time", "Furthest page", "Page views", "Most time on", "Status"],
        visits.map(v => [v.email, when(v.started_at), fmtDur(v.active_s), v.max_page, v.views,
          v.top.map(p => `p.${p.page} (${fmtDur(p.seconds)})`).join(", ") || "-", now - v.last_seen < 120e3 ? "reading now" : "ended " + when(v.last_seen)]))
        : Object.assign(document.createElement("p"), { textContent: "Nobody has opened the script yet." }),
      Object.assign(document.createElement("h3"), { textContent: "Recent events" }),
      table(["Time", "Who", "Event", "Detail", "IP"], events.map(e => [when(e.ts), e.email, e.action, e.detail || "", e.ip || ""])));
  }

  // Admin tools. The base path comes from /api/me, which only admins receive; nothing here is guessable or public.
  function adminPanel(base) {
    $("adm").innerHTML = `<section class="panel"><h2>Admin</h2>
      <form id="addf"><input id="ne" type="email" placeholder="New reader's email" required maxlength="200"><button>Add reader</button></form>
      <div id="addres"></div>
      <div class="row"><input id="pdf" type="file" accept="application/pdf"><button id="upb" type="button">Upload and replace script</button></div>
      <div id="upres"></div></section>
      <section class="panel"><h2>Reading activity <button id="actr" type="button">Refresh</button></h2><div id="act">Loading…</div></section>`;
    $("actr").onclick = () => loadActivity(base);
    loadActivity(base); actTimer = setInterval(() => loadActivity(base), 30e3);
    $("addf").onsubmit = async ev => {
      ev.preventDefault();
      const r = await api(`${base}/users`, { email: $("ne").value });
      const out = $("addres"); out.replaceChildren();
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { out.textContent = j.error || "Failed"; return; }
      const pw = document.createElement("code"); pw.dataset.copy = "1"; pw.textContent = j.password;
      const cp = document.createElement("button"); cp.type = "button"; cp.textContent = "Copy";
      cp.onclick = () => navigator.clipboard.writeText(j.password).then(() => cp.textContent = "Copied");
      out.append(`Created ${j.email}. Password (shown once): `, pw, " ", cp);
      $("ne").value = "";
    };
    $("upb").onclick = async () => {
      const f = $("pdf").files[0], out = $("upres");
      if (!f) { out.textContent = "Choose a PDF first."; return; }
      if (f.size > 50 * 1024 * 1024) { out.textContent = "File is over 50 MB."; return; }
      out.textContent = "Uploading…"; $("upb").disabled = true;
      try {
        const r = await fetch(API + base + "/script", { method: "POST", credentials: "include", cache: "no-store",
          headers: { "Content-Type": "application/pdf" }, body: f });
        const j = await r.json().catch(() => ({}));
        out.textContent = r.ok ? `Script replaced (${j.pages} pages).` : (j.error || "Upload failed");
        if (r.ok) { $("pdf").value = ""; loadPages(); }
      } catch { out.textContent = "Upload failed."; }
      $("upb").disabled = false;
    };
  }

  start();
})();
