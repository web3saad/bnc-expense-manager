(function () {
  "use strict";
  const API = (window.BNC_API || "").replace(/\/$/, "");
  const PARTNERS = ["Jazil", "Saad", "Arshak"];
  const COLOR = { Jazil: "var(--jazil)", Saad: "var(--saad)", Arshak: "var(--arshak)" };
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const inr = (n) => "₹" + (Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const todayStr = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const fmtDate = (s) => { const d = new Date(s + "T00:00:00"); return isNaN(d) ? s : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); };

  let passcode = store.get("bnc_pass") || "";
  let state = { entries: [], rate: 25.9, loaded: false };
  let filter = "all";
  let editing = null;
  let form = { type: "expense", by: store.get("bnc_who") || "Saad", to: "Jazil" };
  let saving = false;

  // ---------- API ----------
  async function api(path, opts) {
    opts = opts || {};
    let res;
    try {
      res = await fetch(API + path, {
        method: opts.method || "GET",
        headers: { Authorization: "Bearer " + passcode, "Content-Type": "application/json" },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      const err = new Error("Can't reach the server. Check your internet and try again."); err.network = true; throw err;
    }
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (res.status === 401) { const err = new Error(data.error || "Wrong passcode"); err.auth = true; throw err; }
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    return data;
  }

  async function load() {
    try {
      const d = await api("/api/state");
      state.entries = d.entries; state.rate = d.rate; state.loaded = true;
      banner("");
      renderAll();
    } catch (e) {
      if (e.auth) { showLogin(passcode ? e.message : ""); return; }
      banner(e.message, true);
      renderAll();
    }
  }

  // ---------- Calculations ----------
  const toINR = (e) => (Number(e.amount) || 0) * (e.currency === "AED" ? state.rate : 1);
  function compute() {
    let exp = 0, inc = 0;
    const p = {}; PARTNERS.forEach((n) => (p[n] = { paid: 0, received: 0, sent: 0, got: 0 }));
    for (const e of state.entries) {
      const v = toINR(e);
      if (e.type === "expense") { exp += v; if (p[e.by]) p[e.by].paid += v; }
      else if (e.type === "income") { inc += v; if (p[e.by]) p[e.by].received += v; }
      else if (e.type === "payment") { if (p[e.by]) p[e.by].sent += v; if (p[e.to]) p[e.to].got += v; }
    }
    const net = exp - inc, share = net / 3;
    PARTNERS.forEach((n) => { const x = p[n]; x.balance = x.paid - x.received - share + x.sent - x.got; });
    return { exp, inc, net, share, p };
  }
  function settlements(p) {
    const cred = [], debt = [];
    PARTNERS.forEach((n) => { const b = Math.round(p[n].balance * 100) / 100; if (b > 0.009) cred.push({ n, b }); else if (b < -0.009) debt.push({ n, b: -b }); });
    cred.sort((a, b) => b.b - a.b); debt.sort((a, b) => b.b - a.b);
    const out = []; let i = 0, j = 0;
    while (i < debt.length && j < cred.length) {
      const amt = Math.min(debt[i].b, cred[j].b);
      out.push({ from: debt[i].n, to: cred[j].n, amt: Math.round(amt * 100) / 100 });
      debt[i].b -= amt; cred[j].b -= amt;
      if (debt[i].b < 0.01) i++;
      if (cred[j].b < 0.01) j++;
    }
    return out;
  }

  // ---------- Rendering ----------
  const chip = (n) => { const s = el("span", "chip"); const d = el("span", "dot"); d.style.setProperty("--c", COLOR[n]); s.append(d, el("span", null, n)); return s; };

  function renderHome() {
    const c = compute();
    $("tExp").textContent = inr(c.exp); $("tInc").textContent = inr(c.inc);
    $("tNetL").textContent = c.net >= 0 ? "Net loss" : "Net profit";
    $("tNet").textContent = inr(Math.abs(c.net)); $("tShare").textContent = inr(Math.abs(c.share));
    if (document.activeElement !== $("rate")) $("rate").value = state.rate;

    const sw = $("settle"); sw.replaceChildren();
    const s = settlements(c.p);
    if (!state.loaded) sw.append(el("div", "ok muted", "Loading…"));
    else if (!state.entries.length) sw.append(el("div", "ok muted", "No entries yet"));
    else if (!s.length) sw.append(el("div", "ok", "✓ Everyone is even"));
    else s.forEach((t) => {
      const r = el("div", "srow"), l = el("div", "sline");
      l.append(chip(t.from), el("span", "verb", "pays"), chip(t.to));
      r.append(l, el("span", "samt num", inr(t.amt)));
      sw.append(r);
    });

    const pw = $("partners"); pw.replaceChildren();
    PARTNERS.forEach((n) => {
      const x = c.p[n], card = el("div", "pcard");
      card.append(el("div", "pname")); card.firstChild.append(chip(n));
      const sp = el("div", "pspent"); sp.append(el("span", null, "Paid so far"), el("span", "num", inr(x.paid))); card.append(sp);
      const b = Math.round(x.balance * 100) / 100;
      const kind = b > 0.009 ? "get" : b < -0.009 ? "owe" : "even";
      const st = el("div", "pstatus " + kind);
      st.append(el("span", "t", kind === "get" ? "Gets back" : kind === "owe" ? "Owes" : "All square"),
        el("span", "a num", kind === "even" ? "₹0.00" : inr(Math.abs(b))));
      card.append(st); pw.append(card);
    });
  }

  function renderLedger() {
    const lw = $("ledger"); lw.replaceChildren();
    const list = state.entries.filter((e) => filter === "all" || e.type === filter);
    if (!list.length) { lw.append(el("div", "empty", !state.loaded ? "Loading…" : state.entries.length ? "Nothing of this kind yet." : "No entries yet. Tap + Add to create the first one.")); return; }
    list.forEach((e) => {
      const row = el("button", "entry"); row.type = "button";
      const main = el("div", "main");
      main.append(el("div", "etitle", e.title || "Partner payment"));
      const meta = el("div", "emeta");
      meta.append(el("span", "tag " + e.type, e.type));
      const who = el("span", null, e.type === "payment" ? e.by + " → " + e.to : e.by);
      who.style.cssText = "font-weight:600;color:" + (COLOR[e.by] || "inherit");
      meta.append(who, el("span", null, "· " + fmtDate(e.date)));
      main.append(meta); row.append(main);
      const amt = el("div", "eamt num " + e.type, (e.type === "expense" ? "− " : e.type === "income" ? "+ " : "") + inr(toINR(e)));
      if (e.currency === "AED") amt.append(el("small", null, Number(e.amount).toLocaleString("en-IN") + " AED"));
      row.append(amt);
      row.onclick = () => startEdit(e);
      lw.append(row);
    });
  }
  function renderAll() { renderHome(); renderLedger(); }

  function banner(msg, retry) {
    const b = $("banner"); b.hidden = !msg; b.replaceChildren();
    if (!msg) return;
    b.append(el("span", null, msg));
    if (retry) { const r = el("button", null, "Try again"); r.type = "button"; r.onclick = load; b.append(r); }
  }
  let toastTimer = null;
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2400); }

  // ---------- Form ----------
  function pick(containerId, key) {
    const w = $(containerId); w.replaceChildren();
    PARTNERS.forEach((n) => {
      const b = el("button"); b.type = "button"; b.style.setProperty("--c", COLOR[n]);
      b.setAttribute("aria-pressed", String(form[key] === n));
      const d = el("span", "dot"); d.style.setProperty("--c", COLOR[n]);
      b.append(d, el("span", null, n));
      b.onclick = () => { form[key] = n; if (key === "by") store.set("bnc_who", n); if (form.type === "payment" && form.to === form.by) form.to = PARTNERS.find((p) => p !== form.by); syncForm(); };
      w.append(b);
    });
  }
  function syncForm() {
    document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.type === form.type)));
    const t = form.type;
    $("titleLbl").textContent = t === "expense" ? "What was it for?" : t === "income" ? "Who paid / which sale?" : "Note (optional)";
    $("title").placeholder = t === "expense" ? "e.g. Printing – 4th order" : t === "income" ? "e.g. Client name – card" : "e.g. Settlement";
    $("byLbl").textContent = t === "expense" ? "Paid by" : t === "income" ? "Received by" : "Paid by";
    $("toWrap").hidden = t !== "payment";
    pick("byPick", "by"); pick("toPick", "to");
    $("submitBtn").textContent = editing ? "Save changes" : t === "expense" ? "Add expense" : t === "income" ? "Add income" : "Record payment";
    $("cancelBtn").hidden = !editing; $("deleteBtn").hidden = !editing;
    $("formTitle").textContent = editing ? "Edit entry" : "New entry";
    amtHint();
  }
  function amtHint() {
    const v = parseFloat($("amount").value), h = $("amtHint");
    h.textContent = $("currency").value === "AED" && v > 0 ? "≈ " + inr(v * state.rate) + " at 1 AED = ₹" + state.rate : "";
  }
  function setMsg(t, err) { const m = $("formMsg"); m.textContent = t || ""; m.className = "msg" + (err ? " err" : ""); }
  let armTimer = null;
  function disarm() { const d = $("deleteBtn"); d.classList.remove("armed"); d.textContent = "Delete"; clearTimeout(armTimer); }
  function resetForm() {
    editing = null; $("title").value = ""; $("amount").value = ""; $("currency").value = "INR"; $("date").value = todayStr();
    form.type = "expense"; setMsg(""); disarm(); syncForm();
  }
  function startEdit(e) {
    editing = e; form = { type: e.type, by: e.by, to: e.to || PARTNERS.find((p) => p !== e.by) };
    $("title").value = e.title || ""; $("amount").value = e.amount; $("currency").value = e.currency; $("date").value = e.date;
    setMsg(""); disarm(); syncForm();
    location.hash = "#add";
  }
  async function submit(ev) {
    ev.preventDefault();
    if (saving) return;
    const amount = parseFloat($("amount").value), title = $("title").value.trim();
    if (!(amount > 0)) return setMsg("Enter an amount greater than zero.", true);
    if (form.type !== "payment" && !title) return setMsg("Add a short description so everyone knows what it was.", true);
    if (form.type === "payment" && form.by === form.to) return setMsg("Pick two different partners.", true);
    const body = { type: form.type, title, amount, currency: $("currency").value, by: form.by, date: $("date").value || todayStr() };
    if (form.type === "payment") body.to = form.to;
    saving = true; $("submitBtn").disabled = true; setMsg("Saving…");
    try {
      if (editing) await api("/api/entries/" + editing.id, { method: "PUT", body });
      else await api("/api/entries", { method: "POST", body });
      const wasEdit = !!editing;
      await load(); resetForm();
      toast(wasEdit ? "Changes saved" : "Entry added");
      location.hash = "#entries";
    } catch (e) { if (e.auth) showLogin(e.message); else setMsg(e.message, true); }
    finally { saving = false; $("submitBtn").disabled = false; }
  }
  async function del() {
    const d = $("deleteBtn");
    if (!d.classList.contains("armed")) { d.classList.add("armed"); d.textContent = "Tap again to delete"; armTimer = setTimeout(disarm, 4000); return; }
    try { await api("/api/entries/" + editing.id, { method: "DELETE" }); await load(); resetForm(); toast("Entry deleted"); location.hash = "#entries"; }
    catch (e) { setMsg(e.message, true); }
  }

  // ---------- Pages ----------
  const VIEWS = ["home", "add", "entries"];
  function route() {
    let v = (location.hash || "#home").slice(1);
    if (!VIEWS.includes(v)) v = "home";
    if (v !== "add" && editing) resetForm();
    VIEWS.forEach((n) => { $("view-" + n).hidden = n !== v; });
    document.querySelectorAll(".tabs a").forEach((a) => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    window.scrollTo(0, 0);
  }

  // ---------- Login ----------
  function showLogin(msg) {
    $("app").hidden = true; $("login").hidden = false;
    $("loginMsg").textContent = msg || ""; $("passcode").value = ""; $("passcode").focus();
  }
  function showApp() { $("login").hidden = true; $("app").hidden = false; route(); }

  $("loginForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = $("passcode").value;
    if (!v) return;
    passcode = v; $("loginMsg").textContent = "";
    try {
      const d = await api("/api/state");
      store.set("bnc_pass", passcode);
      state.entries = d.entries; state.rate = d.rate; state.loaded = true;
      showApp(); renderAll();
    } catch (e) { passcode = ""; $("loginMsg").textContent = e.message; }
  });

  // ---------- Wire up ----------
  document.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { form.type = b.dataset.type; if (form.type === "payment" && form.to === form.by) form.to = PARTNERS.find((p) => p !== form.by); setMsg(""); syncForm(); }));
  document.querySelectorAll(".chips button").forEach((b) => (b.onclick = () => { filter = b.dataset.f; document.querySelectorAll(".chips button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); renderLedger(); }));
  $("form").addEventListener("submit", submit);
  $("cancelBtn").onclick = () => { resetForm(); location.hash = "#entries"; };
  $("deleteBtn").onclick = del;
  $("amount").addEventListener("input", amtHint);
  $("currency").addEventListener("change", amtHint);
  $("rateSave").onclick = async () => {
    const v = parseFloat($("rate").value);
    if (!(v > 0)) return toast("Enter a valid rate");
    try { const d = await api("/api/rate", { method: "PUT", body: { rate: v } }); state.rate = d.rate; renderAll(); toast("Rate saved"); }
    catch (e) { toast(e.message); }
  };
  window.addEventListener("hashchange", route);

  $("date").value = todayStr();
  syncForm();
  if (!API || API.includes("yourdomain")) {
    $("app").hidden = false; route();
    banner("Set your server address in config.js first (see README).", false);
  } else if (passcode) {
    showApp(); renderAll(); load();
  } else {
    showLogin("");
  }
})();
