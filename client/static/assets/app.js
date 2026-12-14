/* PharmaChain web client — vanilla JS, no build step, CSP-friendly (no inline handlers). */
"use strict";

(() => {
  // ------------------------------------------------------------------ constants
  const STATUS = {
    CREATED: { label: "Créé", tone: "blue", icon: "i-package" },
    IN_TRANSIT: { label: "En transit", tone: "amber", icon: "i-truck" },
    DELIVERED: { label: "Livré", tone: "green", icon: "i-package-check" },
    QUARANTINED: { label: "En quarantaine", tone: "red", icon: "i-octagon" },
  };
  const STATUS_ORDER = ["CREATED", "IN_TRANSIT", "DELIVERED", "QUARANTINED"];
  const ORGS = {
    org1: { key: "org1", msp: "Org1MSP", name: "PharmaLab", role: "Fabricant", peer: "peer0.org1.example.com:7051", initials: "PL" },
    org2: { key: "org2", msp: "Org2MSP", name: "MedDistrib", role: "Distributeur", peer: "peer0.org2.example.com:9051", initials: "MD" },
  };
  const MSP_TO_ORG = { Org1MSP: "org1", Org2MSP: "org2" };
  const VIEWS = {
    dashboard: { title: "Tableau de bord", subtitle: "Vue d'ensemble du registre partagé" },
    batches: { title: "Lots pharmaceutiques", subtitle: "État courant (world state) de tous les lots du canal" },
    alerts: { title: "Alertes", subtitle: "Ruptures de chaîne du froid, surveillance et échéances" },
    activity: { title: "Journal des transactions", subtitle: "Transactions soumises depuis ce poste" },
    network: { title: "Réseau", subtitle: "Topologie Hyperledger Fabric et règles du contrat" },
  };
  const FN_LABELS = {
    CreateBatch: "Création de lot",
    ShipBatch: "Expédition",
    RecordTemperature: "Relevé de température",
    ConfirmDelivery: "Confirmation de réception",
  };
  const STORAGE_PROFILES = [
    { label: "Réfrigéré 2–8 °C", min: 2, max: 8 },
    { label: "Congelé −25/−15 °C", min: -25, max: -15 },
    { label: "Ultra-froid −80/−60 °C", min: -80, max: -60 },
    { label: "Ambiant 15–25 °C", min: 15, max: 25 },
  ];
  const LOCATIONS = [
    "Entrepôt PharmaLab", "Quai expédition Org1", "Camion réfrigéré #4 — A7", "Camion réfrigéré #2 — A43",
    "Plateforme MedDistrib Mâcon", "Hub MedDistrib Lyon", "Chambre froide MedDistrib",
  ];
  const BATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
  const POLL_MS = 15000;
  const HEALTH_MS = 30000;
  const EXPIRY_WARN_DAYS = 180;
  const STALE_READING_HOURS = 12;

  // ------------------------------------------------------------------ utilities
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (id, cls = "") => `<svg class="icon ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  const nf = new Intl.NumberFormat("fr-FR");
  const tf = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const dtf = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const dshort = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const df = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
  const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
  const UNITS = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];

  const fmtNum = (n) => nf.format(n);
  const fmtTemp = (t) => `${tf.format(Number(t))} °C`;
  const fmtRange = (b) => `${tf.format(b.minTempC)} … ${tf.format(b.maxTempC)} °C`;
  const toDate = (s) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
  const fmtDateTime = (s) => { const d = toDate(s); return isNaN(d) ? "—" : dtf.format(d); };
  const fmtDate = (s) => { const d = toDate(s); return isNaN(d) ? "—" : df.format(d); };
  const shortId = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "—");
  function relTime(s) {
    const d = toDate(s);
    if (isNaN(d)) return "—";
    const diff = (d.getTime() - Date.now()) / 1000;
    if (Math.abs(diff) < 45) return "à l'instant";
    for (const [unit, sec] of UNITS) {
      if (Math.abs(diff) >= sec || unit === "minute") return rtf.format(Math.round(diff / sec), unit);
    }
    return "—";
  }
  function daysUntil(dateStr) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.round((toDate(dateStr) - today) / 86400000);
  }
  const orgOf = (msp) => ORGS[MSP_TO_ORG[msp]] || { key: "", msp: msp || "—", name: msp || "—", role: "", initials: "?" };
  const me = () => ORGS[state.org];
  const lastReading = (b) => (b.temperatureLogs && b.temperatureLogs.length ? b.temperatureLogs[b.temperatureLogs.length - 1] : null);
  const excursion = (b) => (b.temperatureLogs || []).find((r) => !r.inRange) || null;

  const badge = (status) => `<span class="badge ${esc(status)}">${esc((STATUS[status] || { label: status }).label)}</span>`;
  function orgChip(msp, withSub = true) {
    if (!msp) return `<span class="muted">—</span>`;
    const o = orgOf(msp);
    return `<span class="org-chip"><span class="avatar ${o.key}">${esc(o.initials)}</span><span>${esc(o.name)}${withSub ? `<small>${esc(o.msp)}</small>` : ""}</span></span>`;
  }
  const tempSpan = (r) => `<span class="temp ${r.inRange ? "ok" : "bad"}">${fmtTemp(r.tempC)}</span>`;

  // ------------------------------------------------------------------ state
  const state = {
    org: ORGS[store.get("pc.org", "org1")] ? store.get("pc.org", "org1") : "org1",
    health: null,
    healthError: null,
    latency: null,
    batches: [],
    sig: "",
    loaded: false,
    loading: false,
    error: null,
    lastSync: null,
    filter: { q: "", status: "ALL" },
    sort: { key: "updatedAt", dir: "desc" },
    view: "dashboard",
    batchId: null,
    drawerTab: "overview",
    drawerSig: "",
    history: {},
    txLog: store.get("pc.txlog", []),
  };

  // ------------------------------------------------------------------ API
  async function api(path, { method = "GET", body } = {}) {
    const opts = { method, headers: { "X-Fabric-Org": state.org, Accept: "application/json" } };
    if (body) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify({ ...body, org: state.org });
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      const err = new Error("Serveur PharmaChain injoignable. Vérifiez que « python client/server.py » est démarré.");
      err.code = "OFFLINE";
      throw err;
    }
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const err = new Error(data.error || `Erreur HTTP ${res.status}`);
      err.code = data.code || `HTTP_${res.status}`;
      err.status = res.status;
      err.fields = data.fields || null;
      throw err;
    }
    return data;
  }

  const ERROR_FR = [
    [/only Org1MSP can create batches/i, () => "Seul le fabricant (PharmaLab · Org1MSP) peut enregistrer un lot."],
    [/only current owner (\S+) can ship/i, (m) => `Seul le détenteur actuel (${orgOf(m[1]).name}) peut expédier ce lot.`],
    [/cannot be shipped from status (\w+)/i, (m) => `Expédition impossible depuis le statut « ${(STATUS[m[1]] || {}).label || m[1]} ».`],
    [/already QUARANTINED/i, () => "Lot déjà en quarantaine : le registre n'accepte plus de relevés."],
    [/QUARANTINED due to cold-chain breach/i, () => "Réception refusée : le lot est en quarantaine suite à une rupture de la chaîne du froid."],
    [/must be IN_TRANSIT to confirm delivery \(current: (\w+)\)/i, (m) => `La réception exige le statut « En transit » (statut actuel : ${(STATUS[m[1]] || {}).label || m[1]}).`],
    [/only designated recipient (\S+) can confirm/i, (m) => `Seul le destinataire désigné (${orgOf(m[1]).name}) peut confirmer la réception.`],
    [/batch (\S+) already exists/i, (m) => `Le lot ${m[1]} existe déjà sur le registre.`],
    [/batch (\S+) does not exist/i, (m) => `Le lot ${m[1]} n'existe pas sur le registre.`],
    [/crypto material not found/i, () => "Réseau Fabric non initialisé. Lancez « ./scripts/fabric.sh up » ou démarrez le serveur avec --demo."],
    [/connection refused|failed to create new connection|context deadline exceeded|error getting endorser client/i,
      () => "Les pairs Fabric ne répondent pas. Vérifiez que le réseau Docker est démarré (./scripts/fabric.sh up)."],
  ];
  function friendly(err) {
    const raw = err && err.message ? err.message : String(err);
    for (const [re, fn] of ERROR_FR) {
      const m = raw.match(re);
      if (m) return { message: fn(m), raw };
    }
    return { message: raw, raw: null };
  }
  const isNetworkError = (e) => e && ["OFFLINE", "NETWORK_UNAVAILABLE", "PEER_TIMEOUT"].includes(e.code);

  // ------------------------------------------------------------------ permissions (mirror of chaincode rules)
  function can(action, b) {
    const ok = { ok: true, reason: "" };
    const no = (reason) => ({ ok: false, reason });
    const msp = me().msp;
    const lbl = b ? (STATUS[b.status] || {}).label : "";
    switch (action) {
      case "create":
        return msp === "Org1MSP" ? ok : no("Seul le fabricant (PharmaLab · Org1MSP) peut enregistrer un lot.");
      case "ship":
        if (b.currentOwnerMSP !== msp) return no(`Seul le détenteur actuel (${orgOf(b.currentOwnerMSP).name}) peut expédier ce lot.`);
        if (b.status !== "CREATED") return no(`Expédition possible uniquement au statut « Créé » (actuel : ${lbl}).`);
        return ok;
      case "temp":
        if (b.status === "QUARANTINED") return no("Lot en quarantaine : le registre n'accepte plus de relevés.");
        return ok;
      case "deliver":
        if (b.status === "QUARANTINED") return no("Réception bloquée : lot en quarantaine.");
        if (b.status !== "IN_TRANSIT") return no(`La réception exige le statut « En transit » (actuel : ${lbl}).`);
        if (b.recipientMSP && b.recipientMSP !== msp) return no(`Seul le destinataire désigné (${orgOf(b.recipientMSP).name}) peut confirmer la réception.`);
        return ok;
      default:
        return no("Action inconnue.");
    }
  }

  // ------------------------------------------------------------------ data loading
  // Serialises refreshes: a call made while one is in flight waits for it, then re-fetches once,
  // so the UI always reflects writes committed just before the call.
  let inflight = null;
  let queued = null;
  function refresh(opts = {}) {
    if (inflight) {
      if (!queued) queued = inflight.then(() => { queued = null; return refresh({ silent: true }); });
      return queued;
    }
    inflight = doRefresh(opts).finally(() => { inflight = null; });
    return inflight;
  }

  async function doRefresh({ silent = false } = {}) {
    state.loading = true;
    updateSyncLabel();
    try {
      const data = await api("/api/batches");
      state.batches = Array.isArray(data.batches) ? data.batches : [];
      state.error = null;
      state.lastSync = Date.now();
    } catch (e) {
      const firstFailure = !state.error;
      state.error = e;
      if (!silent && state.loaded && firstFailure) toastError(e, "Synchronisation impossible");
    } finally {
      state.loaded = true;
      state.loading = false;
      renderAll();
    }
  }

  async function checkHealth() {
    const t0 = performance.now();
    try {
      state.health = await api("/api/health");
      state.healthError = null;
      state.latency = Math.round(performance.now() - t0);
    } catch (e) {
      state.healthError = e;
    }
    renderChrome();
    if (state.view === "network") renderView(true);
  }

  async function loadHistory(id, force = false) {
    const b = findBatch(id);
    const cached = state.history[id];
    if (!force && cached && (cached.status === "loading" || cached.status === "error" || (cached.status === "ok" && b && cached.updatedAt === b.updatedAt))) return;
    state.history[id] = { status: "loading", items: cached ? cached.items : null, updatedAt: b ? b.updatedAt : null };
    renderDrawer(true);
    try {
      const data = await api(`/api/batches/${encodeURIComponent(id)}/history`);
      state.history[id] = { status: "ok", items: data.history || [], updatedAt: b ? b.updatedAt : null };
    } catch (e) {
      state.history[id] = { status: "error", error: e, items: null };
    }
    renderDrawer(true);
  }

  const findBatch = (id) => state.batches.find((b) => b.batchID === id) || null;

  // ------------------------------------------------------------------ transactions
  async function submitTx(fn, endpoint, payload) {
    const entry = { id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, fn, batchID: payload.batchID, org: me().msp, at: new Date().toISOString() };
    try {
      const res = await api(endpoint, { method: "POST", body: payload });
      Object.assign(entry, { ok: true, txId: res.txId || null, validation: res.validation || "VALID" });
      pushTx(entry);
      delete state.history[payload.batchID];
      await refresh({ silent: true });
      return res;
    } catch (e) {
      if (e.code !== "VALIDATION_FAILED") {
        Object.assign(entry, { ok: false, error: friendly(e).message, code: e.code });
        pushTx(entry);
      }
      throw e;
    }
  }
  function pushTx(entry) {
    state.txLog = [entry, ...state.txLog].slice(0, 200);
    store.set("pc.txlog", state.txLog);
  }

  // ------------------------------------------------------------------ routing
  function parseHash() {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = h.split("?");
    const view = path.split("/")[0];
    state.view = VIEWS[view] ? view : "dashboard";
    const lot = new URLSearchParams(query).get("lot");
    const prev = state.batchId;
    state.batchId = lot || null;
    if (state.batchId !== prev) { state.drawerTab = "overview"; state.drawerSig = ""; }
  }
  const go = (view, lot) => { location.hash = `#/${view}${lot ? `?lot=${encodeURIComponent(lot)}` : ""}`; };
  const openBatch = (id) => go(state.view, id);
  const closeDrawer = () => go(state.view);

  // ------------------------------------------------------------------ rendering: chrome
  function renderAll(force = false) {
    const sig = JSON.stringify(state.batches) + (state.error ? state.error.code : "") + state.org;
    const changed = force || sig !== state.sig;
    state.sig = sig;
    renderChrome();
    if (changed) renderView(true);
    else updateSyncLabel();
    renderDrawer(changed);
  }

  function renderChrome() {
    const v = VIEWS[state.view];
    $("#pageTitle").textContent = v.title;
    $("#pageSubtitle").textContent = v.subtitle;
    document.title = `${v.title} · PharmaChain`;
    $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.view === state.view));

    const alerts = computeAlerts();
    $("#navCountBatches").textContent = state.loaded ? state.batches.length : "–";
    const ac = $("#navCountAlerts");
    ac.textContent = state.loaded ? alerts.critical.length + alerts.watch.length : "–";
    ac.classList.toggle("alert", alerts.critical.length > 0);

    const o = me();
    $("#orgBtn").innerHTML = `<span class="avatar ${o.key}">${o.initials}</span><span class="org-meta"><strong>${esc(o.name)}</strong><span>${esc(o.role)} · ${esc(o.msp)}</span></span>${icon("i-chev-down", "sm")}`;
    const nb = $("#newBatchBtn");
    const c = can("create");
    nb.disabled = !c.ok;
    nb.title = c.ok ? "Enregistrer un nouveau lot (N)" : c.reason;

    const h = state.health;
    const offline = state.healthError || (state.error && isNetworkError(state.error));
    const dot = $("#netDot");
    dot.className = `dot ${offline ? "err" : h ? (h.mode === "demo" ? "warn" : "ok pulse") : ""}`;
    $("#netLabel").textContent = offline ? "Hors ligne" : h ? (h.mode === "demo" ? "Registre simulé" : "Connecté au réseau") : "Connexion…";
    $("#netChannel").textContent = h ? h.channel : "—";
    $("#netChaincode").textContent = h ? h.chaincode : "—";
    $("#netMode").textContent = h ? (h.mode === "demo" ? "Démo" : "Fabric") : "—";
    $("#demoBanner").hidden = !(h && h.mode === "demo");

    const eb = $("#errorBanner");
    const err = state.healthError || (state.error && isNetworkError(state.error) ? state.error : null);
    eb.hidden = !err;
    if (err) $("#errorBannerText").textContent = friendly(err).message;
  }

  function updateSyncLabel() {
    const el = $("#syncLabel");
    if (!el) return;
    if (state.loading) el.innerHTML = `<span class="spinner"></span>Synchronisation…`;
    else if (state.error) el.innerHTML = `<span class="dot err"></span>Échec de synchronisation`;
    else if (state.lastSync) el.innerHTML = `<span class="dot ok"></span>Synchronisé ${esc(relTime(new Date(state.lastSync).toISOString()))}`;
    else el.textContent = "";
  }

  const syncBlock = (extra = "") => `
    <span class="sync" id="syncLabel"></span>
    ${extra}
    <button class="btn sm" data-action="refresh" title="Actualiser depuis le registre">${icon("i-refresh", "sm")}<span class="btn-label">Actualiser</span></button>`;

  // ------------------------------------------------------------------ rendering: views
  function renderView() {
    const root = $("#view");
    const r = { dashboard: viewDashboard, batches: viewBatches, alerts: viewAlerts, activity: viewActivity, network: viewNetwork }[state.view];
    root.innerHTML = r();
    updateSyncLabel();
  }

  function loadingOrError() {
    if (!state.loaded) {
      return `<div class="card"><div class="card-body stack">${Array.from({ length: 5 }, () => `<div class="skeleton" style="width:${40 + Math.random() * 55}%"></div>`).join("")}</div></div>`;
    }
    if (state.error && !state.batches.length) {
      const f = friendly(state.error);
      return `<div class="card"><div class="empty">
        <div class="icon-wrap">${icon("i-octagon", "lg")}</div>
        <h3>Registre inaccessible</h3>
        <p>${esc(f.message)}</p>
        <button class="btn primary" data-action="refresh">${icon("i-refresh", "sm")}Réessayer</button>
      </div></div>`;
    }
    return null;
  }

  function counts() {
    const c = { CREATED: 0, IN_TRANSIT: 0, DELIVERED: 0, QUARANTINED: 0 };
    state.batches.forEach((b) => { if (c[b.status] !== undefined) c[b.status] += 1; });
    return c;
  }

  // --- dashboard
  function viewDashboard() {
    const pending = loadingOrError();
    const head = `<div class="view-head"><div class="text-2">Identité active : <strong>${esc(me().name)}</strong> <span class="muted">(${esc(me().msp)})</span></div><div class="spacer"></div>${syncBlock()}</div>`;
    if (pending) return head + pending;

    const B = state.batches;
    const c = counts();
    const readings = B.flatMap((b) => b.temperatureLogs || []);
    const okReadings = readings.filter((r) => r.inRange).length;
    const compliance = readings.length ? Math.round((okReadings / readings.length) * 1000) / 10 : 100;
    const units = B.reduce((s, b) => s + (b.quantity || 0), 0);
    const qUnits = B.filter((b) => b.status === "QUARANTINED").reduce((s, b) => s + b.quantity, 0);
    const toReceive = B.filter((b) => b.status === "IN_TRANSIT" && b.recipientMSP === "Org2MSP").length;

    const kpis = `
      <div class="grid kpis">
        ${kpi("Lots enregistrés", fmtNum(B.length), `${fmtNum(units)} unités suivies`, "brand", "i-package")}
        ${kpi("En transit", fmtNum(c.IN_TRANSIT), `${toReceive} réception(s) attendue(s) chez MedDistrib`, "amber", "i-truck")}
        ${kpi("En quarantaine", fmtNum(c.QUARANTINED), c.QUARANTINED ? `${fmtNum(qUnits)} unités bloquées` : "Aucune rupture détectée", "red", "i-octagon")}
        ${kpi("Conformité thermique", `${tf.format(compliance)}<small>%</small>`, `${okReadings} / ${readings.length} relevés dans la plage`, "green", "i-thermo")}
      </div>`;

    const total = B.length || 1;
    const dist = `
      <div class="card">
        <div class="card-head"><div><h2>Répartition des lots</h2><p>Statut courant dans le world state</p></div></div>
        <div class="card-body">
          <div class="dist-bar">${STATUS_ORDER.map((s) => (c[s] ? `<span class="bg-${s}" style="width:${(c[s] / total) * 100}%" title="${esc(STATUS[s].label)} : ${c[s]}"></span>` : "")).join("")}</div>
          <div class="legend">${STATUS_ORDER.map((s) => `
            <button class="legend-item" data-action="filter-status" data-status="${s}">
              <span class="lbl"><span class="swatch bg-${s}"></span>${esc(STATUS[s].label)}</span>
              <strong>${c[s]}</strong>
            </button>`).join("")}
          </div>
        </div>
      </div>`;

    const events = deriveEvents(B).slice(0, 7);
    const activity = `
      <div class="card">
        <div class="card-head"><div><h2>Activité récente</h2><p>Dernières écritures sur le registre</p></div><div class="spacer"></div><a href="#/activity" class="btn sm ghost">Journal ${icon("i-chev-right", "sm")}</a></div>
        ${events.length ? `<ul class="list">${events.map(eventItem).join("")}</ul>` : emptyBlock("i-clock", "Aucune activité", "Les transactions apparaîtront ici.")}
      </div>`;

    const todo = actionItems();
    const todoCard = `
      <div class="card">
        <div class="card-head"><div><h2>À traiter</h2><p>Actions attendues de ${esc(me().name)}</p></div><div class="spacer"></div>${todo.length ? `<span class="badge plain neutral">${todo.length}</span>` : ""}</div>
        ${todo.length ? `<ul class="list">${todo.map((t) => `
          <li class="list-item clickable" data-action="open-batch" data-id="${esc(t.b.batchID)}">
            <span class="list-icon ${t.tone}">${icon(t.icon, "sm")}</span>
            <div class="list-main"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.b.batchID)} · ${esc(t.b.productName)}</div></div>
            ${icon("i-chev-right", "sm")}
          </li>`).join("")}</ul>` : emptyBlock("i-check-circle", "Rien à traiter", "Aucune action n'est requise pour votre organisation.")}
      </div>`;

    const al = computeAlerts();
    const alertsCard = `
      <div class="card">
        <div class="card-head"><div><h2>Alertes chaîne du froid</h2><p>Excursions et surveillance</p></div><div class="spacer"></div><a href="#/alerts" class="btn sm ghost">Tout voir ${icon("i-chev-right", "sm")}</a></div>
        ${al.critical.length + al.watch.length ? `<ul class="list">${[...al.critical, ...al.watch].slice(0, 4).map(alertItem).join("")}</ul>` : emptyBlock("i-shield", "Aucune alerte", "Tous les relevés sont conformes.")}
      </div>`;

    return `${head}${kpis}<div class="grid two"><div class="stack">${dist}${activity}</div><div class="stack">${todoCard}${alertsCard}</div></div>`;
  }

  const kpi = (label, value, sub, tone, ic) => `
    <div class="card kpi">
      <div class="kpi-top"><span>${esc(label)}</span><span class="kpi-icon ${tone}">${icon(ic, "sm")}</span></div>
      <div class="kpi-value">${value}</div>
      <div class="kpi-sub">${esc(sub)}</div>
    </div>`;

  const emptyBlock = (ic, title, text, action = "") => `
    <div class="empty"><div class="icon-wrap">${icon(ic)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;

  function deriveEvents(batches) {
    const ev = [];
    batches.forEach((b) => {
      ev.push({ at: b.createdAt, kind: "create", b });
      (b.temperatureLogs || []).forEach((r) => ev.push({ at: r.timestamp, kind: r.inRange ? "reading" : "excursion", b, r }));
      const lr = lastReading(b);
      const lastIsReading = lr && lr.timestamp === b.updatedAt;
      if (b.updatedAt !== b.createdAt && !lastIsReading) {
        if (b.status === "IN_TRANSIT") ev.push({ at: b.updatedAt, kind: "ship", b });
        if (b.status === "DELIVERED") ev.push({ at: b.updatedAt, kind: "deliver", b });
      }
    });
    return ev.sort((a, z) => toDate(z.at) - toDate(a.at));
  }

  function eventItem(e) {
    const b = e.b;
    const m = {
      create: ["brand", "i-package", "Lot enregistré", `${b.productName} · ${fmtNum(b.quantity)} unités`],
      reading: ["blue", "i-thermo", `Relevé ${fmtTemp(e.r && e.r.tempC)}`, `${e.r && e.r.location} · ${orgOf(e.r && e.r.recordedByMSP).name}`],
      excursion: ["red", "i-alert", `Excursion ${fmtTemp(e.r && e.r.tempC)} — quarantaine`, `${e.r && e.r.location} · ${orgOf(e.r && e.r.recordedByMSP).name}`],
      ship: ["amber", "i-truck", "Lot expédié", `Vers ${orgOf(b.recipientMSP).name}`],
      deliver: ["green", "i-package-check", "Réception confirmée", `Détenteur : ${orgOf(b.currentOwnerMSP).name}`],
    }[e.kind];
    return `
      <li class="list-item clickable" data-action="open-batch" data-id="${esc(b.batchID)}">
        <span class="list-icon ${m[0]}">${icon(m[1], "sm")}</span>
        <div class="list-main"><div class="t">${esc(m[2])} <span class="muted">· ${esc(b.batchID)}</span></div><div class="s">${esc(m[3])}</div></div>
        <span class="list-aside" title="${esc(fmtDateTime(e.at))}">${esc(relTime(e.at))}</span>
      </li>`;
  }

  function actionItems() {
    const msp = me().msp;
    const items = [];
    state.batches.forEach((b) => {
      if (b.status === "CREATED" && b.currentOwnerMSP === msp) items.push({ b, title: "Prêt à expédier", tone: "blue", icon: "i-truck" });
      if (b.status === "IN_TRANSIT" && (b.recipientMSP === msp || (!b.recipientMSP && b.currentOwnerMSP !== msp))) items.push({ b, title: "Réception à confirmer", tone: "amber", icon: "i-package-check" });
      if (b.status === "QUARANTINED" && (b.currentOwnerMSP === msp || b.recipientMSP === msp)) items.push({ b, title: "Quarantaine — investigation requise", tone: "red", icon: "i-octagon" });
    });
    return items;
  }

  function computeAlerts() {
    const critical = [];
    const watch = [];
    const expiry = [];
    state.batches.forEach((b) => {
      const ex = excursion(b);
      if (b.status === "QUARANTINED") critical.push({ type: "quarantine", b, r: ex });
      if (b.status === "IN_TRANSIT") {
        const lr = lastReading(b);
        const hours = lr ? (Date.now() - toDate(lr.timestamp)) / 3600000 : Infinity;
        if (hours > STALE_READING_HOURS) watch.push({ type: "stale", b, r: lr, hours });
      }
      if (b.status !== "QUARANTINED") {
        const d = daysUntil(b.expiryDate);
        if (d <= EXPIRY_WARN_DAYS) expiry.push({ type: "expiry", b, days: d });
      }
    });
    return { critical, watch, expiry: expiry.sort((a, z) => a.days - z.days) };
  }

  function alertItem(a) {
    const b = a.b;
    if (a.type === "quarantine") {
      const r = a.r;
      const dev = r ? (r.tempC > b.maxTempC ? `+${tf.format(r.tempC - b.maxTempC)} °C au-dessus du maximum` : `${tf.format(r.tempC - b.minTempC)} °C sous le minimum`) : "";
      return `
        <li class="list-item clickable" data-action="open-batch" data-id="${esc(b.batchID)}">
          <span class="list-icon red">${icon("i-octagon", "sm")}</span>
          <div class="list-main"><div class="t">${esc(b.batchID)} · ${esc(b.productName)}</div>
            <div class="s">${r ? `${fmtTemp(r.tempC)} relevé à ${esc(r.location)} (${esc(dev)})` : "Lot en quarantaine"}</div></div>
          <span class="list-aside">${r ? esc(relTime(r.timestamp)) : ""}</span>
        </li>`;
    }
    if (a.type === "stale") {
      return `
        <li class="list-item clickable" data-action="open-batch" data-id="${esc(b.batchID)}">
          <span class="list-icon amber">${icon("i-clock", "sm")}</span>
          <div class="list-main"><div class="t">${esc(b.batchID)} · ${esc(b.productName)}</div>
            <div class="s">En transit — aucun relevé depuis ${a.r ? esc(relTime(a.r.timestamp).replace(/^il y a /, "")) : "l'expédition"}</div></div>
          <span class="list-aside">Surveillance</span>
        </li>`;
    }
    const txt = a.days < 0 ? `Expiré depuis ${-a.days} j` : `Expire dans ${a.days} j`;
    return `
      <li class="list-item clickable" data-action="open-batch" data-id="${esc(b.batchID)}">
        <span class="list-icon ${a.days < 0 ? "red" : "neutral"}">${icon("i-calendar", "sm")}</span>
        <div class="list-main"><div class="t">${esc(b.batchID)} · ${esc(b.productName)}</div><div class="s">${esc(txt)} · ${esc(fmtDate(b.expiryDate))}</div></div>
        ${badge(b.status)}
      </li>`;
  }

  // --- batches
  function filteredBatches() {
    const q = state.filter.q.trim().toLowerCase();
    let list = state.batches.filter((b) => {
      if (state.filter.status !== "ALL" && b.status !== state.filter.status) return false;
      if (!q) return true;
      const hay = [b.batchID, b.productName, orgOf(b.currentOwnerMSP).name, orgOf(b.recipientMSP).name, b.currentOwnerMSP, (STATUS[b.status] || {}).label].join(" ").toLowerCase();
      return hay.includes(q);
    });
    const { key, dir } = state.sort;
    const val = (b) => {
      switch (key) {
        case "batchID": return b.batchID;
        case "status": return STATUS_ORDER.indexOf(b.status);
        case "quantity": return b.quantity;
        case "expiryDate": return b.expiryDate;
        case "lastTemp": { const r = lastReading(b); return r ? r.tempC : -Infinity; }
        default: return b.updatedAt;
      }
    };
    list = list.slice().sort((a, z) => {
      const x = val(a); const y = val(z);
      const cmp = typeof x === "number" ? x - y : String(x).localeCompare(String(y), "fr", { numeric: true });
      return dir === "asc" ? cmp : -cmp;
    });
    return list;
  }

  function viewBatches() {
    const pending = loadingOrError();
    const c = counts();
    const exportBtn = `<button class="btn sm" data-action="export-csv" title="Exporter la sélection en CSV">${icon("i-download", "sm")}<span class="btn-label">Exporter</span></button>`;
    const head = `<div class="view-head"><div class="text-2">${state.filter.q ? `Recherche : <strong>« ${esc(state.filter.q)} »</strong> <button class="btn sm ghost" data-action="clear-search">${icon("i-x", "sm")}Effacer</button>` : `${fmtNum(state.batches.length)} lot(s) sur le canal`}</div><div class="spacer"></div>${syncBlock(exportBtn)}</div>`;
    if (pending) return head + pending;

    const list = filteredBatches();
    const seg = [["ALL", "Tous", state.batches.length], ...STATUS_ORDER.map((s) => [s, STATUS[s].label, c[s]])]
      .map(([k, l, n]) => `<button class="${state.filter.status === k ? "active" : ""}" data-action="filter-status" data-status="${k}">${k !== "ALL" ? `<span class="swatch bg-${k}"></span>` : ""}${esc(l)}<span class="n">${n}</span></button>`).join("");

    const th = (key, label, cls = "") => {
      const active = state.sort.key === key;
      const ic = active ? (state.sort.dir === "asc" ? "i-up" : "i-down") : "i-sort";
      return `<th class="sortable ${cls}" data-action="sort" data-key="${key}" aria-sort="${active ? (state.sort.dir === "asc" ? "ascending" : "descending") : "none"}">${esc(label)}${icon(ic)}</th>`;
    };

    const rows = list.map((b) => {
      const lr = lastReading(b);
      const d = daysUntil(b.expiryDate);
      const expCls = d < 0 ? "err-text" : d <= EXPIRY_WARN_DAYS ? "warn-text" : "muted";
      const expTxt = d < 0 ? "Expiré" : d <= EXPIRY_WARN_DAYS ? `dans ${d} j` : relTime(b.expiryDate);
      const transfer = b.recipientMSP && b.recipientMSP !== b.currentOwnerMSP
        ? `<div class="cell-sub nowrap">→ ${esc(orgOf(b.recipientMSP).name)}</div>`
        : "";
      return `
        <tr data-action="open-batch" data-id="${esc(b.batchID)}" class="${b.batchID === state.batchId ? "selected" : ""}">
          <td><div class="cell-main mono nowrap">${esc(b.batchID)}</div><div class="cell-sub">${esc(b.productName)}</div></td>
          <td>${badge(b.status)}</td>
          <td>${orgChip(b.currentOwnerMSP, !transfer)}${transfer}</td>
          <td class="num right nowrap">${fmtNum(b.quantity)}</td>
          <td class="num nowrap">${fmtRange(b)}</td>
          <td class="nowrap">${lr ? `<div style="display:flex;align-items:center;gap:8px">${sparkline(b)}${tempSpan(lr)}</div>` : `<span class="muted">Aucun relevé</span>`}</td>
          <td class="nowrap"><div>${esc(fmtDate(b.expiryDate))}</div><div class="cell-sub ${expCls}">${esc(expTxt)}</div></td>
          <td class="muted nowrap" title="${esc(fmtDateTime(b.updatedAt))}">${esc(relTime(b.updatedAt))}</td>
        </tr>`;
    }).join("");

    const emptyState = state.batches.length
      ? emptyBlock("i-search", "Aucun résultat", "Aucun lot ne correspond aux filtres actuels.", `<button class="btn" data-action="reset-filters">Réinitialiser les filtres</button>`)
      : emptyBlock("i-package", "Registre vide", "Aucun lot n'est encore enregistré sur le canal.", can("create").ok ? `<button class="btn primary" data-action="new-batch">${icon("i-plus", "sm")}Enregistrer un lot</button>` : "");

    return `${head}
      <div class="card">
        <div class="toolbar"><div class="segmented" role="tablist" aria-label="Filtrer par statut">${seg}</div></div>
        ${list.length ? `<div class="table-wrap"><table class="data">
          <thead><tr>
            ${th("batchID", "Lot")}${th("status", "Statut")}<th>Détenteur</th>${th("quantity", "Qté", "right")}<th>Plage</th>${th("lastTemp", "Dernier relevé")}${th("expiryDate", "Expiration")}${th("updatedAt", "Mis à jour")}
          </tr></thead>
          <tbody>${rows}</tbody>
        </table></div>` : emptyState}
      </div>`;
  }

  function sparkline(b) {
    const logs = (b.temperatureLogs || []).slice(-10);
    const w = 64; const h = 22;
    const temps = logs.map((r) => r.tempC);
    let lo = Math.min(b.minTempC, ...temps); let hi = Math.max(b.maxTempC, ...temps);
    const pad = (hi - lo) * 0.15 || 1; lo -= pad; hi += pad;
    const y = (t) => h - ((t - lo) / (hi - lo)) * h;
    const x = (i) => (logs.length === 1 ? w / 2 : (i / (logs.length - 1)) * w);
    const pts = logs.map((r, i) => `${x(i).toFixed(1)},${y(r.tempC).toFixed(1)}`).join(" ");
    const last = logs[logs.length - 1];
    return `<svg width="${w}" height="${h}" viewBox="-2 -2 ${w + 4} ${h + 4}" aria-hidden="true">
      <rect x="0" y="${y(b.maxTempC).toFixed(1)}" width="${w}" height="${(y(b.minTempC) - y(b.maxTempC)).toFixed(1)}" class="chart-band" rx="2"/>
      ${logs.length > 1 ? `<polyline points="${pts}" class="chart-line" stroke-width="1.5"/>` : ""}
      <circle cx="${x(logs.length - 1).toFixed(1)}" cy="${y(last.tempC).toFixed(1)}" r="2.6" class="chart-pt ${last.inRange ? "ok" : "bad"}" stroke-width="0"/>
    </svg>`;
  }

  // --- alerts
  function viewAlerts() {
    const pending = loadingOrError();
    const head = `<div class="view-head"><div class="text-2">Surveillance automatique basée sur le world state</div><div class="spacer"></div>${syncBlock()}</div>`;
    if (pending) return head + pending;
    const a = computeAlerts();
    const section = (title, sub, items, emptyTitle, emptyText, ic) => `
      <div class="card">
        <div class="card-head"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><div class="spacer"></div><span class="badge plain neutral">${items.length}</span></div>
        ${items.length ? `<ul class="list">${items.map(alertItem).join("")}</ul>` : emptyBlock(ic, emptyTitle, emptyText)}
      </div>`;
    return `${head}
      <div class="stack">
        ${section("Ruptures de chaîne du froid", "Lots placés automatiquement en quarantaine par le contrat (relevé hors plage)", a.critical, "Aucune rupture", "Aucun lot n'est en quarantaine.", "i-shield")}
        <div class="grid half">
          ${section("Surveillance du transport", `Lots en transit sans relevé depuis plus de ${STALE_READING_HOURS} h`, a.watch, "Transport sous contrôle", "Tous les lots en transit ont un relevé récent.", "i-truck")}
          ${section("Échéances de péremption", `Lots expirant dans moins de ${EXPIRY_WARN_DAYS} jours`, a.expiry, "Aucune échéance proche", `Aucun lot n'expire dans les ${EXPIRY_WARN_DAYS} prochains jours.`, "i-calendar")}
        </div>
      </div>`;
  }

  // --- activity
  function viewActivity() {
    const log = state.txLog;
    const head = `<div class="view-head"><div class="text-2">Les transactions validées sont également consultables, de façon immuable, dans l'onglet <strong>Historique</strong> de chaque lot.</div><div class="spacer"></div>${log.length ? `<button class="btn sm" data-action="clear-log">${icon("i-x", "sm")}Vider le journal local</button>` : ""}</div>`;
    if (!log.length) {
      return head + `<div class="card">${emptyBlock("i-file", "Aucune transaction soumise", "Les transactions envoyées depuis ce navigateur (création, expédition, relevés, réception) seront listées ici avec leur identifiant de transaction Fabric.")}</div>`;
    }
    const rows = log.map((t) => `
      <tr ${t.batchID ? `data-action="open-batch" data-id="${esc(t.batchID)}"` : ""}>
        <td class="nowrap" title="${esc(fmtDateTime(t.at))}"><div>${esc(fmtDateTime(t.at))}</div><div class="cell-sub">${esc(relTime(t.at))}</div></td>
        <td><div class="cell-main">${esc(FN_LABELS[t.fn] || t.fn)}</div><div class="cell-sub mono">${esc(t.fn)}</div></td>
        <td class="mono nowrap">${esc(t.batchID || "—")}</td>
        <td>${orgChip(t.org)}</td>
        <td class="nowrap">${t.txId ? `<span class="hash" data-action="copy" data-value="${esc(t.txId)}" title="Copier l'identifiant">${esc(shortId(t.txId))}${icon("i-copy", "sm")}</span>` : `<span class="muted">—</span>`}</td>
        <td>${t.ok ? `<span class="badge DELIVERED">Validée</span>` : `<span class="badge QUARANTINED" title="${esc(t.error || "")}">Rejetée</span><div class="cell-sub" style="max-width:280px">${esc(t.error || "")}</div>`}</td>
      </tr>`).join("");
    return `${head}
      <div class="card"><div class="table-wrap"><table class="data">
        <thead><tr><th>Date</th><th>Opération</th><th>Lot</th><th>Signataire</th><th>Transaction</th><th>Résultat</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div></div>`;
  }

  // --- network
  function viewNetwork() {
    const h = state.health;
    const offline = !!(state.healthError || (state.error && isNetworkError(state.error)));
    const demo = h && h.mode === "demo";
    const st = offline ? `<span class="badge QUARANTINED">Hors ligne</span>` : h ? (demo ? `<span class="badge IN_TRANSIT">Simulé</span>` : `<span class="badge DELIVERED">En ligne</span>`) : `<span class="badge neutral">…</span>`;
    const node = (ic, tone, t, s, extra = "") => `<div class="node"><span class="list-icon ${tone}">${icon(ic)}</span><div><div class="t">${esc(t)}</div><div class="s">${esc(s)}</div>${extra}</div><span class="st">${st}</span></div>`;
    return `
      <div class="view-head"><div class="text-2">${demo ? "Mode démonstration : la topologie ci-dessous est celle du test-network ciblé en production." : "Topologie du réseau Hyperledger Fabric (test-network)."}</div><div class="spacer"></div>
        <button class="btn sm" data-action="health">${icon("i-refresh", "sm")}Tester la connexion</button></div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>Topologie</h2><p>Deux organisations pairs, un service d'ordonnancement Raft, un canal partagé</p></div></div>
          <div class="topo">
            <div class="topo-col">
              ${node("i-factory", "blue", "PharmaLab — Org1MSP", ORGS.org1.peer)}
              ${node("i-warehouse", "amber", "MedDistrib — Org2MSP", ORGS.org2.peer)}
            </div>
            <div class="topo-center"><div class="topo-link"></div></div>
            <div class="topo-col">
              <div class="channel-node"><div class="t">${icon("i-link", "sm")} ${esc(h ? h.channel : "mychannel")}</div><div class="s">chaincode ${esc(h ? h.chaincode : "pharmachain")} · Go</div></div>
              ${node("i-server", "neutral", "Orderer (Raft)", "orderer.example.com:7050")}
            </div>
          </div>
        </div>
        <div class="grid half">
          <div class="card">
            <div class="card-head"><div><h2>Connexion</h2><p>Passerelle API ↔ pairs Fabric</p></div></div>
            <div class="card-body"><div class="kv">
              <div class="k">Statut</div><div class="v">${st}</div>
              <div class="k">Mode</div><div class="v">${h ? (demo ? "Démonstration (registre en mémoire)" : "Fabric — CLI peer") : "—"}</div>
              <div class="k">Identité active</div><div class="v">${esc(me().name)} · ${esc(me().msp)}</div>
              <div class="k">Pair cible</div><div class="v mono">${esc(me().peer)}</div>
              <div class="k">Latence API</div><div class="v">${state.latency != null ? `${state.latency} ms` : "—"}</div>
              <div class="k">Dernière synchro</div><div class="v">${state.lastSync ? esc(relTime(new Date(state.lastSync).toISOString())) : "—"}</div>
              <div class="k">Version client</div><div class="v">${esc(h ? h.version : "—")}</div>
            </div>
            ${offline ? `<div class="callout red" style="margin:16px 0 0">${icon("i-octagon")}<div><strong>Réseau indisponible</strong><p>${esc(friendly(state.healthError || state.error).message)}</p></div></div>` : ""}
            </div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>Règles du contrat</h2><p>Appliquées par le chaincode à chaque transaction</p></div></div>
            <div class="card-body"><ul class="rules">
              <li>${icon("i-lock", "sm")}<span><strong>Création</strong> réservée au fabricant (Org1MSP), avec plage de température valide (min &lt; max).</span></li>
              <li>${icon("i-truck", "sm")}<span><strong>Expédition</strong> par le détenteur actuel uniquement, depuis le statut « Créé ».</span></li>
              <li>${icon("i-thermo", "sm")}<span><strong>Relevé hors plage</strong> : mise en quarantaine automatique et définitive du lot.</span></li>
              <li>${icon("i-package-check", "sm")}<span><strong>Réception</strong> par le destinataire désigné ; transfert de propriété, refusé si quarantaine.</span></li>
              <li>${icon("i-shield", "sm")}<span><strong>Endossement</strong> par les pairs des deux organisations avant ordonnancement.</span></li>
              <li>${icon("i-blocks", "sm")}<span><strong>Traçabilité</strong> : historique immuable par lot via <code>GetHistoryForKey</code>.</span></li>
            </ul></div>
          </div>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ drawer
  function renderDrawer(force = false) {
    const root = $("#drawerRoot");
    if (!state.batchId) {
      if (root.innerHTML) { root.innerHTML = ""; state.drawerSig = ""; document.body.style.overflow = ""; }
      return;
    }
    const b = findBatch(state.batchId);
    const hist = state.history[state.batchId];
    const sig = JSON.stringify([b, state.org, state.drawerTab, hist && hist.status, hist && hist.items && hist.items.length, state.loaded]);
    if (!force && sig === state.drawerSig && root.innerHTML) return;
    state.drawerSig = sig;

    const prevScroll = $(".drawer-body", root) ? $(".drawer-body", root).scrollTop : 0;
    const isNew = !root.innerHTML;
    document.body.style.overflow = "hidden";

    if (!b) {
      root.innerHTML = `<div class="scrim" data-action="close-drawer"></div>
        <aside class="drawer" role="dialog" aria-modal="true" aria-label="Fiche lot">
          <div class="drawer-head"><div class="drawer-top"><div><h2>${esc(state.batchId)}</h2></div>
            <button class="btn ghost icon-only close" data-action="close-drawer" aria-label="Fermer">${icon("i-x")}</button></div><div style="height:16px"></div></div>
          <div class="drawer-body">${state.loaded ? emptyBlock("i-search", "Lot introuvable", "Ce lot n'existe pas (ou plus) dans le world state du canal.") : `<div class="stack"><div class="skeleton"></div><div class="skeleton" style="width:60%"></div></div>`}</div>
        </aside>`;
      return;
    }

    const actions = [
      ["ship", "i-truck", "Expédier"],
      ["temp", "i-thermo", "Relevé de température"],
      ["deliver", "i-package-check", "Confirmer la réception"],
    ].map(([a, ic, label]) => {
      const p = can(a, b);
      const primary = (a === "ship" && b.status === "CREATED") || (a === "deliver" && b.status === "IN_TRANSIT");
      return `<button class="btn sm ${primary && p.ok ? "primary" : ""}" data-action="${a}" data-id="${esc(b.batchID)}" ${p.ok ? "" : "disabled"} title="${esc(p.ok ? label : p.reason)}">${icon(ic, "sm")}${esc(label)}</button>`;
    }).join("");
    const next = b.status === "CREATED" ? can("ship", b) : b.status === "IN_TRANSIT" ? can("deliver", b) : null;
    const hint = next && !next.ok ? `<div class="hint">${icon("i-lock", "sm")}<span>${esc(next.reason)} Changez d'identité via le sélecteur en haut à droite pour agir au nom de l'autre organisation.</span></div>` : "";

    const nReadings = (b.temperatureLogs || []).length;
    const tabs = [["overview", "Aperçu", null], ["readings", "Relevés", nReadings], ["history", "Historique blockchain", null]]
      .map(([k, l, n]) => `<button class="${state.drawerTab === k ? "active" : ""}" data-action="drawer-tab" data-tab="${k}" role="tab" aria-selected="${state.drawerTab === k}">${esc(l)}${n != null ? `<span class="n">${n}</span>` : ""}</button>`).join("");

    const body = state.drawerTab === "readings" ? drawerReadings(b) : state.drawerTab === "history" ? drawerHistory(b) : drawerOverview(b);

    root.innerHTML = `
      ${isNew ? `<div class="scrim" data-action="close-drawer"></div>` : `<div class="scrim" data-action="close-drawer" style="animation:none"></div>`}
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="Fiche lot ${esc(b.batchID)}" ${isNew ? "" : `style="animation:none"`}>
        <div class="drawer-head">
          <div class="drawer-top">
            <div style="min-width:0">
              <h2><span class="mono">${esc(b.batchID)}</span>${badge(b.status)}</h2>
              <p>${esc(b.productName)} · ${fmtNum(b.quantity)} unités</p>
            </div>
            <button class="btn ghost icon-only close" data-action="close-drawer" aria-label="Fermer (Échap)" title="Fermer (Échap)">${icon("i-x")}</button>
          </div>
          <div class="drawer-actions">${actions}
            <button class="btn sm ghost" data-action="copy" data-value="${esc(b.batchID)}" title="Copier l'identifiant du lot">${icon("i-copy", "sm")}Copier l'ID</button>
          </div>
          ${hint}
          <div class="tabs" role="tablist">${tabs}</div>
        </div>
        <div class="drawer-body">${body}</div>
      </aside>`;
    if (!isNew) $(".drawer-body", root).scrollTop = prevScroll;
    if (isNew) $(".drawer .close", root).focus({ preventScroll: true });
    if (state.drawerTab === "history") loadHistory(b.batchID);
  }

  function stepper(b) {
    const steps = b.status === "QUARANTINED"
      ? [["done", "Enregistré", fmtDate(b.createdAt)], ["failed", "Quarantaine", "Rupture chaîne du froid"], ["", "Livraison", "Bloquée"]]
      : [
        ["done", "Enregistré", fmtDate(b.createdAt)],
        [b.status === "CREATED" ? "current" : "done", "Expédié", b.status === "CREATED" ? "En attente" : `vers ${orgOf(b.recipientMSP).name}`],
        [b.status === "DELIVERED" ? "done" : b.status === "IN_TRANSIT" ? "current" : "", "Réceptionné", b.status === "DELIVERED" ? fmtDate(b.updatedAt) : b.status === "IN_TRANSIT" ? "En attente" : "—"],
      ];
    return `<div class="stepper">${steps.map(([cls, label, sub], i) => `
      <div class="step ${cls}"><span class="bullet">${cls === "done" ? icon("i-check", "sm") : cls === "failed" ? icon("i-x", "sm") : !cls && b.status === "QUARANTINED" ? icon("i-lock", "sm") : i + 1}</span>
      ${esc(label)}<small>${esc(sub)}</small></div>`).join("")}</div>`;
  }

  function drawerOverview(b) {
    const ex = excursion(b);
    const msp = me().msp;
    let callout = "";
    if (b.status === "QUARANTINED") {
      callout = `<div class="callout red">${icon("i-octagon")}<div><strong>Lot en quarantaine</strong><p>${ex ? `Relevé de ${fmtTemp(ex.tempC)} hors plage autorisée (${fmtRange(b)}) à ${esc(ex.location)}, par ${esc(orgOf(ex.recordedByMSP).name)} le ${esc(fmtDateTime(ex.timestamp))}.` : "Rupture de chaîne du froid détectée."} Le lot ne peut plus être livré.</p></div></div>`;
    } else if (b.status === "IN_TRANSIT" && b.recipientMSP === msp) {
      callout = `<div class="callout blue">${icon("i-info")}<div><strong>Ce lot vous est destiné</strong><p>Enregistrez un relevé à l'arrivée puis confirmez la réception pour en devenir détenteur.</p></div></div>`;
    } else if (b.status === "CREATED" && b.currentOwnerMSP === msp) {
      callout = `<div class="callout blue">${icon("i-info")}<div><strong>Prêt à expédier</strong><p>Expédiez ce lot vers le distributeur pour démarrer le suivi de transport.</p></div></div>`;
    }
    const d = daysUntil(b.expiryDate);
    const expTxt = d < 0 ? `<span class="err-text">Expiré</span>` : `<span class="${d <= EXPIRY_WARN_DAYS ? "warn-text" : "muted"}">${d} jours restants</span>`;
    return `
      ${callout}
      ${stepper(b)}
      <dl class="dl">
        <div><dt>Produit</dt><dd>${esc(b.productName)}</dd></div>
        <div><dt>Quantité</dt><dd>${fmtNum(b.quantity)} unités</dd></div>
        <div><dt>Fabricant</dt><dd>${orgChip(b.manufacturer)}</dd></div>
        <div><dt>Détenteur actuel</dt><dd>${orgChip(b.currentOwnerMSP)}</dd></div>
        <div><dt>Destinataire</dt><dd>${orgChip(b.recipientMSP)}</dd></div>
        <div><dt>Plage autorisée</dt><dd>${fmtRange(b)}</dd></div>
        <div><dt>Expiration</dt><dd>${esc(fmtDate(b.expiryDate))} · ${expTxt}</dd></div>
        <div><dt>Relevés</dt><dd>${(b.temperatureLogs || []).length} (${(b.temperatureLogs || []).filter((r) => !r.inRange).length} hors plage)</dd></div>
        <div><dt>Créé le</dt><dd>${esc(fmtDateTime(b.createdAt))}</dd></div>
        <div><dt>Dernière écriture</dt><dd>${esc(fmtDateTime(b.updatedAt))}</dd></div>
      </dl>
      <h3 class="section-title">${icon("i-thermo", "sm")}Courbe de température <span class="muted">· ${(b.temperatureLogs || []).length} relevé(s)</span></h3>
      ${tempChart(b)}`;
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  function tempChart(b) {
    const logs = b.temperatureLogs || [];
    if (!logs.length) return `<div class="chart-box">${emptyBlock("i-thermo", "Aucun relevé", "Aucune mesure de température n'a encore été inscrite au registre.")}</div>`;
    const W = 580; const H = 220;
    const P = { l: 44, r: 16, t: 14, b: 30 };
    const temps = logs.map((r) => r.tempC);
    let lo = Math.min(b.minTempC, ...temps); let hi = Math.max(b.maxTempC, ...temps);
    const span = hi - lo || 2; lo -= span * 0.3; hi += span * 0.3;
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const iw = W - P.l - P.r; const ih = H - P.t - P.b;
    const x = (i) => P.l + (logs.length === 1 ? iw / 2 : (i / (logs.length - 1)) * iw);
    const y = (t) => P.t + ((hi - t) / (hi - lo)) * ih;
    const ticks = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    const grid = ticks.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/><text x="${P.l - 8}" y="${y(v) + 3.5}" text-anchor="end" class="chart-axis">${tf.format(v)}°</text>`).join("");
    const band = `<rect x="${P.l}" y="${y(b.maxTempC)}" width="${iw}" height="${y(b.minTempC) - y(b.maxTempC)}" class="chart-band"/>
      <line x1="${P.l}" x2="${W - P.r}" y1="${y(b.maxTempC)}" y2="${y(b.maxTempC)}" class="chart-limit"/>
      <line x1="${P.l}" x2="${W - P.r}" y1="${y(b.minTempC)}" y2="${y(b.minTempC)}" class="chart-limit"/>`;
    const path = logs.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r.tempC).toFixed(1)}`).join(" ");
    const area = logs.length > 1 ? `<path d="${path} L${x(logs.length - 1).toFixed(1)},${P.t + ih} L${x(0).toFixed(1)},${P.t + ih} Z" class="chart-area"/>` : "";
    const every = Math.max(1, Math.ceil(logs.length / 6));
    const xl = logs.map((r, i) => (i % every === 0 || i === logs.length - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="${logs.length === 1 ? "middle" : i === 0 ? "start" : i === logs.length - 1 ? "end" : "middle"}" class="chart-axis">${esc(dshort.format(toDate(r.timestamp)))}</text>` : "")).join("");
    const pts = logs.map((r, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(r.tempC).toFixed(1)}" r="${r.inRange ? 4.5 : 6}" class="chart-pt ${r.inRange ? "ok" : "bad"}"><title>${esc(`${fmtTemp(r.tempC)} — ${r.location}\n${fmtDateTime(r.timestamp)} · ${orgOf(r.recordedByMSP).name}${r.inRange ? "" : "\nHORS PLAGE"}`)}</title></circle>`).join("");
    return `<div class="chart-box">
      <div class="chart-legend"><span><span class="swatch" style="background:var(--green);opacity:.4"></span>Plage autorisée ${fmtRange(b)}</span><span><span class="swatch" style="background:var(--brand)"></span>Conforme</span><span><span class="swatch" style="background:var(--red)"></span>Hors plage</span></div>
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de température du lot ${esc(b.batchID)}">${grid}${band}${area}${logs.length > 1 ? `<path d="${path}" class="chart-line"/>` : ""}${pts}${xl}</svg>
    </div>`;
  }

  function drawerReadings(b) {
    const logs = (b.temperatureLogs || []).slice().reverse();
    if (!logs.length) {
      return emptyBlock("i-thermo", "Aucun relevé", "Aucune mesure n'a été enregistrée pour ce lot.", can("temp", b).ok ? `<button class="btn primary" data-action="temp" data-id="${esc(b.batchID)}">${icon("i-plus", "sm")}Ajouter un relevé</button>` : "");
    }
    return `<div class="card" style="box-shadow:none"><div class="table-wrap"><table class="data">
      <thead><tr><th>Date</th><th class="right">Temp.</th><th>Lieu / capteur</th><th>Relevé par</th><th>Conformité</th></tr></thead>
      <tbody>${logs.map((r) => `<tr style="cursor:default">
        <td class="nowrap"><div>${esc(fmtDateTime(r.timestamp))}</div><div class="cell-sub">${esc(relTime(r.timestamp))}</div></td>
        <td class="right nowrap">${tempSpan(r)}</td>
        <td>${esc(r.location)}</td>
        <td>${orgChip(r.recordedByMSP, false)}</td>
        <td>${r.inRange ? `<span class="badge DELIVERED">Conforme</span>` : `<span class="badge QUARANTINED">Hors plage</span>`}</td>
      </tr>`).join("")}</tbody></table></div></div>`;
  }

  function describeHistory(history) {
    const sorted = history.slice().sort((a, z) => toDate(a.timestamp) - toDate(z.timestamp));
    return sorted.map((h, i) => {
      const cur = h.record;
      const prev = i > 0 ? sorted[i - 1].record : null;
      const base = { h, changes: [] };
      if (h.isDelete || !cur) return { ...base, title: "Suppression de la clé", tone: "red", ic: "i-x", actor: null, desc: "" };
      if (!prev) {
        return {
          ...base, title: "Lot enregistré", tone: "brand", ic: "i-package", actor: cur.manufacturer,
          desc: `${cur.productName} · ${fmtNum(cur.quantity)} unités · plage ${fmtRange(cur)}`,
          changes: cur.status !== "CREATED" ? [["État initial", null, badge(cur.status)]] : [],
        };
      }
      const changes = [];
      if (prev.status !== cur.status) changes.push(["Statut", badge(prev.status), badge(cur.status)]);
      if (prev.currentOwnerMSP !== cur.currentOwnerMSP) changes.push(["Détenteur", esc(orgOf(prev.currentOwnerMSP).name), esc(orgOf(cur.currentOwnerMSP).name)]);
      if (prev.recipientMSP !== cur.recipientMSP) changes.push(["Destinataire", esc(orgOf(prev.recipientMSP).name), esc(orgOf(cur.recipientMSP).name)]);
      const added = (cur.temperatureLogs || []).slice((prev.temperatureLogs || []).length);
      if (added.length) {
        const r = added[added.length - 1];
        return { ...base, changes, title: r.inRange ? "Relevé de température" : "Excursion de température", tone: r.inRange ? "blue" : "red", ic: r.inRange ? "i-thermo" : "i-alert", actor: r.recordedByMSP, desc: `${fmtTemp(r.tempC)} · ${r.location}${r.inRange ? "" : " — quarantaine automatique"}` };
      }
      if (prev.status === "CREATED" && cur.status === "IN_TRANSIT") return { ...base, changes, title: "Expédition", tone: "amber", ic: "i-truck", actor: prev.currentOwnerMSP, desc: `Vers ${orgOf(cur.recipientMSP).name}` };
      if (cur.status === "DELIVERED" && prev.status !== "DELIVERED") return { ...base, changes, title: "Réception confirmée", tone: "green", ic: "i-package-check", actor: cur.currentOwnerMSP, desc: "Transfert de propriété enregistré" };
      return { ...base, changes, title: "Mise à jour", tone: "", ic: "i-file", actor: null, desc: "" };
    }).reverse();
  }

  function drawerHistory(b) {
    const hist = state.history[b.batchID];
    const head = `<div class="callout green">${icon("i-blocks")}<div><strong>Historique immuable</strong><p>Chaque version du lot provient de <code>GetHistoryForKey</code> : elle est horodatée, liée à une transaction validée et ne peut être ni modifiée ni supprimée.</p></div></div>`;
    if (!hist || (hist.status === "loading" && !hist.items)) {
      return head + `<div class="stack">${[1, 2, 3].map(() => `<div style="display:flex;gap:12px"><div class="skeleton" style="width:30px;height:30px;border-radius:50%"></div><div style="flex:1" class="stack"><div class="skeleton" style="width:40%"></div><div class="skeleton" style="width:75%"></div></div></div>`).join("")}</div>`;
    }
    if (hist.status === "error") {
      return head + emptyBlock("i-octagon", "Historique indisponible", friendly(hist.error).message, `<button class="btn" data-action="reload-history" data-id="${esc(b.batchID)}">${icon("i-refresh", "sm")}Réessayer</button>`);
    }
    const items = describeHistory(hist.items || []);
    if (!items.length) return head + emptyBlock("i-blocks", "Aucune version", "Aucune écriture trouvée pour cette clé.");
    return `${head}
      <div style="display:flex;align-items:center;margin-bottom:14px"><span class="muted">${items.length} version(s) sur le registre</span><span style="flex:1"></span>
        <button class="btn sm ghost" data-action="reload-history" data-id="${esc(b.batchID)}">${hist.status === "loading" ? `<span class="spinner"></span>` : icon("i-refresh", "sm")}Actualiser</button></div>
      <ol class="timeline">${items.map((it) => `
        <li>
          <span class="tl-icon ${it.tone}">${icon(it.ic, "sm")}</span>
          <div class="tl-head"><strong>${esc(it.title)}</strong>${it.actor ? `<span class="muted">par ${esc(orgOf(it.actor).name)}</span>` : ""}<time title="${esc(it.h.timestamp)}">${esc(fmtDateTime(it.h.timestamp))}</time></div>
          ${it.desc ? `<div class="tl-desc">${esc(it.desc)}</div>` : ""}
          ${it.changes.map(([k, from, to]) => `<div class="diff"><span class="muted">${esc(k)} :</span>${from ? `<span class="from">${from}</span>${icon("i-arrow-right", "sm")}` : ""}${to}</div>`).join("")}
          <div class="tl-tx">Tx <span class="hash" data-action="copy" data-value="${esc(it.h.txId)}" title="Copier l'identifiant de transaction">${esc(shortId(it.h.txId))}${icon("i-copy", "sm")}</span></div>
        </li>`).join("")}</ol>`;
  }

  // ------------------------------------------------------------------ modals
  let modalCleanup = null;

  function openModal({ ic, tone = "brand", title, subtitle = "", body, submitLabel, submitClass = "primary", footNote = "", onSubmit, onMount }) {
    closeModal();
    const root = $("#modalRoot");
    const lastFocus = document.activeElement;
    root.innerHTML = `
      <div class="modal-wrap">
        <form class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle" novalidate autocomplete="off">
          <div class="modal-head">
            <span class="list-icon ${tone}">${icon(ic)}</span>
            <div><h3 id="modalTitle">${esc(title)}</h3>${subtitle ? `<p>${subtitle}</p>` : ""}</div>
            <button type="button" class="btn ghost icon-only sm close" data-action="close-modal" aria-label="Fermer">${icon("i-x", "sm")}</button>
          </div>
          <div class="modal-body">
            <div class="callout red" id="formError" hidden>${icon("i-octagon")}<div><strong>Transaction rejetée</strong><p id="formErrorText"></p></div></div>
            ${body}
          </div>
          <div class="modal-foot">
            ${footNote ? `<div class="left">${icon("i-shield", "sm")}${footNote}</div>` : ""}
            <button type="button" class="btn" data-action="close-modal">Annuler</button>
            <button type="submit" class="btn ${submitClass}" id="modalSubmit">${esc(submitLabel)}</button>
          </div>
        </form>
      </div>`;
    const wrap = $(".modal-wrap", root);
    const form = $("form", root);
    wrap.addEventListener("mousedown", (e) => { if (e.target === wrap) closeModal(); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearFieldErrors(form);
      $("#formError").hidden = true;
      const btn = $("#modalSubmit");
      const label = btn.innerHTML;
      btn.classList.add("loading");
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span>Endossement en cours…`;
      $$("input,select,button", form).forEach((el) => { if (el !== btn) el.disabled = true; });
      try {
        await onSubmit(form);
        closeModal();
      } catch (err) {
        $$("input,select,button", form).forEach((el) => { el.disabled = false; });
        if (err && err.fields) {
          showFieldErrors(form, err.fields);
        } else if (err && err.message) {
          const f = friendly(err);
          $("#formErrorText").textContent = f.message;
          $("#formError").hidden = false;
        }
      } finally {
        if (btn.isConnected) { btn.classList.remove("loading"); btn.disabled = false; btn.innerHTML = label; if (onMount) onMount(form, true); }
      }
    });
    modalCleanup = () => { if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); };
    if (onMount) onMount(form, false);
    const first = $("input:not([type=hidden]):not([readonly]), select", form);
    if (first) setTimeout(() => first.focus(), 30);
  }

  function closeModal() {
    const root = $("#modalRoot");
    if (!root.innerHTML) return;
    root.innerHTML = "";
    if (modalCleanup) { const c = modalCleanup; modalCleanup = null; c(); }
  }

  function clearFieldErrors(form) { $$(".field.invalid", form).forEach((f) => f.classList.remove("invalid")); }
  function showFieldErrors(form, errors) {
    let focused = false;
    Object.entries(errors).forEach(([k, msg]) => {
      const f = $(`.field[data-field="${k}"]`, form);
      if (!f) return;
      f.classList.add("invalid");
      $(".err", f).textContent = msg;
      if (!focused) { const i = $("input,select", f); if (i) i.focus(); focused = true; }
    });
  }
  const field = (name, label, input, { full = false, help = "" } = {}) => `
    <div class="field ${full ? "full" : ""}" data-field="${name}">
      <label for="f-${name}">${label}</label>${input}
      ${help ? `<span class="help">${help}</span>` : ""}<span class="err"></span>
    </div>`;
  const summary = (rows) => `<div class="summary">${rows.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><span>${v}</span></div>`).join("")}</div>`;
  const val = (form, name) => { const el = form.elements[name]; return el ? el.value.trim() : ""; };

  function suggestBatchId() {
    const year = new Date().getFullYear();
    let max = 0;
    state.batches.forEach((b) => { const m = b.batchID.match(new RegExp(`^LOT-${year}-(\\d+)$`)); if (m) max = Math.max(max, Number(m[1])); });
    return `LOT-${year}-${String(max + 1).padStart(3, "0")}`;
  }

  function modalCreate() {
    const c = can("create");
    if (!c.ok) { toast({ type: "error", title: "Action non autorisée", message: c.reason }); return; }
    const exp = new Date(); exp.setFullYear(exp.getFullYear() + 1);
    const expStr = exp.toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    openModal({
      ic: "i-package", title: "Enregistrer un nouveau lot", subtitle: "Inscription sur le registre partagé du canal",
      submitLabel: "Enregistrer sur le registre",
      footNote: "Signé par Org1MSP",
      body: `<div class="form-grid">
        ${field("batchID", "Numéro de lot", `<input id="f-batchID" name="batchID" class="mono" value="${esc(suggestBatchId())}" maxlength="64" required />`, { help: "Identifiant unique, clé du world state." })}
        ${field("quantity", "Quantité", `<div class="input-affix"><input id="f-quantity" name="quantity" type="number" min="1" step="1" value="1000" required /><span>u.</span></div>`)}
        ${field("productName", "Produit", `<input id="f-productName" name="productName" placeholder="ex. Vaccin CryoVax-B 10 doses" maxlength="120" required />`, { full: true })}
        <div class="field full"><label>Profil de conservation</label><div class="presets">${STORAGE_PROFILES.map((p, i) => `<button type="button" class="preset ${i === 0 ? "active" : ""}" data-preset="${i}">${esc(p.label)}</button>`).join("")}</div></div>
        ${field("minTempC", "Température min.", `<div class="input-affix"><input id="f-minTempC" name="minTempC" type="number" step="0.1" value="2" required /><span>°C</span></div>`)}
        ${field("maxTempC", "Température max.", `<div class="input-affix"><input id="f-maxTempC" name="maxTempC" type="number" step="0.1" value="8" required /><span>°C</span></div>`)}
        ${field("expiryDate", "Date d'expiration", `<input id="f-expiryDate" name="expiryDate" type="date" min="${tomorrow}" value="${expStr}" required />`, { full: true })}
      </div>`,
      onMount(form, again) {
        if (again) return;
        $$(".preset", form).forEach((btn) => btn.addEventListener("click", () => {
          const p = STORAGE_PROFILES[Number(btn.dataset.preset)];
          form.elements.minTempC.value = p.min;
          form.elements.maxTempC.value = p.max;
          $$(".preset", form).forEach((x) => x.classList.toggle("active", x === btn));
        }));
        ["minTempC", "maxTempC"].forEach((n) => form.elements[n].addEventListener("input", () => {
          const mn = Number(form.elements.minTempC.value); const mx = Number(form.elements.maxTempC.value);
          $$(".preset", form).forEach((x) => { const p = STORAGE_PROFILES[Number(x.dataset.preset)]; x.classList.toggle("active", p.min === mn && p.max === mx); });
        }));
      },
      async onSubmit(form) {
        const p = {
          batchID: val(form, "batchID"), productName: val(form, "productName"),
          quantity: Number(val(form, "quantity")), minTempC: Number(val(form, "minTempC")),
          maxTempC: Number(val(form, "maxTempC")), expiryDate: val(form, "expiryDate"),
        };
        const errors = {};
        if (!p.batchID) errors.batchID = "Champ obligatoire.";
        else if (!BATCH_ID_RE.test(p.batchID)) errors.batchID = "3 à 64 caractères : lettres, chiffres, « . », « _ » ou « - ».";
        else if (findBatch(p.batchID)) errors.batchID = "Ce numéro de lot existe déjà sur le registre.";
        if (p.productName.length < 2) errors.productName = "Indiquez le nom du produit.";
        if (!Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 10000000) errors.quantity = "Entier entre 1 et 10 000 000.";
        if (val(form, "minTempC") === "" || isNaN(p.minTempC)) errors.minTempC = "Valeur requise.";
        if (val(form, "maxTempC") === "" || isNaN(p.maxTempC)) errors.maxTempC = "Valeur requise.";
        if (!errors.minTempC && !errors.maxTempC && p.minTempC >= p.maxTempC) errors.maxTempC = "Doit être supérieure à la température min.";
        if (!p.expiryDate) errors.expiryDate = "Date requise.";
        else if (daysUntil(p.expiryDate) <= 0) errors.expiryDate = "La date d'expiration doit être dans le futur.";
        if (Object.keys(errors).length) throw Object.assign(new Error("validation"), { fields: errors });
        const res = await submitTx("CreateBatch", "/api/batches/create", p);
        toastTx(res, "Lot enregistré", `${p.batchID} — ${p.productName} est inscrit sur le registre.`);
        openBatch(p.batchID);
      },
    });
  }

  function modalShip(b) {
    const c = can("ship", b);
    if (!c.ok) { toast({ type: "error", title: "Action non autorisée", message: c.reason }); return; }
    const targets = Object.values(ORGS).filter((o) => o.msp !== me().msp);
    openModal({
      ic: "i-truck", tone: "amber", title: "Expédier le lot", subtitle: `${esc(b.batchID)} · ${esc(b.productName)}`,
      submitLabel: "Confirmer l'expédition", footNote: `Signé par ${esc(me().msp)}`,
      body: `${summary([["Quantité", `${fmtNum(b.quantity)} unités`], ["Plage à respecter", fmtRange(b)], ["Dernier relevé", lastReading(b) ? tempSpan(lastReading(b)) : "—"]])}
        ${field("targetMSP", "Destinataire", `<select id="f-targetMSP" name="targetMSP">${targets.map((o) => `<option value="${o.msp}">${esc(o.name)} — ${esc(o.role)} (${o.msp})</option>`).join("")}</select>`, { help: "Seul le destinataire désigné pourra confirmer la réception." })}
        <div class="hint">${icon("i-info", "sm")}<span>Le lot passera au statut « En transit ». Les relevés de température restent possibles par les deux organisations.</span></div>`,
      async onSubmit(form) {
        const target = val(form, "targetMSP");
        const res = await submitTx("ShipBatch", "/api/batches/ship", { batchID: b.batchID, targetMSP: target });
        toastTx(res, "Lot expédié", `${b.batchID} est en transit vers ${orgOf(target).name}.`);
      },
    });
  }

  function modalTemp(b) {
    const c = can("temp", b);
    if (!c.ok) { toast({ type: "error", title: "Action non autorisée", message: c.reason }); return; }
    const lr = lastReading(b);
    const mid = Math.round(((b.minTempC + b.maxTempC) / 2) * 10) / 10;
    const lo = b.minTempC - (b.maxTempC - b.minTempC) * 0.6;
    const hi = b.maxTempC + (b.maxTempC - b.minTempC) * 0.6;
    const pct = (t) => Math.max(0, Math.min(100, ((t - lo) / (hi - lo)) * 100));
    const defaultLoc = me().key === "org1" ? (b.status === "IN_TRANSIT" ? "Camion réfrigéré #4 — A7" : "Entrepôt PharmaLab") : (b.status === "DELIVERED" ? "Chambre froide MedDistrib" : "Hub MedDistrib Lyon");
    openModal({
      ic: "i-thermo", tone: "blue", title: "Enregistrer un relevé", subtitle: `${esc(b.batchID)} · plage autorisée ${fmtRange(b)}`,
      submitLabel: "Enregistrer le relevé", footNote: `Signé par ${esc(me().msp)}`,
      body: `<div class="form-grid">
        ${field("tempC", "Température mesurée", `<div class="input-affix"><input id="f-tempC" name="tempC" type="number" step="0.1" value="${lr ? lr.tempC : mid}" required /><span>°C</span></div>`)}
        ${field("location", "Lieu / capteur", `<input id="f-location" name="location" list="locList" value="${esc(defaultLoc)}" maxlength="120" required /><datalist id="locList">${LOCATIONS.map((l) => `<option value="${esc(l)}"></option>`).join("")}</datalist>`)}
        <div class="field full">
          <div class="range-meter">
            <div class="range-track"><div class="range-ok" style="left:${pct(b.minTempC)}%;right:${100 - pct(b.maxTempC)}%"></div><div class="range-marker" id="rangeMarker"></div></div>
            <div class="range-labels"><span>${tf.format(lo)} °C</span><span>min ${tf.format(b.minTempC)} · max ${tf.format(b.maxTempC)}</span><span>${tf.format(hi)} °C</span></div>
          </div>
        </div>
      </div>
      <div id="tempVerdict" style="margin-top:14px"></div>`,
      onMount(form) {
        const input = form.elements.tempC;
        const submit = $("#modalSubmit");
        const update = () => {
          const t = Number(input.value);
          const valid = input.value !== "" && !isNaN(t);
          $("#rangeMarker").style.left = `${valid ? pct(t) : 50}%`;
          const inRange = valid && t >= b.minTempC && t <= b.maxTempC;
          $("#tempVerdict").innerHTML = !valid ? "" : inRange
            ? `<div class="callout green" style="margin:0">${icon("i-check-circle")}<div><strong>Relevé conforme</strong><p>La valeur est dans la plage autorisée.</p></div></div>`
            : `<div class="callout red" style="margin:0">${icon("i-alert")}<div><strong>Hors plage : quarantaine automatique</strong><p>Le contrat placera le lot en quarantaine de façon définitive. Il ne pourra plus être livré.</p></div></div>`;
          if (!submit.classList.contains("loading")) {
            submit.className = `btn ${valid && !inRange ? "danger" : "primary"}`;
            submit.textContent = valid && !inRange ? "Enregistrer et mettre en quarantaine" : "Enregistrer le relevé";
          }
        };
        if (!input.dataset.bound) { input.addEventListener("input", update); input.dataset.bound = "1"; }
        update();
      },
      async onSubmit(form) {
        const t = Number(val(form, "tempC"));
        const loc = val(form, "location");
        const errors = {};
        if (val(form, "tempC") === "" || isNaN(t) || t < -100 || t > 100) errors.tempC = "Valeur entre −100 et 100 °C.";
        if (loc.length < 2) errors.location = "Indiquez le lieu ou le capteur.";
        if (Object.keys(errors).length) throw Object.assign(new Error("validation"), { fields: errors });
        const res = await submitTx("RecordTemperature", "/api/batches/temperature", { batchID: b.batchID, tempC: t, location: loc });
        const inRange = t >= b.minTempC && t <= b.maxTempC;
        if (inRange) toastTx(res, "Relevé enregistré", `${fmtTemp(t)} à ${loc} pour ${b.batchID}.`);
        else toastTx(res, "Lot placé en quarantaine", `${fmtTemp(t)} hors plage : ${b.batchID} est bloqué.`, "error");
      },
    });
  }

  function modalDeliver(b) {
    const c = can("deliver", b);
    if (!c.ok) { toast({ type: "error", title: "Action non autorisée", message: c.reason }); return; }
    const lr = lastReading(b);
    const bad = (b.temperatureLogs || []).filter((r) => !r.inRange).length;
    const check = (ok, text) => `<li>${icon(ok ? "i-check-circle" : "i-alert", `sm ${ok ? "ok" : "ko"}`)}<span>${text}</span></li>`;
    openModal({
      ic: "i-package-check", tone: "green", title: "Confirmer la réception", subtitle: `${esc(b.batchID)} · ${esc(b.productName)}`,
      submitLabel: "Confirmer la réception", footNote: `Signé par ${esc(me().msp)}`,
      body: `${summary([["Expéditeur", esc(orgOf(b.currentOwnerMSP).name)], ["Quantité", `${fmtNum(b.quantity)} unités`], ["Dernier relevé", lr ? `${tempSpan(lr)} <span class="muted">· ${esc(relTime(lr.timestamp))}</span>` : "—"]])}
        <ul class="checks">
          ${check(true, "Lot au statut « En transit »")}
          ${check(true, `Destinataire désigné : ${esc(orgOf(b.recipientMSP || me().msp).name)}`)}
          ${check(bad === 0, bad === 0 ? `Aucune excursion sur ${(b.temperatureLogs || []).length} relevé(s)` : `${bad} relevé(s) hors plage`)}
        </ul>
        <div class="hint">${icon("i-info", "sm")}<span>La propriété du lot sera transférée à <strong>${esc(me().name)}</strong> (${esc(me().msp)}). Cette écriture est définitive.</span></div>`,
      async onSubmit() {
        const res = await submitTx("ConfirmDelivery", "/api/batches/deliver", { batchID: b.batchID });
        toastTx(res, "Réception confirmée", `${b.batchID} appartient désormais à ${me().name}.`);
      },
    });
  }

  // ------------------------------------------------------------------ toasts
  function toast({ type = "info", title, message = "", txId = null, raw = null, timeout = 5500 }) {
    const root = $("#toasts");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.setAttribute("role", type === "error" ? "alert" : "status");
    const ic = { success: "i-check", error: "i-alert", pending: "i-clock", info: "i-info" }[type] || "i-info";
    el.innerHTML = `
      <span class="ti">${icon(ic, "sm")}</span>
      <div class="tb"><strong>${esc(title)}</strong>${message ? `<p>${esc(message)}</p>` : ""}
        ${txId ? `<div class="tx"><span class="hash" data-action="copy" data-value="${esc(txId)}" title="Copier l'identifiant de transaction">tx ${esc(shortId(txId))}${icon("i-copy", "sm")}</span></div>` : ""}
        ${raw ? `<details><summary>Détail technique</summary><code>${esc(raw)}</code></details>` : ""}
      </div>
      <button class="x" aria-label="Fermer">${icon("i-x", "sm")}</button>`;
    const close = () => { if (!el.isConnected) return; el.classList.add("leaving"); setTimeout(() => el.remove(), 180); };
    $(".x", el).addEventListener("click", close);
    root.appendChild(el);
    while (root.children.length > 4) root.firstElementChild.remove();
    let timer = setTimeout(close, timeout);
    el.addEventListener("mouseenter", () => clearTimeout(timer));
    el.addEventListener("mouseleave", () => { timer = setTimeout(close, 2500); });
    return close;
  }
  const toastTx = (res, title, message, type = "success") => toast({ type, title, message, txId: res && res.txId, timeout: 7000 });
  function toastError(err, title = "Erreur") {
    const f = friendly(err);
    toast({ type: "error", title, message: f.message, raw: f.raw, timeout: 8000 });
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ type: "success", title: "Copié dans le presse-papiers", message: text.length > 40 ? shortId(text) : text, timeout: 2200 });
    } catch {
      toast({ type: "error", title: "Copie impossible", message: "Le navigateur a refusé l'accès au presse-papiers." });
    }
  }

  function exportCsv() {
    const list = filteredBatches();
    const cols = ["batchID", "productName", "status", "currentOwnerMSP", "recipientMSP", "quantity", "minTempC", "maxTempC", "expiryDate", "lastTempC", "readings", "excursions", "createdAt", "updatedAt"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [cols.join(";")].concat(list.map((b) => {
      const lr = lastReading(b);
      const row = { ...b, lastTempC: lr ? lr.tempC : "", readings: (b.temperatureLogs || []).length, excursions: (b.temperatureLogs || []).filter((r) => !r.inRange).length };
      return cols.map((c) => q(row[c])).join(";");
    }));
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pharmachain-lots-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    toast({ type: "success", title: "Export CSV généré", message: `${list.length} lot(s) exporté(s).`, timeout: 3000 });
  }

  // ------------------------------------------------------------------ org / theme
  function setOrg(key) {
    if (!ORGS[key] || key === state.org) { toggleOrgMenu(false); return; }
    state.org = key;
    store.set("pc.org", key);
    toggleOrgMenu(false);
    state.drawerSig = "";
    toast({ type: "info", title: `Identité : ${ORGS[key].name}`, message: `Transactions signées par ${ORGS[key].msp} via ${ORGS[key].peer}.`, timeout: 3000 });
    renderAll(true);
    refresh({ silent: true });
  }
  function toggleOrgMenu(force) {
    const menu = $("#orgMenu");
    const open = force === undefined ? menu.hidden : force;
    if (open) {
      menu.innerHTML = `<div class="menu-title">Identité Fabric (MSP)</div>` + Object.values(ORGS).map((o) => `
        <button class="menu-item" role="menuitemradio" aria-checked="${o.key === state.org}" data-action="set-org" data-org="${o.key}">
          <span class="avatar ${o.key}">${o.initials}</span>
          <span class="org-meta"><strong>${esc(o.name)} · ${esc(o.role)}</strong><span>${esc(o.msp)} · ${esc(o.peer)}</span></span>
          ${o.key === state.org ? `<span class="check">${icon("i-check", "sm")}</span>` : ""}
        </button>`).join("");
    }
    menu.hidden = !open;
    $("#orgBtn").setAttribute("aria-expanded", String(open));
  }
  function applyThemeIcon() {
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    $("#themeIcon").setAttribute("href", dark ? "#i-sun" : "#i-moon");
  }
  function toggleTheme() {
    const dark = document.documentElement.getAttribute("data-theme") !== "dark";
    if (dark) document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("pc.theme", dark ? "dark" : "light"); } catch { /* ignore */ }
    applyThemeIcon();
  }

  // ------------------------------------------------------------------ events
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!$("#orgMenu").hidden && !e.target.closest("#orgSwitch")) toggleOrgMenu(false);
    if (!el) return;
    const { action, id } = el.dataset;
    const b = id ? findBatch(id) : null;
    switch (action) {
      case "open-batch": openBatch(id); break;
      case "close-drawer": closeDrawer(); break;
      case "close-modal": closeModal(); break;
      case "drawer-tab": state.drawerTab = el.dataset.tab; renderDrawer(true); break;
      case "refresh": refresh(); checkHealth(); break;
      case "health": checkHealth().then(() => toast({ type: state.healthError ? "error" : "success", title: state.healthError ? "Serveur injoignable" : "Connexion OK", message: state.healthError ? friendly(state.healthError).message : `API en ${state.latency} ms · mode ${state.health.mode}`, timeout: 3000 })); break;
      case "new-batch": modalCreate(); break;
      case "ship": if (b) modalShip(b); break;
      case "temp": if (b) modalTemp(b); break;
      case "deliver": if (b) modalDeliver(b); break;
      case "copy": e.stopPropagation(); copy(el.dataset.value); break;
      case "reload-history": loadHistory(id, true); break;
      case "toggle-org-menu": toggleOrgMenu(); break;
      case "set-org": setOrg(el.dataset.org); break;
      case "toggle-theme": toggleTheme(); break;
      case "toggle-nav": $("#app").classList.toggle("nav-open"); break;
      case "filter-status":
        state.filter.status = el.dataset.status;
        if (state.view !== "batches") go("batches"); else renderView();
        break;
      case "sort": {
        const key = el.dataset.key;
        state.sort = { key, dir: state.sort.key === key && state.sort.dir === "desc" ? "asc" : "desc" };
        renderView();
        break;
      }
      case "reset-filters": state.filter = { q: "", status: "ALL" }; $("#globalSearch").value = ""; renderView(); break;
      case "clear-search": state.filter.q = ""; $("#globalSearch").value = ""; renderView(); break;
      case "export-csv": exportCsv(); break;
      case "clear-log": state.txLog = []; store.set("pc.txlog", []); renderView(); break;
      default: break;
    }
  });

  const search = $("#globalSearch");
  search.addEventListener("input", () => {
    state.filter.q = search.value;
    if (state.view !== "batches") go("batches"); else renderView();
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const q = search.value.trim().toLowerCase();
      const exact = state.batches.find((b) => b.batchID.toLowerCase() === q) || (filteredBatches().length === 1 ? filteredBatches()[0] : null);
      if (exact) openBatch(exact.batchID);
    } else if (e.key === "Escape") {
      search.value = ""; state.filter.q = ""; search.blur(); renderView();
    }
  });

  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (e.key === "Escape") {
      if ($("#modalRoot").innerHTML) { closeModal(); return; }
      if (!$("#orgMenu").hidden) { toggleOrgMenu(false); return; }
      if (state.batchId) { closeDrawer(); return; }
      $("#app").classList.remove("nav-open");
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || $("#modalRoot").innerHTML) return;
    if (e.key === "/") { e.preventDefault(); search.focus(); search.select(); }
    else if (e.key.toLowerCase() === "n" && can("create").ok) { e.preventDefault(); modalCreate(); }
  });

  window.addEventListener("hashchange", () => {
    const prevView = state.view;
    parseHash();
    $("#app").classList.remove("nav-open");
    renderChrome();
    if (prevView !== state.view) {
      renderView();
      if (document.activeElement !== search) $("#view").focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    else $$("table.data tbody tr").forEach((tr) => tr.classList.toggle("selected", tr.dataset.id === state.batchId));
    renderDrawer(true);
  });

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh({ silent: true }); });

  // ------------------------------------------------------------------ boot
  parseHash();
  applyThemeIcon();
  renderChrome();
  renderView();
  renderDrawer(true);
  checkHealth();
  refresh({ silent: true });
  setInterval(() => {
    if (document.visibilityState === "visible" && !$("#modalRoot").innerHTML) refresh({ silent: true });
  }, POLL_MS);
  setInterval(checkHealth, HEALTH_MS);
  setInterval(updateSyncLabel, 10000);
})();
