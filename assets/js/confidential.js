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
  const inField = ev => ev.target.closest?.("input");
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

  function login(note = "") {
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
    app.innerHTML = `<div class="bar"><span id="who"></span><button id="out">Sign out</button></div><p id="msg">Loading…</p><div id="pages"></div>`;
    $("who").textContent = `Signed in · ${me.email} · view-only`;
    watermark(me.email); armIdle();
    $("out").onclick = async () => { await api("/api/logout", {}); login(); };
    const fail = r => r.status === 401 ? login("Session expired. Please sign in again.") : ($("msg").textContent = "Could not load the script. Please try again later.");
    const info = await api("/api/script/info");
    if (!info.ok) return fail(info);
    const { pages } = await info.json();
    for (let n = 1; n <= pages; n++) {
      const pr = await fetch(`${API}/api/script/page/${n}`, { credentials: "include", cache: "no-store" });
      if (!pr.ok) return fail(pr); // e.g. session expired mid-read
      $("msg")?.remove();
      const bmp = await createImageBitmap(await pr.blob()); // canvas, not <img>: no "save image as"
      if (!$("pages")) return; // signed out while loading
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0); bmp.close?.();
      $("pages").append(c);
    }
  }

  start();
})();
