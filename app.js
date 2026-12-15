(() => {
  "use strict";

  const SESSION_KEY = "procurebill_session_v1";
  const SERVER_CFG_KEY = "procurebill_server_cfg_v1";
  const DRIVE_FOLDER_ID = "1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp";
  const DRIVE_FOLDER_URL = "https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp";
  const DEFAULT_CLOUD_API_URL = "";

  const state = {
    data: null,
    user: null,
    view: "dashboard",
    offlineMode: false,
    installPrompt: null,
    reportRemarks: "",
    reportSigDataUrl: "",
    reportSigName: "",
    reportSigTitle: "",
    filters: {
      q: "",
      clientId: "",
      vendorId: "",
      status: "",
      state: "",
      from: "",
      to: "",
      plMode: "all"
    }
  };

  const VIEW_META = {
    dashboard: ["Profitability & KPI Dashboard", "Purchase, Sales, Profit, Margin, Deliveries & Invoice Status synced to Excel tables"],
    procurement: ["Material Procurement & P/L", "Enter vendor purchase rates & client selling rates with automatic profit/loss calculation"],
    deliveries: ["Delivery Tracking Pipeline", "Track & update all 7 delivery statuses from Pending PO to Delivered"],
    challans: ["Delivery Challan Generation", "Generate rate-free Delivery Challans with State, Bill-To & Ship-To details"],
    invoices: ["Client Invoice Generation", "Invoices are strictly restricted to items with Delivery Status = Delivered"],
    clients: ["Client Management & 360° History", "Manage clients, GSTIN, Bill-To/Ship-To addresses & inspect full client history"],
    vendors: ["Vendor Management & 360° History", "Manage suppliers, categories, terms & inspect vendor procurement performance"],
    reports: ["Reporting & Export Center", "Filterable profitability, client, vendor & GST reports with PDF & Excel export"],
    settings: ["Company & Tax Settings", "Configure billing entity, GSTIN, Home State (CGST+SGST vs IGST) & defaults"]
  };

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function money(n) {
    const num = Number(n || 0);
    const sign = num < 0 ? "-" : "";
    return sign + "₹" + Math.abs(num).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function qtyFmt(n) {
    return Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  }

  function statusClass(st) {
    return "st-" + String(st || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  }

  function invStatusClass(st) {
    return "inv-" + String(st || "unpaid").toLowerCase();
  }

  function toast(msg, type = "info") {
    const el = document.createElement("div");
    el.className = "toast " + (type === "error" ? "toast-error" : type === "success" ? "toast-success" : "");
    el.textContent = msg;
    $("toastContainer").appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function getServerConfig() {
    try {
      const raw = localStorage.getItem(SERVER_CFG_KEY);
      if (raw) return { mode: "auto", cloudApiUrl: DEFAULT_CLOUD_API_URL, remoteServerUrl: "", ...JSON.parse(raw) };
    } catch (e) {}
    return { mode: "auto", cloudApiUrl: DEFAULT_CLOUD_API_URL, remoteServerUrl: "" };
  }

  function saveServerConfig(cfg) {
    localStorage.setItem(SERVER_CFG_KEY, JSON.stringify({
      mode: cfg.mode || "auto",
      cloudApiUrl: String(cfg.cloudApiUrl || "").trim(),
      remoteServerUrl: String(cfg.remoteServerUrl || "").trim().replace(/\/+$/, "")
    }));
  }

  function activeBackendKind() {
    const cfg = getServerConfig();
    if (cfg.mode === "offline" || window.location.search.includes("offline=1")) return "offline";
    if (cfg.mode === "cloud" && cfg.cloudApiUrl) return "cloud";
    if (cfg.mode === "server" && cfg.remoteServerUrl) return "server";
    if (cfg.cloudApiUrl && isStandaloneProtocol()) return "cloud";
    if (cfg.remoteServerUrl && isStandaloneProtocol()) return "server";
    if (isStandaloneProtocol()) return "offline";
    if (cfg.cloudApiUrl && cfg.mode === "cloud") return "cloud";
    if (cfg.remoteServerUrl && cfg.mode === "server") return "server";
    return state.offlineMode ? "offline" : "local-http";
  }

  function isStandaloneProtocol() {
    const p = window.location.protocol;
    return p === "file:" || p === "capacitor:" || p === "app:" || window.location.search.includes("offline=1");
  }

  function buildAuthHeaders(extra = {}) {
    const headers = { ...extra };
    if (state.user && state.user.Token) {
      headers.Authorization = "Bearer " + state.user.Token;
    }
    return headers;
  }

  async function callCloudGas(cloudUrl, url, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const u = new URL(url, "https://procurebill.local");
    const route = u.pathname;
    const token = (state.user && state.user.Token) ? state.user.Token : "";

    let res;
    if (method === "GET") {
      const qs = new URLSearchParams(u.searchParams);
      qs.set("route", route);
      if (token) qs.set("token", token);
      const sep = cloudUrl.includes("?") ? "&" : "?";
      res = await fetch(cloudUrl + sep + qs.toString(), { method: "GET", redirect: "follow" });
    } else {
      const parsedBody = opts.body ? (typeof opts.body === "string" ? JSON.parse(opts.body) : opts.body) : {};
      const envelope = { __method: method, __route: route, __token: token, __body: parsedBody };
      if (u.searchParams.has("id")) parsedBody.id = u.searchParams.get("id");
      res = await fetch(cloudUrl, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(envelope)
      });
    }
    const payload = await res.json().catch(() => ({}));
    if (payload && payload.Error) {
      if ((payload.StatusCode === 401 || String(payload.Error).includes("Authentication required")) && route !== "/api/auth/login") {
        doLogout(true);
      }
      throw new Error(payload.Error);
    }
    return payload;
  }

  async function api(url, opts = {}) {
    const cfg = getServerConfig();
    const kind = activeBackendKind();
    const reqOpts = {
      ...opts,
      headers: buildAuthHeaders({ "Content-Type": "application/json", ...(opts.headers || {}) })
    };

    if (kind === "cloud" && cfg.cloudApiUrl) {
      state.offlineMode = false;
      return await callCloudGas(cfg.cloudApiUrl, url, opts);
    }

    if (kind === "offline") {
      state.offlineMode = true;
      try {
        return window.ProcureLocalEngine.handleRequest(url, reqOpts);
      } catch (e) {
        if (String(e.message || "").includes("Authentication required") && state.user) {
          doLogout(true);
        }
        throw e;
      }
    }

    const baseUrl = (kind === "server" && cfg.remoteServerUrl) ? cfg.remoteServerUrl : "";
    try {
      const res = await fetch(baseUrl + url, reqOpts);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 && url !== "/api/auth/login") {
          doLogout(true);
        }
        throw new Error(payload.Error || "Request failed (" + res.status + ")");
      }
      return payload;
    } catch (err) {
      if (err instanceof TypeError && window.ProcureLocalEngine) {
        state.offlineMode = true;
        toast("Server offline — switched to Offline Phone Storage.", "info");
        return window.ProcureLocalEngine.handleRequest(url, reqOpts);
      }
      throw err;
    }
  }

  async function downloadAuthenticatedFile(url, filename, fetchOpts = {}) {
    const cfg = getServerConfig();
    const baseUrl = (activeBackendKind() === "server" && cfg.remoteServerUrl) ? cfg.remoteServerUrl : "";
    try {
      const res = await fetch(baseUrl + url, {
        cache: "no-store",
        ...fetchOpts,
        headers: buildAuthHeaders(fetchOpts.headers || {})
      });
      if (!res.ok) {
        if (res.status === 401) doLogout(true);
        const err = await res.json().catch(() => ({}));
        throw new Error(err.Error || "Download failed (" + res.status + ")");
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function downloadPdf(kind, id, qs = "", reportPayload = null) {
    const bKind = activeBackendKind();
    if (bKind === "offline" || bKind === "cloud") {
      const snap = (bKind === "cloud" && state.data) ? state.data : null;
      Promise.resolve(window.ProcureLocalEngine.exportOfflinePdf(kind, id, reportPayload || state.filters, snap))
        .catch((e) => toast(e.message || "PDF generation failed.", "error"));
      return;
    }
    if (kind === "challan") {
      downloadAuthenticatedFile("/api/pdf/challan?id=" + encodeURIComponent(id), `Challan_${id}.pdf`);
    } else if (kind === "invoice") {
      downloadAuthenticatedFile("/api/pdf/invoice?id=" + encodeURIComponent(id), `Invoice_${id}.pdf`);
    } else if (reportPayload) {
      downloadAuthenticatedFile("/api/pdf/report", "Profitability_Report.pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reportPayload)
      });
    } else {
      downloadAuthenticatedFile("/api/pdf/report?" + qs, "Profitability_Report.pdf");
    }
  }

  function resizeImageFileToDataUrl(file, maxW = 320, maxH = 140, maxChars = 24000) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image file."));
        img.onload = () => {
          let wMax = maxW, hMax = maxH;
          for (let attempt = 0; attempt < 4; attempt++) {
            const scale = Math.min(1, wMax / (img.width || wMax), hMax / (img.height || hMax));
            const w = Math.max(1, Math.round((img.width || wMax) * scale));
            const h = Math.max(1, Math.round((img.height || hMax) * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            let out = canvas.toDataURL("image/png");
            if (out.length <= maxChars) { resolve(out); return; }
            for (const q of [0.85, 0.72, 0.58]) {
              out = canvas.toDataURL("image/jpeg", q);
              if (out.length <= maxChars) { resolve(out); return; }
            }
            wMax = Math.max(80, Math.round(wMax * 0.72));
            hMax = Math.max(40, Math.round(hMax * 0.72));
          }
          reject(new Error("Image is too large even after compression. Please choose a smaller logo."));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function applyBranding(overrideSettings = null) {
    const s = overrideSettings || (state.data ? state.data.Settings : null);
    if (!s) return;
    const mono = esc((s.LogoMonogram || "PB").slice(0, 3).toUpperCase());
    const bg = s.LogoColor || "#2563eb";
    const title = s.CompanyName ? s.CompanyName.split(" ")[0] + " ERP" : "ProcureBill";
    const sub = s.LogoTagline || "Procurement & Billing";

    const renderLogoInto = (el) => {
      if (!el) return;
      if (s.CompanyLogoDataUrl) {
        el.innerHTML = `<img src="${esc(s.CompanyLogoDataUrl)}" alt="Logo" />`;
        el.style.background = "#ffffff";
      } else {
        el.textContent = mono;
        el.style.background = `linear-gradient(135deg, ${bg}, #0f172a)`;
      }
    };

    renderLogoInto($("sidebarBrandLogo"));
    renderLogoInto($("mobileBrandLogo"));
    renderLogoInto($("loginBrandLogo"));
    if ($("sidebarBrandTitle")) $("sidebarBrandTitle").textContent = title;
    if ($("sidebarBrandSub")) $("sidebarBrandSub").textContent = sub;
    if ($("loginBrandTitle")) $("loginBrandTitle").textContent = s.CompanyName || "ProcureBill";
    if ($("loginBrandSub")) $("loginBrandSub").textContent = sub;
    if (s.CompanyLogoDataUrl) {
      if ($("appFavicon")) $("appFavicon").href = s.CompanyLogoDataUrl;
      if ($("appAppleIcon")) $("appAppleIcon").href = s.CompanyLogoDataUrl;
    }
  }

  function canAccess(view) {
    if (!state.user || !Array.isArray(state.user.AllowedModules)) return false;
    return state.user.AllowedModules.includes(view);
  }

  function applyRoleAccess() {
    const u = state.user;
    if (!u) {
      $("loginGate").classList.remove("hidden");
      $("appShell").classList.add("hidden");
      $("mobileBottomNav").classList.add("hidden");
      return;
    }
    $("loginGate").classList.add("hidden");
    $("appShell").classList.remove("hidden");
    $("mobileBottomNav").classList.remove("hidden");

    $("activeUserName").textContent = u.FullName || u.Username;
    $("activeUserRole").textContent = u.Role;
    $("userAvatar").textContent = String(u.FullName || u.Username || "U").slice(0, 1).toUpperCase();
    if ($("mobileRolePill")) $("mobileRolePill").textContent = u.Role;

    document.querySelectorAll(".nav-item[data-view]").forEach((b) => {
      b.style.display = canAccess(b.dataset.view) ? "flex" : "none";
    });
    document.querySelectorAll(".m-nav-btn[data-view]").forEach((b) => {
      b.style.display = canAccess(b.dataset.view) ? "flex" : "none";
    });
    document.querySelectorAll(".sheet-tile[data-view]").forEach((b) => {
      b.style.display = canAccess(b.dataset.view) ? "flex" : "none";
    });
    if ($("btnQuickNewPO")) {
      $("btnQuickNewPO").style.display = canAccess("procurement") ? "inline-flex" : "none";
    }
    const canLogo = canAccess("procurement") || canAccess("invoices") || canAccess("settings");
    if ($("btnQuickLogo")) $("btnQuickLogo").style.display = canLogo ? "inline-flex" : "none";
    if ($("mobileBtnLogo")) $("mobileBtnLogo").style.display = canLogo ? "flex" : "none";
    if (!canAccess(state.view) && u.AllowedModules.length > 0) {
      state.view = u.AllowedModules[0];
    }
  }

  function downloadExcelWorkbook() {
    const bKind = activeBackendKind();
    if (bKind === "offline" || bKind === "cloud") {
      const snap = (bKind === "cloud" && state.data) ? state.data : null;
      window.ProcureLocalEngine.downloadOfflineXlsx(snap);
      toast(`Exported Excel (.xlsx) from ${bKind === "cloud" ? "Google Drive Cloud" : "Phone Storage"}.`, "success");
      return;
    }
    downloadAuthenticatedFile("/api/excel/download", "Procurement_Billing_DB.xlsx");
  }

  async function loadPublicBranding() {
    try {
      const b = await api("/api/public-branding");
      applyBranding(b);
      if (b && b.CloudApiUrl) {
        const cfg = getServerConfig();
        if (!cfg.cloudApiUrl) { cfg.cloudApiUrl = b.CloudApiUrl; saveServerConfig(cfg); }
      }
      if ($("loginModeHint")) {
        const bk = activeBackendKind();
        $("loginModeHint").textContent = bk === "cloud" ? "Google Drive Cloud API" : bk === "server" ? "Remote LAN Server" : bk === "offline" ? "Offline Phone Storage" : "Local Excel Server";
      }
    } catch (e) {}
  }

  async function loadState(reloadFromExcel = false) {
    if (!state.user || !state.user.Token) {
      await loadPublicBranding();
      applyRoleAccess();
      return;
    }
    try {
      const data = reloadFromExcel
        ? await api("/api/reload", { method: "POST", body: "{}" })
        : await api("/api/state");
      state.data = data;
      applyBranding();
      populateFilterSelects();
      updateSidebarBadges();
      applyRoleAccess();
      if (state.user) render();
      if (reloadFromExcel) toast("Reloaded live data.", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function updateSidebarBadges() {
    if (!state.data) return;
    $("readyInvoiceBadge").textContent = state.data.KPIs.ReadyToInvoiceCount;
    if ($("mobileReadyBadge")) $("mobileReadyBadge").textContent = state.data.KPIs.ReadyToInvoiceCount;
    $("excelPathHint").textContent = state.data.ExcelPath || "Procurement_Billing_DB.xlsx";
    $("excelPathHint").title = state.data.ExcelPath || "";
    const bk = activeBackendKind();
    if ($("modeLabel")) {
      $("modeLabel").textContent = bk === "cloud" ? "Google Drive Cloud API" : bk === "server" ? "Remote Server Connected" : bk === "offline" ? "Offline Phone Storage" : "Excel Tables Connected";
      $("modeDot").style.background = bk === "offline" ? "#f59e0b" : bk === "cloud" ? "#3b82f6" : "#22c55e";
    }
    if ($("mobileModePill")) {
      $("mobileModePill").textContent = bk === "cloud" ? "Drive Cloud" : bk === "server" ? "LAN Server" : bk === "offline" ? "Offline Phone" : "Excel Live";
      $("mobileModePill").classList.toggle("offline", bk === "offline");
    }
  }

  function populateFilterSelects() {
    const d = state.data;
    if (!d) return;

    const fillSel = (el, items, getVal, getLbl, defaultLbl) => {
      const prev = el.value;
      el.innerHTML = `<option value="">${esc(defaultLbl)}</option>` +
        items.map((x) => `<option value="${esc(getVal(x))}">${esc(getLbl(x))}</option>`).join("");
      el.value = prev;
    };

    fillSel($("fltClient"), d.Clients, (c) => c.ClientId, (c) => c.Name, "All Clients");
    fillSel($("fltVendor"), d.Vendors, (v) => v.VendorId, (v) => v.Name, "All Vendors");
    fillSel($("fltStatus"), d.DeliveryStatuses, (s) => s, (s) => s, "All 7 Statuses");
    fillSel($("fltState"), d.IndianStates, (s) => s, (s) => s, "All States");
  }

  function getFilteredProcurement() {
    if (!state.data) return [];
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    return state.data.Procurement.filter((p) => {
      if (f.clientId && p.ClientId !== f.clientId) return false;
      if (f.vendorId && p.VendorId !== f.vendorId) return false;
      if (f.status && p.DeliveryStatus !== f.status) return false;
      if (f.state && p.State !== f.state) return false;
      if (f.from && p.OrderDate < f.from) return false;
      if (f.to && p.OrderDate > f.to) return false;
      if (f.plMode === "profit" && p.ProfitLoss < 0) return false;
      if (f.plMode === "loss" && p.ProfitLoss >= 0) return false;
      if (q) {
        const hay = [p.OrderId, p.PONumber, p.ClientName, p.VendorName, p.MaterialName, p.ItemCode, p.Category, p.State, p.DeliveryStatus, p.Notes]
          .join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredChallans() {
    if (!state.data) return [];
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    return state.data.Challans.filter((c) => {
      if (f.clientId && c.ClientId !== f.clientId) return false;
      if (f.state && c.State !== f.state) return false;
      if (f.from && c.ChallanDate < f.from) return false;
      if (f.to && c.ChallanDate > f.to) return false;
      if (q) {
        const hay = [c.ChallanId, c.ChallanNo, c.ClientName, c.State, c.ShipToName, c.VehicleNo, c.Transporter,
          ...(c.Items || []).map((i) => i.MaterialName + " " + i.PONumber)].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredInvoices() {
    if (!state.data) return [];
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    return state.data.Invoices.filter((inv) => {
      if (f.clientId && inv.ClientId !== f.clientId) return false;
      if (f.state && inv.State !== f.state) return false;
      if (f.from && inv.InvoiceDate < f.from) return false;
      if (f.to && inv.InvoiceDate > f.to) return false;
      if (q) {
        const hay = [inv.InvoiceId, inv.InvoiceNo, inv.ClientName, inv.State, inv.InvoiceStatus,
          ...(inv.Items || []).map((i) => i.MaterialName + " " + i.PONumber)].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function computeSummary(orders) {
    const active = orders.filter((o) => o.DeliveryStatus !== "Cancelled");
    const purchase = active.reduce((s, o) => s + Number(o.PurchaseTotal || 0), 0);
    const sales = active.reduce((s, o) => s + Number(o.SalesTotal || 0), 0);
    const profit = sales - purchase;
    const margin = sales > 0 ? (profit / sales) * 100 : 0;
    return { activeCount: active.length, purchase, sales, profit, margin };
  }

  function setView(view) {
    if (state.user && !canAccess(view)) {
      toast(`Your role (${state.user.Role}) does not have access to ${view}.`, "error");
      return;
    }
    state.view = view;
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    document.querySelectorAll(".m-nav-btn[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    const meta = VIEW_META[view] || ["", ""];
    $("pageTitle").textContent = meta[0];
    $("pageSubtitle").textContent = meta[1];
    const hideFilters = view === "settings";
    $("globalFilterBar").classList.toggle("hidden", hideFilters);
    window.scrollTo({ top: 0, behavior: "instant" });
    render();
  }

  function render() {
    if (!state.data) return;
    const container = $("viewContainer");
    switch (state.view) {
      case "dashboard": renderDashboard(container); break;
      case "procurement": renderProcurement(container); break;
      case "deliveries": renderDeliveries(container); break;
      case "challans": renderChallans(container); break;
      case "invoices": renderInvoices(container); break;
      case "clients": renderClients(container); break;
      case "vendors": renderVendors(container); break;
      case "reports": renderReports(container); break;
      case "settings": renderSettings(container); break;
    }
  }

  // ---------------- DASHBOARD ----------------
  function renderDashboard(el) {
    const d = state.data;
    const filtered = getFilteredProcurement();
    const sum = computeSummary(filtered);
    const k = d.KPIs;
    const invoicedSet = new Set(d.InvoicedOrderIds || []);
    const readyDelivered = filtered.filter((p) => p.DeliveryStatus === "Delivered" && !invoicedSet.has(p.OrderId));
    const readyVal = readyDelivered.reduce((s, p) => s + p.SalesTotal, 0);
    const todayItems = filtered.filter((p) => p.DeliveryStatus === "Will Deliver Today");
    const lossItems = filtered.filter((p) => p.ProfitLoss < 0 && p.DeliveryStatus !== "Cancelled");
    const deliveredCount = filtered.filter((p) => p.DeliveryStatus === "Delivered").length;

    const invs = getFilteredInvoices();
    const totInv = invs.reduce((s, i) => s + i.GrandTotal, 0);
    const totPaid = invs.reduce((s, i) => s + i.PaidAmount, 0);
    const totDue = invs.reduce((s, i) => s + i.BalanceDue, 0);

    el.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card kpi-purchase">
          <div class="kpi-label"><span>Purchase Cost</span><span>📦</span></div>
          <div class="kpi-value">${money(sum.purchase)}</div>
          <div class="kpi-sub">${sum.activeCount} active orders (excl. Cancelled)</div>
        </div>
        <div class="kpi-card kpi-sales">
          <div class="kpi-label"><span>Sales Value</span><span>💼</span></div>
          <div class="kpi-value">${money(sum.sales)}</div>
          <div class="kpi-sub">Ready to invoice: ${money(readyVal)} (${readyDelivered.length} items)</div>
        </div>
        <div class="kpi-card ${sum.profit >= 0 ? "kpi-profit" : "kpi-loss"}">
          <div class="kpi-label"><span>Overall Profit / Loss</span><span>${sum.profit >= 0 ? "📈" : "📉"}</span></div>
          <div class="kpi-value ${sum.profit >= 0 ? "text-profit" : "text-loss"}">${money(sum.profit)}</div>
          <div class="kpi-sub">${lossItems.length} loss-making order(s) detected</div>
        </div>
        <div class="kpi-card kpi-margin">
          <div class="kpi-label"><span>Gross Margin %</span><span>🎯</span></div>
          <div class="kpi-value">${sum.margin.toFixed(2)}%</div>
          <div class="kpi-sub">Net Profit / Active Sales</div>
        </div>
        <div class="kpi-card kpi-delivery">
          <div class="kpi-label"><span>Deliveries</span><span>🚚</span></div>
          <div class="kpi-value">${deliveredCount} / ${filtered.length}</div>
          <div class="kpi-sub">Will Deliver Today: <strong>${todayItems.length}</strong> | Challans: <strong>${k.TotalChallans}</strong></div>
        </div>
        <div class="kpi-card kpi-invoice">
          <div class="kpi-label"><span>Invoice Status</span><span>🧾</span></div>
          <div class="kpi-value">${money(totInv)}</div>
          <div class="kpi-sub">Paid: ${money(totPaid)} | Due: <strong>${money(totDue)}</strong></div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Purchase vs Sales vs Profit by Client</h3>
              <div class="panel-sub">Based on current search &amp; filter scope</div>
            </div>
          </div>
          <div class="panel-body">${renderClientBarChartSvg(filtered)}</div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Delivery Status Pipeline (All 7 Statuses)</h3>
              <div class="panel-sub">Click any status row to jump to Delivery Tracking</div>
            </div>
          </div>
          <div class="panel-body">${renderDeliveryBreakdownHtml(filtered)}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Invoice Status &amp; Receivables Breakdown</h3>
            <button class="btn btn-sm btn-secondary" data-jump="invoices">Open Invoices</button>
          </div>
          <div class="panel-body">${renderInvoiceBreakdownHtml(invs)}</div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Action Alerts: Today's Deliveries, Ready-to-Bill &amp; Loss Items</h3>
          </div>
          <div class="panel-body">
            ${todayItems.length === 0 && lossItems.length === 0 && readyDelivered.length === 0
              ? `<div class="text-muted">All clear! No pending alerts for current filters.</div>`
              : `
                ${readyDelivered.length > 0 ? `
                  <div class="banner banner-success">
                    <span><strong>${readyDelivered.length} Delivered item(s)</strong> (${money(readyVal)}) ready for Client Invoicing.</span>
                    <button class="btn btn-xs btn-success" data-jump="invoices">Create Invoice</button>
                  </div>` : ""}
                ${todayItems.length > 0 ? `
                  <div class="banner banner-info">
                    <span><strong>${todayItems.length} order(s)</strong> marked <em>Will Deliver Today</em>: ${todayItems.map((x) => esc(x.OrderId) + " (" + esc(x.MaterialName) + ")").join(", ")}</span>
                    <button class="btn btn-xs btn-primary" data-jump="deliveries">Track</button>
                  </div>` : ""}
                ${lossItems.length > 0 ? `
                  <div class="banner banner-warn">
                    <span><strong>${lossItems.length} loss-making order(s)</strong> where Vendor Rate exceeds Client Rate: ${lossItems.map((x) => esc(x.OrderId) + " (" + money(x.ProfitLoss) + ")").join(", ")}</span>
                    <button class="btn btn-xs btn-secondary" data-jump="procurement">Review</button>
                  </div>` : ""}
              `}
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll("[data-jump]").forEach((b) => {
      b.onclick = () => setView(b.dataset.jump);
    });
    el.querySelectorAll("[data-status-jump]").forEach((row) => {
      row.onclick = () => {
        state.filters.status = row.dataset.statusJump;
        $("fltStatus").value = state.filters.status;
        setView("deliveries");
      };
    });
  }

  function renderClientBarChartSvg(orders) {
    const byClient = new Map();
    orders.filter((o) => o.DeliveryStatus !== "Cancelled").forEach((o) => {
      const cur = byClient.get(o.ClientName) || { name: o.ClientName, purchase: 0, sales: 0, profit: 0 };
      cur.purchase += o.PurchaseTotal;
      cur.sales += o.SalesTotal;
      cur.profit += o.ProfitLoss;
      byClient.set(o.ClientName, cur);
    });
    const rows = Array.from(byClient.values()).sort((a, b) => b.sales - a.sales).slice(0, 6);
    if (rows.length === 0) return `<div class="text-muted">No active procurement data for current filters.</div>`;

    const maxVal = Math.max(1, ...rows.map((r) => Math.max(r.sales, r.purchase)));
    return `
      <div style="display:flex;gap:14px;font-size:11.5px;margin-bottom:10px;font-weight:600;">
        <span><span style="display:inline-block;width:10px;height:10px;background:#f59e0b;border-radius:2px;margin-right:4px;"></span>Purchase</span>
        <span><span style="display:inline-block;width:10px;height:10px;background:#2563eb;border-radius:2px;margin-right:4px;"></span>Sales</span>
        <span><span style="display:inline-block;width:10px;height:10px;background:#16a34a;border-radius:2px;margin-right:4px;"></span>Profit</span>
      </div>
      ${rows.map((r) => {
        const pW = Math.max(2, (r.purchase / maxVal) * 100);
        const sW = Math.max(2, (r.sales / maxVal) * 100);
        const prW = Math.max(2, (Math.abs(r.profit) / maxVal) * 100);
        return `
          <div style="margin-bottom:11px;">
            <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:600;margin-bottom:4px;">
              <span>${esc(r.name)}</span>
              <span class="${r.profit >= 0 ? "text-profit" : "text-loss"}">P/L: ${money(r.profit)}</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:3px;">
              <div style="height:7px;width:${pW.toFixed(1)}%;background:#f59e0b;border-radius:4px;" title="Purchase: ${money(r.purchase)}"></div>
              <div style="height:7px;width:${sW.toFixed(1)}%;background:#2563eb;border-radius:4px;" title="Sales: ${money(r.sales)}"></div>
              <div style="height:7px;width:${prW.toFixed(1)}%;background:${r.profit >= 0 ? "#16a34a" : "#dc2626"};border-radius:4px;" title="Profit: ${money(r.profit)}"></div>
            </div>
          </div>`;
      }).join("")}
    `;
  }

  function renderDeliveryBreakdownHtml(orders) {
    const total = Math.max(1, orders.length);
    return state.data.DeliveryStatuses.map((st) => {
      const list = orders.filter((o) => o.DeliveryStatus === st);
      const val = list.reduce((s, o) => s + o.SalesTotal, 0);
      const pct = (list.length / total) * 100;
      return `
        <div data-status-jump="${esc(st)}" style="cursor:pointer;padding:6px 4px;border-bottom:1px solid var(--border);display:grid;grid-template-columns:155px 1fr 55px 105px;align-items:center;gap:10px;">
          <div><span class="badge ${statusClass(st)}">${esc(st)}</span></div>
          <div style="background:#e2e8f0;height:8px;border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:${pct.toFixed(1)}%;background:#2563eb;"></div>
          </div>
          <div class="num" style="font-weight:700;">${list.length}</div>
          <div class="num text-muted" style="font-size:11.5px;">${money(val)}</div>
        </div>
      `;
    }).join("");
  }

  function renderInvoiceBreakdownHtml(invs) {
    return `
      <table>
        <thead><tr><th>Invoice Status</th><th class="num">Count</th><th class="num">Grand Total</th><th class="num">Balance Due</th></tr></thead>
        <tbody>
          ${state.data.InvoiceStatuses.map((st) => {
            const list = invs.filter((i) => i.InvoiceStatus === st);
            return `<tr>
              <td><span class="badge ${invStatusClass(st)}">${esc(st)}</span></td>
              <td class="num">${list.length}</td>
              <td class="num">${money(list.reduce((s, i) => s + i.GrandTotal, 0))}</td>
              <td class="num">${money(list.reduce((s, i) => s + i.BalanceDue, 0))}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    `;
  }

  // ---------------- PROCUREMENT ----------------
  function renderProcurement(el) {
    const rows = getFilteredProcurement();
    const sum = computeSummary(rows);
    const invoicedSet = new Set(state.data.InvoicedOrderIds || []);

    el.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Material Procurement &amp; Item-Wise Profit/Loss (${rows.length})</h3>
            <div class="panel-sub">PurchaseTotal = Qty × Vendor Rate | SalesTotal = Qty × Client Rate | Profit/Loss calculated automatically</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <select id="plModeSelect" style="padding:5px 8px;border:1px solid var(--border-strong);border-radius:6px;font-size:12px;">
              <option value="all" ${state.filters.plMode === "all" ? "selected" : ""}>All P/L</option>
              <option value="profit" ${state.filters.plMode === "profit" ? "selected" : ""}>Profitable Only</option>
              <option value="loss" ${state.filters.plMode === "loss" ? "selected" : ""}>Loss-Making Only</option>
            </select>
            <button class="btn btn-primary btn-sm" id="btnAddProcurement">+ Add Material Order</button>
          </div>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order / PO</th>
                <th>Date</th>
                <th>Client</th>
                <th>Vendor</th>
                <th>Material</th>
                <th class="num">Qty (Del/Ord)</th>
                <th class="num">Vendor Rate</th>
                <th class="num">Client Rate</th>
                <th class="num">Purchase</th>
                <th class="num">Sales</th>
                <th class="num">Profit / Loss</th>
                <th class="num">Margin</th>
                <th>Delivery Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `<tr><td colspan="14" class="text-muted" style="text-align:center;padding:24px;">No procurement orders match current filters.</td></tr>` :
                rows.map((p) => {
                  const isLoss = p.ProfitLoss < 0;
                  const billed = invoicedSet.has(p.OrderId);
                  return `
                    <tr class="${isLoss ? "row-loss" : ""}">
                      <td><strong>${esc(p.OrderId)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(p.PONumber)}</span></td>
                      <td>${esc(p.OrderDate)}</td>
                      <td>
                        <a href="#" class="link-client" data-id="${esc(p.ClientId)}" style="color:var(--primary);font-weight:600;text-decoration:none;">${esc(p.ClientName)}</a>
                        <br><span class="text-muted" style="font-size:11px;">${esc(p.State)}</span>
                      </td>
                      <td><a href="#" class="link-vendor" data-id="${esc(p.VendorId)}" style="color:var(--text);font-weight:600;text-decoration:none;">${esc(p.VendorName)}</a></td>
                      <td><strong>${esc(p.MaterialName)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(p.ItemCode)} • HSN ${esc(p.HSNCode)} • ${esc(p.Unit)} • GST ${Number(p.GSTRate ?? 18)}%</span></td>
                      <td class="num">${qtyFmt(p.DeliveredQty)} / <strong>${qtyFmt(p.OrderedQty)}</strong></td>
                      <td class="num">${money(p.VendorRate)}</td>
                      <td class="num">${money(p.ClientRate)}</td>
                      <td class="num">${money(p.PurchaseTotal)}</td>
                      <td class="num">${money(p.SalesTotal)}</td>
                      <td class="num ${p.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">${money(p.ProfitLoss)}</td>
                      <td class="num ${p.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">${Number(p.MarginPct).toFixed(1)}%</td>
                      <td>
                        <span class="badge ${statusClass(p.DeliveryStatus)}">${esc(p.DeliveryStatus)}</span>
                        ${billed ? `<div style="font-size:10px;color:#15803d;font-weight:700;margin-top:2px;">✓ Invoiced</div>` : ""}
                      </td>
                      <td>
                        <div style="display:flex;gap:4px;">
                          <button class="btn btn-xs btn-secondary btn-edit-po" data-id="${esc(p.OrderId)}">Edit</button>
                          <button class="btn btn-xs btn-ghost btn-del-po" data-id="${esc(p.OrderId)}" style="color:var(--danger);">✕</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${rows.length === 0 ? `<div class="text-muted" style="text-align:center;padding:20px;">No procurement orders match current filters.</div>` :
            rows.map((p) => {
              const isLoss = p.ProfitLoss < 0;
              const billed = invoicedSet.has(p.OrderId);
              return `
                <div class="m-card ${isLoss ? "row-loss" : ""}">
                  <div class="m-card-top">
                    <div>
                      <div class="m-card-title">${esc(p.MaterialName)}</div>
                      <div class="m-card-sub">${esc(p.OrderId)} • ${esc(p.PONumber)} • ${esc(p.OrderDate)}</div>
                    </div>
                    <span class="badge ${statusClass(p.DeliveryStatus)}">${esc(p.DeliveryStatus)}</span>
                  </div>
                  <div style="font-size:12px;">
                    <strong>Client:</strong> <a href="#" class="link-client" data-id="${esc(p.ClientId)}" style="color:var(--primary);text-decoration:none;">${esc(p.ClientName)}</a> (${esc(p.State)})<br>
                    <strong>Vendor:</strong> <a href="#" class="link-vendor" data-id="${esc(p.VendorId)}" style="color:var(--text);text-decoration:none;">${esc(p.VendorName)}</a>
                  </div>
                  <div class="m-card-meta">
                    <div><span class="text-muted">Qty:</span> <strong>${qtyFmt(p.DeliveredQty)}/${qtyFmt(p.OrderedQty)} ${esc(p.Unit)}</strong></div>
                    <div><span class="text-muted">Rates / GST:</span> ${money(p.VendorRate)} / ${money(p.ClientRate)} (${Number(p.GSTRate ?? 18)}%)</div>
                    <div><span class="text-muted">Purchase:</span> <strong>${money(p.PurchaseTotal)}</strong></div>
                    <div><span class="text-muted">Sales:</span> <strong>${money(p.SalesTotal)}</strong></div>
                    <div class="${p.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">P/L: ${money(p.ProfitLoss)}</div>
                    <div class="${p.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">Margin: ${Number(p.MarginPct).toFixed(1)}%</div>
                  </div>
                  <div class="m-card-actions">
                    <button class="btn btn-sm btn-secondary btn-edit-po" data-id="${esc(p.OrderId)}">Edit Order</button>
                    <button class="btn btn-sm btn-ghost btn-del-po" data-id="${esc(p.OrderId)}" style="color:var(--danger);">Delete</button>
                    ${billed ? `<span style="margin-left:auto;font-size:11px;color:#15803d;font-weight:700;">✓ Invoiced</span>` : ""}
                  </div>
                </div>`;
            }).join("")}
        </div>
        <div class="summary-strip">
          <span>Active Orders: ${sum.activeCount}</span>
          <span>Total Purchase: ${money(sum.purchase)}</span>
          <span>Total Sales: ${money(sum.sales)}</span>
          <span class="${sum.profit >= 0 ? "text-profit" : "text-loss"}">Net Profit/Loss: ${money(sum.profit)} (${sum.margin.toFixed(2)}%)</span>
        </div>
      </div>
    `;

    $("plModeSelect").onchange = (e) => { state.filters.plMode = e.target.value; render(); };
    $("btnAddProcurement").onclick = () => openProcurementModal(null);
    el.querySelectorAll(".btn-edit-po").forEach((b) => {
      b.onclick = () => openProcurementModal(state.data.Procurement.find((x) => x.OrderId === b.dataset.id));
    });
    el.querySelectorAll(".btn-del-po").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete procurement order " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/procurement?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          updateSidebarBadges();
          render();
          toast("Order deleted from Excel.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
    bindHistoryLinks(el);
  }

  function openProcurementModal(existing) {
    const d = state.data;
    const isEdit = !!existing;
    const p = existing || {
      OrderDate: new Date().toISOString().slice(0, 10),
      PONumber: "",
      ClientId: d.Clients[0] ? d.Clients[0].ClientId : "",
      VendorId: d.Vendors[0] ? d.Vendors[0].VendorId : "",
      ItemCode: "",
      MaterialName: "",
      Category: "Electricals",
      HSNCode: "",
      Unit: "Nos",
      OrderedQty: 10,
      DeliveredQty: 0,
      VendorRate: 0,
      ClientRate: 0,
      GSTRate: d.Settings.DefaultTaxPct || 18,
      DeliveryStatus: "Pending PO",
      ExpectedDeliveryDate: "",
      ActualDeliveryDate: "",
      State: d.Clients[0] ? d.Clients[0].State : "Maharashtra",
      Notes: ""
    };

    openModal(isEdit ? `Edit Procurement Order (${p.OrderId})` : "New Material Procurement Order", `
      <form id="poForm">
        <div class="form-grid">
          <div class="form-field">
            <label>Client *</label>
            <select name="ClientId" id="poClientSel" required>
              ${d.Clients.map((c) => `<option value="${esc(c.ClientId)}" ${c.ClientId === p.ClientId ? "selected" : ""}>${esc(c.Name)} (${esc(c.State)})</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Vendor *</label>
            <select name="VendorId" required>
              ${d.Vendors.map((v) => `<option value="${esc(v.VendorId)}" ${v.VendorId === p.VendorId ? "selected" : ""}>${esc(v.Name)} (${esc(v.Category)})</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>PO Number</label>
            <input name="PONumber" value="${esc(p.PONumber)}" placeholder="Auto-generated if blank" />
          </div>
          <div class="form-field">
            <label>Order Date</label>
            <input type="date" name="OrderDate" value="${esc(p.OrderDate)}" />
          </div>
          <div class="form-field">
            <label>Material / Item Name *</label>
            <input name="MaterialName" value="${esc(p.MaterialName)}" required placeholder="e.g. 4-Core Armoured Copper Cable" />
          </div>
          <div class="form-field">
            <label>Item Code / SKU</label>
            <input name="ItemCode" value="${esc(p.ItemCode)}" placeholder="e.g. EL-440" />
          </div>
        </div>
        <div class="form-grid-3" style="margin-top:10px;">
          <div class="form-field">
            <label>Category</label>
            <input name="Category" value="${esc(p.Category)}" />
          </div>
          <div class="form-field">
            <label>HSN Code</label>
            <input name="HSNCode" value="${esc(p.HSNCode)}" />
          </div>
          <div class="form-field">
            <label>Unit</label>
            <select name="Unit">
              ${["Nos", "Mtr", "Kg", "Set", "Box", "Ltr", "Pair", "Roll"].map((u) => `<option ${p.Unit === u ? "selected" : ""}>${u}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Ordered Qty *</label>
            <input type="number" step="any" min="0.01" name="OrderedQty" id="calcQty" value="${p.OrderedQty}" required />
          </div>
          <div class="form-field">
            <label>Vendor Purchase Rate (₹) *</label>
            <input type="number" step="any" min="0" name="VendorRate" id="calcVRate" value="${p.VendorRate}" required />
          </div>
          <div class="form-field">
            <label>Client Selling Rate (₹) *</label>
            <input type="number" step="any" min="0" name="ClientRate" id="calcCRate" value="${p.ClientRate}" required />
          </div>
          <div class="form-field">
            <label>Item GST Rate % *</label>
            <input type="number" step="any" min="0" name="GSTRate" id="calcGstRate" value="${p.GSTRate ?? (d.Settings.DefaultTaxPct || 18)}" required />
          </div>
        </div>

        <div class="calc-preview">
          <div class="calc-item"><div class="lbl">Purchase Total</div><div class="val" id="prevPurch">₹0.00</div></div>
          <div class="calc-item"><div class="lbl">Sales Total</div><div class="val" id="prevSales">₹0.00</div></div>
          <div class="calc-item"><div class="lbl">Item Profit / Loss</div><div class="val" id="prevPL">₹0.00</div></div>
          <div class="calc-item"><div class="lbl">Margin %</div><div class="val" id="prevMargin">0.00%</div></div>
        </div>

        <div class="form-grid-3" style="margin-top:12px;">
          <div class="form-field">
            <label>Delivery Status *</label>
            <select name="DeliveryStatus" id="poStatusSel">
              ${d.DeliveryStatuses.map((s) => `<option value="${esc(s)}" ${p.DeliveryStatus === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Delivered Qty</label>
            <input type="number" step="any" min="0" name="DeliveredQty" id="poDelQty" value="${p.DeliveredQty}" />
          </div>
          <div class="form-field">
            <label>Delivery State</label>
            <select name="State" id="poStateSel">
              ${d.IndianStates.map((st) => `<option value="${esc(st)}" ${p.State === st ? "selected" : ""}>${esc(st)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Expected Delivery Date</label>
            <input type="date" name="ExpectedDeliveryDate" value="${esc(p.ExpectedDeliveryDate)}" />
          </div>
          <div class="form-field">
            <label>Actual Delivery Date</label>
            <input type="date" name="ActualDeliveryDate" value="${esc(p.ActualDeliveryDate)}" />
          </div>
          <div class="form-field">
            <label>Notes</label>
            <input name="Notes" value="${esc(p.Notes)}" />
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="btnCancelModal">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Changes to Excel" : "Create Order in Excel"}</button>
        </div>
      </form>
    `);

    const updateCalc = () => {
      const q = Number($("calcQty").value || 0);
      const vr = Number($("calcVRate").value || 0);
      const cr = Number($("calcCRate").value || 0);
      const pt = q * vr;
      const st = q * cr;
      const pl = st - pt;
      const mg = st > 0 ? (pl / st) * 100 : 0;
      $("prevPurch").textContent = money(pt);
      $("prevSales").textContent = money(st);
      $("prevPL").textContent = money(pl);
      $("prevPL").className = "val " + (pl >= 0 ? "text-profit" : "text-loss");
      $("prevMargin").textContent = mg.toFixed(2) + "%";
      $("prevMargin").className = "val " + (pl >= 0 ? "text-profit" : "text-loss");
    };
    ["calcQty", "calcVRate", "calcCRate"].forEach((id) => $(id).addEventListener("input", updateCalc));
    updateCalc();

    $("poClientSel").onchange = () => {
      const cl = d.Clients.find((c) => c.ClientId === $("poClientSel").value);
      if (cl) $("poStateSel").value = cl.State;
    };
    $("poStatusSel").onchange = () => {
      if ($("poStatusSel").value === "Delivered") {
        $("poDelQty").value = $("calcQty").value;
      }
    };
    $("btnCancelModal").onclick = closeModal;

    $("poForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      if (isEdit) payload.OrderId = p.OrderId;
      payload.OrderedQty = Number(payload.OrderedQty || 0);
      payload.DeliveredQty = Number(payload.DeliveredQty || 0);
      payload.VendorRate = Number(payload.VendorRate || 0);
      payload.ClientRate = Number(payload.ClientRate || 0);
      payload.GSTRate = Number(payload.GSTRate ?? 18);
      try {
        state.data = await api("/api/procurement", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        updateSidebarBadges();
        render();
        toast("Procurement order saved to Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  // ---------------- DELIVERIES ----------------
  function renderDeliveries(el) {
    const allOrders = state.data.Procurement;
    const rows = getFilteredProcurement();
    const invoicedSet = new Set(state.data.InvoicedOrderIds || []);

    el.innerHTML = `
      <div class="status-pills">
        <div class="status-pill ${state.filters.status === "" ? "active" : ""}" data-st="">
          <span>All Statuses</span><span class="pill-count">${allOrders.length}</span>
        </div>
        ${state.data.DeliveryStatuses.map((st) => {
          const cnt = allOrders.filter((o) => o.DeliveryStatus === st).length;
          return `<div class="status-pill ${state.filters.status === st ? "active" : ""}" data-st="${esc(st)}">
            <span class="badge ${statusClass(st)}">${esc(st)}</span><span class="pill-count">${cnt}</span>
          </div>`;
        }).join("")}
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Delivery Status Tracker (${rows.length})</h3>
            <div class="panel-sub">Update status inline. Only items marked <strong>Delivered</strong> become eligible for Client Invoicing.</div>
          </div>
          <button class="btn btn-sm btn-secondary" data-jump="challans">Generate Delivery Challan</button>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order / PO</th>
                <th>Client &amp; State</th>
                <th>Vendor</th>
                <th>Material</th>
                <th class="num">Ordered</th>
                <th class="num">Delivered Qty</th>
                <th>Expected / Actual</th>
                <th>Delivery Status</th>
                <th>Quick Update</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((p) => {
                const isInv = invoicedSet.has(p.OrderId);
                return `
                  <tr>
                    <td><strong>${esc(p.OrderId)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(p.PONumber)}</span></td>
                    <td><strong>${esc(p.ClientName)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(p.State)}</span></td>
                    <td>${esc(p.VendorName)}</td>
                    <td><strong>${esc(p.MaterialName)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(p.Unit)}</span></td>
                    <td class="num">${qtyFmt(p.OrderedQty)}</td>
                    <td class="num">
                      <input type="number" step="any" min="0" max="${p.OrderedQty}" class="del-qty-inp" data-id="${esc(p.OrderId)}"
                        value="${p.DeliveredQty}" style="width:74px;padding:4px 6px;border:1px solid var(--border-strong);border-radius:5px;text-align:right;" />
                    </td>
                    <td style="font-size:11.5px;">
                      Exp: ${esc(p.ExpectedDeliveryDate || "-")}<br>
                      Act: <input type="date" class="del-date-inp" data-id="${esc(p.OrderId)}" value="${esc(p.ActualDeliveryDate || "")}"
                        style="padding:2px 4px;border:1px solid var(--border-strong);border-radius:4px;font-size:11px;" />
                    </td>
                    <td>
                      <select class="del-st-sel" data-id="${esc(p.OrderId)}" style="padding:5px 7px;border:1px solid var(--border-strong);border-radius:6px;font-size:12px;font-weight:600;">
                        ${state.data.DeliveryStatuses.map((s) => `<option value="${esc(s)}" ${p.DeliveryStatus === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
                      </select>
                    </td>
                    <td>
                      <div style="display:flex;gap:5px;align-items:center;">
                        <button class="btn btn-xs btn-primary btn-save-del" data-id="${esc(p.OrderId)}">Save</button>
                        ${p.DeliveryStatus === "Delivered" && !isInv
                          ? `<button class="btn btn-xs btn-success" data-bill="${esc(p.ClientId)}">Bill</button>` : ""}
                      </div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${rows.map((p) => {
            const isInv = invoicedSet.has(p.OrderId);
            return `
              <div class="m-card">
                <div class="m-card-top">
                  <div>
                    <div class="m-card-title">${esc(p.MaterialName)}</div>
                    <div class="m-card-sub">${esc(p.OrderId)} • ${esc(p.ClientName)} (${esc(p.State)})</div>
                  </div>
                  <span class="badge ${statusClass(p.DeliveryStatus)}">${esc(p.DeliveryStatus)}</span>
                </div>
                <div class="m-card-sub">Vendor: ${esc(p.VendorName)} • Ordered: ${qtyFmt(p.OrderedQty)} ${esc(p.Unit)}</div>
                <div class="form-grid" style="margin-top:8px;">
                  <div class="form-field">
                    <label>Delivery Status</label>
                    <select class="del-st-sel" data-id="${esc(p.OrderId)}">
                      ${state.data.DeliveryStatuses.map((s) => `<option value="${esc(s)}" ${p.DeliveryStatus === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="form-field">
                    <label>Delivered Qty (Max ${qtyFmt(p.OrderedQty)})</label>
                    <input type="number" step="any" min="0" max="${p.OrderedQty}" class="del-qty-inp" data-id="${esc(p.OrderId)}" value="${p.DeliveredQty}" />
                  </div>
                  <div class="form-field">
                    <label>Actual Delivery Date</label>
                    <input type="date" class="del-date-inp" data-id="${esc(p.OrderId)}" value="${esc(p.ActualDeliveryDate || "")}" />
                  </div>
                </div>
                <div class="m-card-actions">
                  <button class="btn btn-sm btn-primary btn-save-del" data-id="${esc(p.OrderId)}">Save Status</button>
                  ${p.DeliveryStatus === "Delivered" && !isInv
                    ? `<button class="btn btn-sm btn-success" data-bill="${esc(p.ClientId)}">Create Invoice</button>` : ""}
                </div>
              </div>`;
          }).join("")}
        </div>
      </div>
    `;

    el.querySelectorAll(".status-pill").forEach((pill) => {
      pill.onclick = () => {
        state.filters.status = pill.dataset.st;
        $("fltStatus").value = state.filters.status;
        render();
      };
    });
    el.querySelectorAll(".btn-save-del").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const scope = btn.closest("tr, .m-card") || el;
        const st = scope.querySelector(`.del-st-sel[data-id="${id}"]`).value;
        const dq = Number(scope.querySelector(`.del-qty-inp[data-id="${id}"]`).value || 0);
        const dt = scope.querySelector(`.del-date-inp[data-id="${id}"]`).value;
        try {
          state.data = await api("/api/procurement/status", {
            method: "POST",
            body: JSON.stringify({ OrderId: id, DeliveryStatus: st, DeliveredQty: dq, ActualDeliveryDate: dt })
          });
          updateSidebarBadges();
          render();
          toast(`Updated ${id} to "${st}".`, "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
    el.querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => setView(b.dataset.jump)));
    el.querySelectorAll("[data-bill]").forEach((b) => {
      b.onclick = () => {
        setView("invoices");
        openInvoiceModal(b.dataset.bill);
      };
    });
  }

  // ---------------- CHALLANS (NO RATES) ----------------
  function renderChallans(el) {
    const rows = getFilteredChallans();
    el.innerHTML = `
      <div class="banner banner-info">
        <span><strong>Non-Commercial Delivery Challans:</strong> Challans are strictly generated <strong>WITHOUT purchase or selling rates</strong> after selecting State, Bill-To, and Ship-To details.</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${(canAccess("settings") || canAccess("invoices") || canAccess("procurement")) ? `<button class="btn btn-secondary btn-sm" id="btnChallanLogo">🖼️ Upload Company Logo</button>` : ""}
          <button class="btn btn-primary btn-sm" id="btnNewChallan">+ Generate Delivery Challan</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Generated Delivery Challans (${rows.length})</h3>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Challan No</th>
                <th>Date</th>
                <th>Client &amp; State</th>
                <th>Bill-To</th>
                <th>Ship-To</th>
                <th>Items (Qty)</th>
                <th>Vehicle / Transporter</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `<tr><td colspan="9" class="text-muted" style="text-align:center;padding:24px;">No challans found.</td></tr>` :
                rows.map((c) => {
                  const totQ = (c.Items || []).reduce((s, i) => s + Number(i.DispatchQty || 0), 0);
                  return `
                    <tr>
                      <td><strong>${esc(c.ChallanNo)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(c.ChallanId)}</span></td>
                      <td>${esc(c.ChallanDate)}</td>
                      <td><strong>${esc(c.ClientName)}</strong><br><span class="badge st-ordered">${esc(c.State)}</span></td>
                      <td style="font-size:11.5px;"><strong>${esc(c.BillToName)}</strong><br><span class="text-muted">${esc(c.BillToAddress)}</span></td>
                      <td style="font-size:11.5px;"><strong>${esc(c.ShipToName)}</strong><br><span class="text-muted">${esc(c.ShipToAddress)}</span></td>
                      <td><strong>${(c.Items || []).length}</strong> items (${qtyFmt(totQ)} units)</td>
                      <td style="font-size:11.5px;">${esc(c.VehicleNo || "-")}<br><span class="text-muted">${esc(c.Transporter || "")}</span></td>
                      <td>
                        <select class="ch-st-sel" data-id="${esc(c.ChallanId)}" style="padding:4px 6px;border:1px solid var(--border-strong);border-radius:5px;font-size:11.5px;">
                          ${["Dispatched", "In Transit", "Delivered"].map((s) => `<option ${c.Status === s ? "selected" : ""}>${s}</option>`).join("")}
                        </select>
                      </td>
                      <td>
                        <div style="display:flex;gap:5px;flex-wrap:wrap;">
                          <button class="btn btn-xs btn-secondary btn-prev-ch" data-id="${esc(c.ChallanId)}">Preview</button>
                          <button class="btn btn-xs btn-primary btn-pdf-ch" data-id="${esc(c.ChallanId)}">PDF</button>
                          <button class="btn btn-xs btn-ghost btn-del-ch" data-id="${esc(c.ChallanId)}" style="color:var(--danger);">✕</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${rows.length === 0 ? `<div class="text-muted" style="text-align:center;padding:20px;">No challans found.</div>` :
            rows.map((c) => {
              const totQ = (c.Items || []).reduce((s, i) => s + Number(i.DispatchQty || 0), 0);
              return `
                <div class="m-card">
                  <div class="m-card-top">
                    <div>
                      <div class="m-card-title">${esc(c.ChallanNo)}</div>
                      <div class="m-card-sub">${esc(c.ChallanDate)} • ${esc(c.ClientName)} (${esc(c.State)})</div>
                    </div>
                    <span class="badge st-ordered">${esc(c.Status)}</span>
                  </div>
                  <div style="font-size:12px;">
                    <strong>Ship-To:</strong> ${esc(c.ShipToName)} — ${esc(c.ShipToAddress)}<br>
                    <strong>Items:</strong> ${(c.Items || []).length} items (${qtyFmt(totQ)} units) • <em>No Rates</em>
                  </div>
                  <div class="m-card-actions">
                    <button class="btn btn-sm btn-secondary btn-prev-ch" data-id="${esc(c.ChallanId)}">Preview</button>
                    <button class="btn btn-sm btn-primary btn-pdf-ch" data-id="${esc(c.ChallanId)}">PDF</button>
                    <button class="btn btn-sm btn-ghost btn-del-ch" data-id="${esc(c.ChallanId)}" style="color:var(--danger);">Delete</button>
                  </div>
                </div>`;
            }).join("")}
        </div>
      </div>
    `;

    $("btnNewChallan").onclick = openChallanModal;
    if ($("btnChallanLogo")) $("btnChallanLogo").onclick = () => openLogoUploadModal();
    el.querySelectorAll(".btn-prev-ch").forEach((b) => {
      b.onclick = () => previewChallan(state.data.Challans.find((c) => c.ChallanId === b.dataset.id));
    });
    el.querySelectorAll(".btn-pdf-ch").forEach((b) => {
      b.onclick = () => downloadPdf("challan", b.dataset.id);
    });
    el.querySelectorAll(".ch-st-sel").forEach((sel) => {
      sel.onchange = async () => {
        try {
          state.data = await api("/api/challans/status", {
            method: "POST",
            body: JSON.stringify({ ChallanId: sel.dataset.id, Status: sel.value })
          });
          toast("Challan status updated.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
    el.querySelectorAll(".btn-del-ch").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete Challan " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/challans?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          render();
          toast("Challan deleted.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
  }

  function openChallanModal() {
    const d = state.data;
    const firstClient = d.Clients[0] || {};
    openModal("Generate Delivery Challan (Without Rates)", `
      <form id="challanForm">
        <div class="banner banner-info" style="margin-bottom:12px;">
          <span>All commercial rates &amp; values are strictly omitted from Delivery Challans.</span>
        </div>
        <div class="form-grid-3">
          <div class="form-field">
            <label>Select Client *</label>
            <select name="ClientId" id="chClientSel" required>
              ${d.Clients.map((c) => `<option value="${esc(c.ClientId)}">${esc(c.Name)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Place of Supply (State) *</label>
            <select name="State" id="chStateSel" required>
              ${d.IndianStates.map((s) => `<option value="${esc(s)}" ${s === firstClient.State ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Challan Date</label>
            <input type="date" name="ChallanDate" value="${new Date().toISOString().slice(0, 10)}" />
          </div>
        </div>

        <div class="form-grid" style="margin-top:12px;">
          <div class="party-box">
            <h4>Bill-To Details</h4>
            <div class="form-field" style="margin-bottom:8px;">
              <label>Bill-To Name *</label>
              <input name="BillToName" id="chBillName" required />
            </div>
            <div class="form-field" style="margin-bottom:8px;">
              <label>Bill-To Address *</label>
              <textarea name="BillToAddress" id="chBillAddr" rows="2" required></textarea>
            </div>
            <div class="form-field">
              <label>Bill-To GSTIN</label>
              <input name="BillToGSTIN" id="chBillGstin" />
            </div>
          </div>

          <div class="party-box">
            <h4>Ship-To Details</h4>
            <div class="form-field" style="margin-bottom:8px;">
              <label>Ship-To Site / Consignee *</label>
              <input name="ShipToName" id="chShipName" required />
            </div>
            <div class="form-field" style="margin-bottom:8px;">
              <label>Ship-To Address *</label>
              <textarea name="ShipToAddress" id="chShipAddr" rows="2" required></textarea>
            </div>
            <div class="form-grid">
              <div class="form-field">
                <label>Ship-To State</label>
                <select name="ShipToState" id="chShipState">
                  ${d.IndianStates.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
                </select>
              </div>
              <div class="form-field">
                <label>Site Contact</label>
                <input name="ShipToContact" id="chShipContact" />
              </div>
            </div>
          </div>
        </div>

        <div class="form-grid-3" style="margin-top:10px;">
          <div class="form-field"><label>Vehicle No</label><input name="VehicleNo" placeholder="MH-14-XX-0000" /></div>
          <div class="form-field"><label>Transporter</label><input name="Transporter" placeholder="Transporter name" /></div>
          <div class="form-field"><label>LR / Docket No</label><input name="LRNumber" placeholder="LR number" /></div>
        </div>

        <div style="margin-top:14px;">
          <label style="font-weight:700;font-size:12px;display:block;margin-bottom:6px;">Select Items to Dispatch (Rates Hidden / Omitted)</label>
          <div id="chItemsList" style="border:1px solid var(--border-strong);border-radius:8px;max-height:210px;overflow-y:auto;"></div>
        </div>

        <div class="form-field" style="margin-top:10px;">
          <label>Dispatch Notes</label>
          <input name="Notes" placeholder="e.g. Non-commercial delivery challan without rates" />
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="chCancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Generate Challan &amp; Save to Excel</button>
        </div>
      </form>
    `, true);

    const syncClientDetails = () => {
      const cl = d.Clients.find((c) => c.ClientId === $("chClientSel").value);
      if (cl) {
        $("chStateSel").value = cl.State || "Maharashtra";
        $("chBillName").value = cl.Name || "";
        $("chBillAddr").value = cl.BillToAddress || "";
        $("chBillGstin").value = cl.GSTIN || "";
        $("chShipName").value = cl.Name + " - Site";
        $("chShipAddr").value = cl.ShipToAddress || cl.BillToAddress || "";
        $("chShipState").value = cl.State || "Maharashtra";
        $("chShipContact").value = [cl.ContactPerson, cl.Phone].filter(Boolean).join(" ");
      }
      const orders = d.Procurement.filter((p) => p.ClientId === $("chClientSel").value && p.DeliveryStatus !== "Cancelled");
      $("chItemsList").innerHTML = orders.length === 0
        ? `<div class="text-muted" style="padding:12px;">No non-cancelled procurement items for this client.</div>`
        : `<table>
            <thead><tr><th style="width:34px;"></th><th>PO Ref</th><th>Material</th><th>HSN</th><th>Unit</th><th>Status</th><th class="num">Dispatch Qty</th></tr></thead>
            <tbody>
              ${orders.map((o) => `
                <tr>
                  <td><input type="checkbox" class="ch-item-chk" data-oid="${esc(o.OrderId)}" ${o.DeliveryStatus === "Delivered" || o.DeliveryStatus === "Will Deliver Today" ? "checked" : ""} /></td>
                  <td>${esc(o.PONumber)}</td>
                  <td><strong>${esc(o.MaterialName)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(o.ItemCode)}</span></td>
                  <td>${esc(o.HSNCode)}</td>
                  <td>${esc(o.Unit)}</td>
                  <td><span class="badge ${statusClass(o.DeliveryStatus)}">${esc(o.DeliveryStatus)}</span></td>
                  <td class="num"><input type="number" step="any" min="0.01" class="ch-item-qty" data-oid="${esc(o.OrderId)}" value="${o.OrderedQty}" style="width:76px;padding:4px;border:1px solid var(--border-strong);border-radius:5px;text-align:right;" /></td>
                </tr>
              `).join("")}
            </tbody>
          </table>`;
    };

    $("chClientSel").onchange = syncClientDetails;
    $("chStateSel").onchange = () => { $("chShipState").value = $("chStateSel").value; };
    syncClientDetails();
    $("chCancelBtn").onclick = closeModal;

    $("challanForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const items = [];
      document.querySelectorAll(".ch-item-chk:checked").forEach((chk) => {
        const oid = chk.dataset.oid;
        const qty = Number(document.querySelector(`.ch-item-qty[data-oid="${oid}"]`).value || 0);
        items.push({ OrderId: oid, DispatchQty: qty, Remarks: "" });
      });
      payload.Items = items;
      try {
        state.data = await api("/api/challans", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        render();
        toast("Delivery Challan (without rates) generated and saved to Excel!", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function amountInWordsInr(amt) {
    const n = Math.floor(Math.abs(Number(amt || 0)));
    if (n === 0) return "INR Zero Only";
    const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
      "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
    const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
    const two = (v) => (v < 20 ? ones[v] : tens[Math.floor(v / 10)] + (v % 10 ? " " + ones[v % 10] : ""));
    const words = (num) => {
      const p = [];
      if (num >= 10000000) { p.push(words(Math.floor(num / 10000000)) + " Crore"); num %= 10000000; }
      if (num >= 100000) { p.push(two(Math.floor(num / 100000)) + " Lakh"); num %= 100000; }
      if (num >= 1000) { p.push(two(Math.floor(num / 1000)) + " Thousand"); num %= 1000; }
      if (num >= 100) { p.push(ones[Math.floor(num / 100)] + " Hundred"); num %= 100; }
      if (num > 0) p.push(two(num));
      return p.join(" ");
    };
    return "INR " + words(n) + " Only";
  }

  function stateCodeLabel(gstin, stateName) {
    const map = {
      "delhi": "07", "haryana": "06", "uttar pradesh": "09", "rajasthan": "08",
      "gujarat": "24", "maharashtra": "27", "karnataka": "29", "tamil nadu": "33",
      "telangana": "36", "andhra pradesh": "37", "west bengal": "19", "kerala": "32",
      "madhya pradesh": "23", "punjab": "03", "odisha": "21"
    };
    const g = String(gstin || "").trim();
    const code = /^\d{2}/.test(g) ? g.slice(0, 2) : (map[String(stateName || "").trim().toLowerCase()] || "");
    if (!stateName) return code ? "Code " + code : "N/A";
    return code ? `${stateName} (Code: ${code})` : stateName;
  }

  function docLogoHtml(s) {
    if (s.CompanyLogoDataUrl) {
      return `<img src="${esc(s.CompanyLogoDataUrl)}" style="width:46px;height:46px;object-fit:contain;border:1px solid #cbd5e1;padding:2px;background:#fff;flex-shrink:0;" />`;
    }
    const mono = esc(String(s.LogoMonogram || "PB").slice(0, 3).toUpperCase());
    const bg = esc(s.LogoColor || "#2563eb");
    return `<div style="width:46px;height:46px;background:${bg};color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center;flex-shrink:0;border-radius:3px;">${mono}</div>`;
  }

  function previewChallan(ch) {
    if (!ch) return;
    const s = state.data.Settings;
    const poRefs = Array.from(new Set((ch.Items || []).map((i) => i.PONumber).filter(Boolean))).join(", ") || "-";
    const totQty = (ch.Items || []).reduce((sum, i) => sum + Number(i.DispatchQty || 0), 0);
    openModal(`Delivery Challan Preview — ${ch.ChallanNo}`, `
      <div class="doc-preview">
        <div style="background:#0f172a;color:#fff;padding:7px 12px;display:flex;justify-content:space-between;align-items:center;border-radius:4px 4px 0 0;font-size:12px;">
          <strong>DELIVERY CHALLAN</strong>
          <span>ORIGINAL FOR CONSIGNEE | NON-COMMERCIAL (NO RATES)</span>
        </div>
        <div style="border:1px solid #94a3b8;padding:10px 12px;display:grid;grid-template-columns:1.25fr 1fr;gap:12px;border-top:none;">
          <div style="display:flex;gap:10px;align-items:flex-start;">
            ${docLogoHtml(s)}
            <div style="font-size:11.5px;">
              <strong style="font-size:13.5px;">${esc(s.CompanyName)}</strong><br>
              ${esc(s.CompanyAddress)}<br>
              <strong>GSTIN/UIN:</strong> ${esc(s.CompanyGSTIN)}<br>
              <strong>State:</strong> ${esc(stateCodeLabel(s.CompanyGSTIN, s.CompanyState))} | Ph: ${esc(s.CompanyPhone)} | ${esc(s.CompanyEmail)}
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11.5px;border-left:1px solid #cbd5e1;padding-left:10px;">
            <div><span class="text-muted">Challan No.</span><br><strong>${esc(ch.ChallanNo)}</strong></div>
            <div><span class="text-muted">Dated</span><br><strong>${esc(ch.ChallanDate)}</strong></div>
            <div><span class="text-muted">Buyer PO Ref.</span><br><strong>${esc(poRefs)}</strong></div>
            <div><span class="text-muted">Place of Supply</span><br><strong>${esc(stateCodeLabel("", ch.State))}</strong></div>
            <div><span class="text-muted">Vehicle No.</span><br><strong>${esc(ch.VehicleNo || "-")}</strong></div>
            <div><span class="text-muted">Transporter / LR</span><br><strong>${esc(ch.Transporter || "-")} (${esc(ch.LRNumber || "-")})</strong></div>
          </div>
        </div>
        <div class="doc-parties" style="margin-top:0;gap:0;border:1px solid #94a3b8;border-top:none;">
          <div style="padding:9px 12px;border-right:1px solid #94a3b8;">
            <h4 style="margin:0 0 4px;font-size:10.5px;color:var(--text-light);">CONSIGNEE / BILL-TO PARTY</h4>
            <div><strong>${esc(ch.BillToName)}</strong></div>
            <div style="font-size:11.5px;">${esc(ch.BillToAddress)}</div>
            <div style="font-size:11.5px;margin-top:4px;"><strong>GSTIN/UIN:</strong> ${esc(ch.BillToGSTIN || "Unregistered / N/A")}<br><strong>State:</strong> ${esc(stateCodeLabel(ch.BillToGSTIN, ch.State))}</div>
          </div>
          <div style="padding:9px 12px;">
            <h4 style="margin:0 0 4px;font-size:10.5px;color:var(--text-light);">DELIVERY ADDRESS / SHIP-TO SITE</h4>
            <div><strong>${esc(ch.ShipToName)}</strong></div>
            <div style="font-size:11.5px;">${esc(ch.ShipToAddress)}</div>
            <div style="font-size:11.5px;margin-top:4px;"><strong>Destination State:</strong> ${esc(stateCodeLabel("", ch.ShipToState || ch.State))}<br><strong>Contact:</strong> ${esc(ch.ShipToContact || "-")}</div>
          </div>
        </div>
        <div style="background:#f8fafc;border:1px solid #94a3b8;border-top:none;padding:5px 10px;font-size:11.5px;display:flex;justify-content:space-between;">
          <span><strong>Dispatch Purpose:</strong> Material Supply Against PO (Non-Commercial — Rates &amp; Values Omitted)</span>
          <span><strong>Status:</strong> ${esc(ch.Status)}</span>
        </div>
        <table style="border:1px solid #94a3b8;border-top:none;">
          <thead><tr><th>S.No</th><th>PO Ref</th><th>Code</th><th>Description of Goods</th><th>HSN/SAC</th><th>Unit</th><th class="num">Disp. Qty</th><th>Remarks</th></tr></thead>
          <tbody>
            ${(ch.Items || []).map((i, idx) => `
              <tr>
                <td>${idx + 1}</td><td>${esc(i.PONumber)}</td><td>${esc(i.ItemCode || "-")}</td>
                <td><strong>${esc(i.MaterialName)}</strong></td><td>${esc(i.HSNCode || "-")}</td><td>${esc(i.Unit || "Nos")}</td>
                <td class="num"><strong>${qtyFmt(i.DispatchQty)}</strong></td><td>${esc(i.Remarks)}</td>
              </tr>
            `).join("")}
            <tr style="background:#f1f5f9;font-weight:700;">
              <td colspan="6">Total Line Items: ${(ch.Items || []).length} | Commercial Value: NOT APPLICABLE (RATE-FREE CHALLAN)</td>
              <td class="num">Total Qty: ${qtyFmt(totQty)}</td><td></td>
            </tr>
          </tbody>
        </table>
        <div style="border:1px solid #94a3b8;border-top:none;padding:7px 10px;font-size:11.5px;background:#f8fafc;">
          <strong>Dispatch Instructions / Notes:</strong> ${esc(ch.Notes || "Goods dispatched in good order against client purchase order. Commercial Tax Invoice follows separately.")}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;border:1px solid #94a3b8;border-top:none;font-size:11.5px;">
          <div style="padding:10px 12px;border-right:1px solid #94a3b8;">
            <strong>RECEIVER'S ACKNOWLEDGEMENT</strong><br>
            <span class="text-muted">Received the above materials in good condition.</span><br><br>
            <span>Name &amp; Mobile: _______________________</span><br>
            <strong>Receiver Signature &amp; Stamp &nbsp;&nbsp; Date: _______</strong>
          </div>
          <div style="padding:10px 12px;text-align:right;">
            <strong>For ${esc(s.CompanyName)}</strong><br>
            ${s.SignatureDataUrl ? `<img src="${esc(s.SignatureDataUrl)}" style="max-height:42px;margin:4px 0 2px auto;display:block;" />` : `<div style="height:36px;"></div>`}
            <strong>${esc(s.SignatoryName || "Authorized Signatory")}</strong><br>
            <span class="text-muted">${esc(s.SignatoryTitle || "Authorized Signatory")}</span>
          </div>
        </div>
      </div>
      <div class="modal-footer no-print">
        <button class="btn btn-primary" id="prevChPdfBtn">⬇ Download PDF</button>
        ${(canAccess("settings") || canAccess("invoices") || canAccess("procurement")) ? `<button class="btn btn-secondary" id="prevChLogoBtn">🖼️ Upload Logo</button>` : ""}
        <button class="btn btn-secondary" onclick="window.print()">🖨 Print</button>
        <button class="btn btn-ghost" id="prevCloseBtn">Close</button>
      </div>
    `, true);
    $("prevChPdfBtn").onclick = () => downloadPdf("challan", ch.ChallanId);
    if ($("prevChLogoBtn")) $("prevChLogoBtn").onclick = () => openLogoUploadModal(() => previewChallan(state.data.Challans.find((x) => x.ChallanId === ch.ChallanId)));
    $("prevCloseBtn").onclick = closeModal;
  }

  // ---------------- INVOICES (DELIVERED ITEMS ONLY) ----------------
  function renderInvoices(el) {
    const rows = getFilteredInvoices();
    const invoicedSet = new Set(state.data.InvoicedOrderIds || []);
    const readyDelivered = state.data.Procurement.filter((p) => p.DeliveryStatus === "Delivered" && !invoicedSet.has(p.OrderId));

    el.innerHTML = `
      <div class="banner ${readyDelivered.length > 0 ? "banner-success" : "banner-info"}">
        <span>
          <strong>Strict Billing Policy:</strong> Invoices can ONLY be created for items with Delivery Status = <strong>Delivered</strong>.
          Currently <strong>${readyDelivered.length}</strong> delivered item(s) (${money(readyDelivered.reduce((s, p) => s + p.SalesTotal, 0))}) are ready to invoice.
        </span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="btnInvoiceLogo">🖼️ Upload Company Logo</button>
          <button class="btn btn-primary btn-sm" id="btnNewInvoice">+ Create Invoice (Delivered Items)</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Client Tax Invoices (${rows.length})</h3>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Invoice No</th>
                <th>Dates</th>
                <th>Client &amp; State</th>
                <th>Tax Type</th>
                <th class="num">Subtotal</th>
                <th class="num">Tax</th>
                <th class="num">Grand Total</th>
                <th class="num">Paid</th>
                <th class="num">Balance Due</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `<tr><td colspan="11" class="text-muted" style="text-align:center;padding:24px;">No invoices match current filters.</td></tr>` :
                rows.map((inv) => `
                  <tr>
                    <td><strong>${esc(inv.InvoiceNo)}</strong><br><span class="text-muted" style="font-size:11px;">${(inv.Items || []).length} delivered line(s)</span></td>
                    <td style="font-size:11.5px;">Inv: ${esc(inv.InvoiceDate)}<br>Due: ${esc(inv.DueDate)}</td>
                    <td><strong>${esc(inv.ClientName)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(inv.State)}</span></td>
                    <td>${esc(inv.TaxType)}</td>
                    <td class="num">${money(inv.Subtotal)}</td>
                    <td class="num">${money(inv.CGSTAmount + inv.SGSTAmount + inv.IGSTAmount)}</td>
                    <td class="num"><strong>${money(inv.GrandTotal)}</strong></td>
                    <td class="num text-profit">${money(inv.PaidAmount)}</td>
                    <td class="num ${inv.BalanceDue > 0 ? "text-loss" : ""}">${money(inv.BalanceDue)}</td>
                    <td><span class="badge ${invStatusClass(inv.InvoiceStatus)}">${esc(inv.InvoiceStatus)}</span></td>
                    <td>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;">
                        <button class="btn btn-xs btn-secondary btn-prev-inv" data-id="${esc(inv.InvoiceId)}">Preview</button>
                        <button class="btn btn-xs btn-primary btn-pdf-inv" data-id="${esc(inv.InvoiceId)}">PDF</button>
                        <button class="btn btn-xs btn-success btn-pay-inv" data-id="${esc(inv.InvoiceId)}">Payment</button>
                        <button class="btn btn-xs btn-ghost btn-del-inv" data-id="${esc(inv.InvoiceId)}" style="color:var(--danger);">✕</button>
                      </div>
                    </td>
                  </tr>
                `).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${rows.length === 0 ? `<div class="text-muted" style="text-align:center;padding:20px;">No invoices match current filters.</div>` :
            rows.map((inv) => `
              <div class="m-card">
                <div class="m-card-top">
                  <div>
                    <div class="m-card-title">${esc(inv.InvoiceNo)}</div>
                    <div class="m-card-sub">${esc(inv.ClientName)} (${esc(inv.State)}) • ${esc(inv.TaxType)}</div>
                  </div>
                  <span class="badge ${invStatusClass(inv.InvoiceStatus)}">${esc(inv.InvoiceStatus)}</span>
                </div>
                <div class="m-card-meta">
                  <div><span class="text-muted">Date:</span> ${esc(inv.InvoiceDate)}</div>
                  <div><span class="text-muted">Due:</span> ${esc(inv.DueDate)}</div>
                  <div><span class="text-muted">Total:</span> <strong>${money(inv.GrandTotal)}</strong></div>
                  <div class="${inv.BalanceDue > 0 ? "text-loss" : "text-profit"}">Due: <strong>${money(inv.BalanceDue)}</strong></div>
                </div>
                <div class="m-card-actions">
                  <button class="btn btn-sm btn-secondary btn-prev-inv" data-id="${esc(inv.InvoiceId)}">Preview</button>
                  <button class="btn btn-sm btn-primary btn-pdf-inv" data-id="${esc(inv.InvoiceId)}">PDF</button>
                  <button class="btn btn-sm btn-success btn-pay-inv" data-id="${esc(inv.InvoiceId)}">Payment</button>
                  <button class="btn btn-sm btn-ghost btn-del-inv" data-id="${esc(inv.InvoiceId)}" style="color:var(--danger);">Delete</button>
                </div>
              </div>`).join("")}
        </div>
      </div>
    `;

    $("btnNewInvoice").onclick = () => openInvoiceModal(null);
    if ($("btnInvoiceLogo")) $("btnInvoiceLogo").onclick = () => openLogoUploadModal();
    el.querySelectorAll(".btn-prev-inv").forEach((b) => {
      b.onclick = () => previewInvoice(state.data.Invoices.find((i) => i.InvoiceId === b.dataset.id));
    });
    el.querySelectorAll(".btn-pdf-inv").forEach((b) => {
      b.onclick = () => downloadPdf("invoice", b.dataset.id);
    });
    el.querySelectorAll(".btn-pay-inv").forEach((b) => {
      b.onclick = () => openPaymentModal(state.data.Invoices.find((i) => i.InvoiceId === b.dataset.id));
    });
    el.querySelectorAll(".btn-del-inv").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete Invoice " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/invoices?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          updateSidebarBadges();
          render();
          toast("Invoice deleted.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
  }

  function openInvoiceModal(preselectClientId) {
    const d = state.data;
    const invoicedSet = new Set(d.InvoicedOrderIds || []);
    const defaultClient = preselectClientId || (d.Procurement.find((p) => p.DeliveryStatus === "Delivered" && !invoicedSet.has(p.OrderId)) || d.Clients[0] || {}).ClientId;

    openModal("Create Client Invoice (Delivered Items Only)", `
      <form id="invoiceForm">
        <div class="banner banner-warn" style="margin-bottom:12px;">
          <span>Only procurement items with Delivery Status = <strong>Delivered</strong> (and not yet invoiced) can be billed. Non-delivered items are locked out automatically.</span>
        </div>
        <div class="form-grid-3">
          <div class="form-field">
            <label>Client *</label>
            <select name="ClientId" id="invClientSel" required>
              ${d.Clients.map((c) => `<option value="${esc(c.ClientId)}" ${c.ClientId === defaultClient ? "selected" : ""}>${esc(c.Name)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Place of Supply (State) *</label>
            <select name="State" id="invStateSel" required>
              ${d.IndianStates.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label>Invoice Date</label>
            <input type="date" name="InvoiceDate" value="${new Date().toISOString().slice(0, 10)}" />
          </div>
          <div class="form-field">
            <label>Due Date</label>
            <input type="date" name="DueDate" id="invDueDate" />
          </div>
          <div class="form-field">
            <label>Apply Default GST % to All</label>
            <div style="display:flex;gap:6px;">
              <input type="number" step="any" min="0" id="invTaxPct" value="${d.Settings.DefaultTaxPct || 18}" style="flex:1;" />
              <button type="button" class="btn btn-xs btn-secondary" id="btnApplyAllGst">Apply</button>
            </div>
          </div>
          <div class="form-field">
            <label>Ack No. (e-Invoice IRP)</label>
            <input name="AckNo" id="invAckNo" placeholder="Auto-generated if blank" />
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;background:#f8fafc;border:1px solid var(--border-strong);border-radius:8px;padding:10px 12px;margin-top:10px;">
          <div class="form-grid" style="gap:8px;">
            <div class="form-field full">
              <label>IRN Number (64-char Government e-Invoice Reference)</label>
              <div style="display:flex;gap:6px;">
                <input name="IRN" id="invIrnInp" placeholder="Auto-generated SHA-256 IRN" style="flex:1;font-family:monospace;font-size:12px;" />
                <button type="button" class="btn btn-xs btn-secondary" id="btnGenIrn">Generate IRN</button>
              </div>
            </div>
            <div class="form-field">
              <label>Ack Date</label>
              <input type="date" name="AckDate" id="invAckDate" value="${new Date().toISOString().slice(0, 10)}" />
            </div>
            <div class="form-field">
              <label>Invoice Date / Ref</label>
              <input name="InvoiceNo" id="invNoInp" placeholder="Auto (INV/26-27/...)" />
            </div>
          </div>
          <div style="text-align:center;">
            <div id="invQrPreview"></div>
            <div style="font-size:10px;color:var(--text-light);font-weight:700;margin-top:3px;">e-Invoice QR</div>
          </div>
        </div>

        <div class="form-grid" style="margin-top:10px;">
          <div class="form-field"><label>Bill-To Address</label><input name="BillToAddress" id="invBillAddr" /></div>
          <div class="form-field"><label>Ship-To Address</label><input name="ShipToAddress" id="invShipAddr" /></div>
        </div>

        <div style="margin-top:12px;">
          <label style="font-weight:700;font-size:12px;display:block;margin-bottom:6px;">Eligible Delivered Items for Selected Client</label>
          <div id="invEligibleList" style="border:1px solid var(--border-strong);border-radius:8px;max-height:190px;overflow-y:auto;"></div>
          <div id="invBlockedHint" style="margin-top:6px;font-size:11.5px;color:var(--text-light);"></div>
        </div>

        <div class="calc-preview" id="invPreviewStrip">
          <div class="calc-item"><div class="lbl">Taxable Subtotal</div><div class="val" id="invSubPrev">₹0.00</div></div>
          <div class="calc-item"><div class="lbl" id="invTaxTypePrev">GST</div><div class="val" id="invTaxPrev">₹0.00</div></div>
          <div class="calc-item"><div class="lbl">Grand Total</div><div class="val text-profit" id="invGrandPrev">₹0.00</div></div>
          <div class="calc-item"><div class="lbl">Selected Items</div><div class="val" id="invCntPrev">0</div></div>
        </div>

        <div class="form-grid" style="margin-top:10px;">
          <div class="form-field">
            <label>Remarks (Printed on Tax Invoice PDF &amp; Preview)</label>
            <textarea name="Remarks" id="invRemarksInp" rows="2" placeholder="Enter invoice remarks, PO/dispatch notes, warranty or billing remarks..."></textarea>
          </div>
          <div class="form-field">
            <label>Invoice Notes / Internal Reference</label>
            <textarea name="Notes" rows="2" placeholder="Payment terms / bank ref / additional notes..."></textarea>
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="invCancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary" id="invSubmitBtn">Create Invoice in Excel</button>
        </div>
      </form>
    `, true);

    const refreshQrPreview = () => {
      const cid = $("invClientSel").value;
      const cl = d.Clients.find((c) => c.ClientId === cid) || {};
      const invDate = (document.querySelector("#invoiceForm input[name='InvoiceDate']") || {}).value || new Date().toISOString().slice(0, 10);
      const docNo = ($("invNoInp") && $("invNoInp").value.trim()) || "INV/26-27/NEW";
      if ($("invIrnInp") && !$("invIrnInp").value.trim() && window.ProcureLocalEngine) {
        $("invIrnInp").value = window.ProcureLocalEngine.sha256HexSync(`${d.Settings.CompanyGSTIN || ""}|INV|${docNo}|${invDate}`);
      }
      if ($("invAckNo") && !$("invAckNo").value.trim()) {
        $("invAckNo").value = "1126100489" + String((d.Invoices || []).length + 1).padStart(5, "0");
      }
      let sub = 0, tax = 0, firstHsn = "9999", cnt = 0;
      document.querySelectorAll(".inv-item-chk:checked").forEach((chk) => {
        cnt++;
        const oid = chk.dataset.oid;
        const po = d.Procurement.find((x) => x.OrderId === oid);
        if (cnt === 1 && po && po.HSNCode) firstHsn = po.HSNCode;
        const lineSub = Number(chk.dataset.qty) * Number(chk.dataset.rate);
        const gstInp = document.querySelector(`.inv-item-gst[data-oid="${oid}"]`);
        const lineGst = gstInp ? Number(gstInp.value || 0) : 18;
        sub += lineSub;
        tax += lineSub * (lineGst / 100);
      });
      const qrPayload = `${d.Settings.CompanyGSTIN || ""}|${cl.GSTIN || "URP"}|${docNo}|${invDate}|${(sub + tax).toFixed(2)}|${cnt}|${firstHsn}|${($("invIrnInp") || {}).value || ""}`;
      if ($("invQrPreview") && window.ProcureLocalEngine) {
        $("invQrPreview").innerHTML = window.ProcureLocalEngine.renderQrSvg(qrPayload, 88);
      }
    };

    const recalcInvPrev = () => {
      const isIntra = ($("invStateSel").value || "").toLowerCase() === (d.Settings.CompanyState || "").toLowerCase();
      let sub = 0, tax = 0, cnt = 0;
      document.querySelectorAll(".inv-item-chk:checked").forEach((chk) => {
        cnt++;
        const oid = chk.dataset.oid;
        const lineSub = Number(chk.dataset.qty) * Number(chk.dataset.rate);
        const gstInp = document.querySelector(`.inv-item-gst[data-oid="${oid}"]`);
        const lineGst = gstInp ? Number(gstInp.value || 0) : 18;
        const lineTax = lineSub * (lineGst / 100);
        sub += lineSub;
        tax += lineTax;
        const totCell = document.querySelector(`.inv-item-tot[data-oid="${oid}"]`);
        if (totCell) totCell.textContent = money(lineSub + lineTax);
      });
      $("invSubPrev").textContent = money(sub);
      $("invTaxTypePrev").textContent = isIntra ? "CGST+SGST (Item-wise)" : "IGST (Item-wise)";
      $("invTaxPrev").textContent = money(tax);
      $("invGrandPrev").textContent = money(sub + tax);
      $("invCntPrev").textContent = cnt;
      $("invSubmitBtn").disabled = cnt === 0;
      refreshQrPreview();
    };

    const syncInvClient = () => {
      const cid = $("invClientSel").value;
      const cl = d.Clients.find((c) => c.ClientId === cid);
      if (cl) {
        $("invStateSel").value = cl.State || "Maharashtra";
        $("invBillAddr").value = cl.BillToAddress || "";
        $("invShipAddr").value = cl.ShipToAddress || "";
        const due = new Date();
        due.setDate(due.getDate() + Math.max(1, Number(cl.CreditDays || 30)));
        $("invDueDate").value = due.toISOString().slice(0, 10);
      }

      const clientOrders = d.Procurement.filter((p) => p.ClientId === cid);
      const eligible = clientOrders.filter((p) => p.DeliveryStatus === "Delivered" && !invoicedSet.has(p.OrderId));
      const blocked = clientOrders.filter((p) => p.DeliveryStatus !== "Delivered");

      $("invEligibleList").innerHTML = eligible.length === 0
        ? `<div class="text-muted" style="padding:14px;">No un-invoiced <strong>Delivered</strong> items found for this client.</div>`
        : `<table>
            <thead><tr><th style="width:34px;"></th><th>PO Ref</th><th>Material</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST %</th><th class="num">Line Total</th></tr></thead>
            <tbody>
              ${eligible.map((o) => {
                const qty = o.DeliveredQty || o.OrderedQty;
                const gst = o.GSTRate !== undefined ? Number(o.GSTRate) : (d.Settings.DefaultTaxPct || 18);
                const lineTot = qty * o.ClientRate * (1 + gst / 100);
                return `
                <tr>
                  <td><input type="checkbox" class="inv-item-chk" data-oid="${esc(o.OrderId)}" data-qty="${qty}" data-rate="${o.ClientRate}" checked /></td>
                  <td>${esc(o.PONumber)}</td>
                  <td><strong>${esc(o.MaterialName)}</strong><br><span class="badge st-delivered">Delivered</span></td>
                  <td class="num">${qtyFmt(qty)} ${esc(o.Unit)}</td>
                  <td class="num">${money(o.ClientRate)}</td>
                  <td class="num"><input type="number" step="any" min="0" class="inv-item-gst" data-oid="${esc(o.OrderId)}" value="${gst}" style="width:62px;padding:4px;border:1px solid var(--border-strong);border-radius:5px;text-align:right;" /></td>
                  <td class="num"><strong class="inv-item-tot" data-oid="${esc(o.OrderId)}">${money(lineTot)}</strong></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>`;

      $("invBlockedHint").innerHTML = blocked.length > 0
        ? `Excluded (${blocked.length} non-delivered): ` + blocked.map((b) => `${esc(b.OrderId)} [${esc(b.DeliveryStatus)}]`).join(", ")
        : "";

      document.querySelectorAll(".inv-item-chk").forEach((c) => (c.onchange = recalcInvPrev));
      document.querySelectorAll(".inv-item-gst").forEach((g) => (g.oninput = recalcInvPrev));
      recalcInvPrev();
    };

    $("invClientSel").onchange = syncInvClient;
    $("invStateSel").onchange = recalcInvPrev;
    $("invIrnInp").oninput = refreshQrPreview;
    $("invNoInp").oninput = refreshQrPreview;
    $("btnGenIrn").onclick = () => {
      const cid = $("invClientSel").value;
      const docNo = $("invNoInp").value.trim() || ("INV/26-27/" + Date.now().toString().slice(-4));
      const invDate = (document.querySelector("#invoiceForm input[name='InvoiceDate']") || {}).value || new Date().toISOString().slice(0, 10);
      $("invIrnInp").value = window.ProcureLocalEngine.sha256HexSync(`${d.Settings.CompanyGSTIN || ""}|INV|${docNo}|${cid}|${invDate}|${Date.now()}`);
      refreshQrPreview();
    };
    $("btnApplyAllGst").onclick = () => {
      const v = Number($("invTaxPct").value || 0);
      document.querySelectorAll(".inv-item-gst").forEach((g) => (g.value = v));
      recalcInvPrev();
    };
    $("invCancelBtn").onclick = closeModal;
    syncInvClient();

    $("invoiceForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const cl = d.Clients.find((c) => c.ClientId === payload.ClientId);
      payload.BillToName = cl ? cl.Name : "";
      payload.BillToGSTIN = cl ? cl.GSTIN : "";
      payload.ShipToName = cl ? cl.Name + " - Site" : "";
      payload.PaidAmount = Number(payload.PaidAmount || 0);
      payload.Items = [];
      document.querySelectorAll(".inv-item-chk:checked").forEach((chk) => {
        const oid = chk.dataset.oid;
        const gstInp = document.querySelector(`.inv-item-gst[data-oid="${oid}"]`);
        payload.Items.push({ OrderId: oid, TaxPct: gstInp ? Number(gstInp.value || 0) : 18 });
      });
      try {
        state.data = await api("/api/invoices", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        updateSidebarBadges();
        render();
        toast("Tax Invoice generated for Delivered items & saved to Excel!", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function openPaymentModal(inv) {
    if (!inv) return;
    openModal(`Record Payment — ${inv.InvoiceNo}`, `
      <form id="payForm">
        <p style="margin-top:0;">Client: <strong>${esc(inv.ClientName)}</strong> | Grand Total: <strong>${money(inv.GrandTotal)}</strong></p>
        <div class="form-field">
          <label>Total Paid Amount (₹) *</label>
          <input type="number" step="0.01" min="0" max="${inv.GrandTotal}" name="PaidAmount" value="${inv.GrandTotal}" required />
        </div>
        <div class="form-field" style="margin-top:10px;">
          <label>Payment Reference / Notes</label>
          <input name="Notes" value="${esc(inv.Notes)}" placeholder="e.g. NEFT Ref #..." />
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="payCancelBtn">Cancel</button>
          <button type="submit" class="btn btn-success">Update Payment Status</button>
        </div>
      </form>
    `);
    $("payCancelBtn").onclick = closeModal;
    $("payForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        state.data = await api("/api/invoices/payment", {
          method: "POST",
          body: JSON.stringify({
            InvoiceId: inv.InvoiceId,
            PaidAmount: Number(fd.get("PaidAmount") || 0),
            Notes: fd.get("Notes")
          })
        });
        closeModal();
        render();
        toast("Invoice payment updated in Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function previewInvoice(inv) {
    if (!inv) return;
    const s = state.data.Settings;
    const poRefs = Array.from(new Set((inv.Items || []).map((i) => i.PONumber).filter(Boolean))).join(", ") || "-";
    const hsnMap = new Map();
    (inv.Items || []).forEach((it) => {
      const k = `${it.HSNCode || "-"}|${it.TaxPct}`;
      const cur = hsnMap.get(k) || { hsn: it.HSNCode || "-", rate: Number(it.TaxPct || 0), taxable: 0, tax: 0 };
      cur.taxable += Number(it.TaxableValue || 0);
      cur.tax += Number(it.TaxAmount || 0);
      hsnMap.set(k, cur);
    });
    const hsnRows = Array.from(hsnMap.values());
    const isIntra = inv.TaxType === "CGST+SGST";
    if (window.ProcureLocalEngine) window.ProcureLocalEngine.ensureIrnMetadata(inv, s.CompanyGSTIN);
    const qrSvgHtml = window.ProcureLocalEngine
      ? window.ProcureLocalEngine.renderQrSvg(window.ProcureLocalEngine.buildGstQrPayload(inv, s), 78)
      : "";
    const totalTaxAmt = Number(inv.CGSTAmount || 0) + Number(inv.SGSTAmount || 0) + Number(inv.IGSTAmount || 0);

    openModal(`Tax Invoice Preview — ${inv.InvoiceNo}`, `
      <div class="doc-preview">
        <div style="background:#0f172a;color:#fff;padding:7px 12px;display:flex;justify-content:space-between;align-items:center;border-radius:4px 4px 0 0;font-size:12px;">
          <strong>TAX INVOICE</strong>
          <span>ORIGINAL FOR RECIPIENT | GST e-INVOICE</span>
        </div>
        <div style="border:1px solid #94a3b8;padding:10px 12px;display:grid;grid-template-columns:1.25fr 1fr;gap:12px;border-top:none;">
          <div style="display:flex;gap:10px;align-items:flex-start;">
            ${docLogoHtml(s)}
            <div style="font-size:11.5px;">
              <strong style="font-size:13.5px;">${esc(s.CompanyName)}</strong><br>
              ${esc(s.CompanyAddress)}<br>
              <strong>GSTIN/UIN:</strong> ${esc(s.CompanyGSTIN)}<br>
              <strong>State:</strong> ${esc(stateCodeLabel(s.CompanyGSTIN, s.CompanyState))} | Ph: ${esc(s.CompanyPhone)} | ${esc(s.CompanyEmail)}
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11.5px;border-left:1px solid #cbd5e1;padding-left:10px;">
            <div><span class="text-muted">Invoice No.</span><br><strong>${esc(inv.InvoiceNo)}</strong></div>
            <div><span class="text-muted">Invoice Date</span><br><strong>${esc(inv.InvoiceDate)}</strong></div>
            <div><span class="text-muted">Due Date</span><br><strong>${esc(inv.DueDate)}</strong></div>
            <div><span class="text-muted">Buyer PO Ref.</span><br><strong>${esc(poRefs)}</strong></div>
            <div><span class="text-muted">Place of Supply</span><br><strong>${esc(stateCodeLabel("", inv.State))}</strong></div>
            <div><span class="text-muted">Tax Regime</span><br><strong>${esc(inv.TaxType)} (Delivered Only)</strong></div>
          </div>
        </div>
        <div style="border:1px solid #94a3b8;border-top:none;background:#f8fafc;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <div style="font-size:11.5px;min-width:0;">
            <div style="font-size:10px;font-weight:700;color:var(--text-light);text-transform:uppercase;">e-Invoice Details (Govt. IRP Compliance)</div>
            <div style="margin-top:2px;word-break:break-all;"><strong>IRN:</strong> <code style="font-size:11px;">${esc(inv.IRN || "-")}</code></div>
            <div style="margin-top:3px;"><strong>Ack No.:</strong> ${esc(inv.AckNo || "-")} &nbsp;&nbsp;|&nbsp;&nbsp; <strong>Ack Date:</strong> ${esc(inv.AckDate || inv.InvoiceDate)}</div>
            <div style="font-size:10px;color:var(--text-light);margin-top:2px;">QR Payload: Seller GSTIN | Buyer GSTIN | Doc No | Date | Total Value | HSN | IRN</div>
          </div>
          <div style="flex-shrink:0;">${qrSvgHtml}</div>
        </div>
        <div class="doc-parties" style="margin-top:0;gap:0;border:1px solid #94a3b8;border-top:none;">
          <div style="padding:9px 12px;border-right:1px solid #94a3b8;">
            <h4 style="margin:0 0 4px;font-size:10.5px;color:var(--text-light);">BUYER / BILL-TO PARTY</h4>
            <div><strong>${esc(inv.BillToName)}</strong></div>
            <div style="font-size:11.5px;">${esc(inv.BillToAddress)}</div>
            <div style="font-size:11.5px;margin-top:4px;"><strong>GSTIN/UIN:</strong> ${esc(inv.BillToGSTIN || "Unregistered / N/A")}<br><strong>State:</strong> ${esc(stateCodeLabel(inv.BillToGSTIN, inv.State))}</div>
          </div>
          <div style="padding:9px 12px;">
            <h4 style="margin:0 0 4px;font-size:10.5px;color:var(--text-light);">CONSIGNEE / SHIP-TO SITE</h4>
            <div><strong>${esc(inv.ShipToName)}</strong></div>
            <div style="font-size:11.5px;">${esc(inv.ShipToAddress)}</div>
            <div style="font-size:11.5px;margin-top:4px;"><strong>Destination State:</strong> ${esc(stateCodeLabel("", inv.State))}</div>
          </div>
        </div>
        <table style="border:1px solid #94a3b8;border-top:none;">
          <thead><tr><th>#</th><th>Description &amp; PO Ref</th><th>HSN/SAC</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Taxable</th><th class="num">GST%</th><th class="num">Tax Amt</th><th class="num">Total</th></tr></thead>
          <tbody>
            ${(inv.Items || []).map((i, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td><strong>${esc(i.MaterialName)}</strong><br><span class="text-muted" style="font-size:10.5px;">PO: ${esc(i.PONumber)}</span></td>
                <td>${esc(i.HSNCode || "-")}</td>
                <td class="num">${qtyFmt(i.Qty)} ${esc(i.Unit || "Nos")}</td>
                <td class="num">${money(i.SellingRate)}</td>
                <td class="num">${money(i.TaxableValue)}</td>
                <td class="num">${i.TaxPct}%</td>
                <td class="num">${money(i.TaxAmount)}</td>
                <td class="num"><strong>${money(i.LineTotal)}</strong></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        <div style="display:grid;grid-template-columns:1.25fr 1fr;border:1px solid #94a3b8;border-top:none;font-size:12px;">
          <div style="padding:10px 12px;border-right:1px solid #94a3b8;background:#f8fafc;">
            <div style="font-size:10.5px;color:var(--text-light);font-weight:700;">AMOUNT CHARGEABLE (IN WORDS)</div>
            <div style="font-weight:700;margin:2px 0 8px;">${esc(amountInWordsInr(inv.GrandTotal))}</div>
            <div style="border-top:1px solid #cbd5e1;padding-top:6px;">
              <div style="font-size:10.5px;color:var(--text-light);font-weight:700;">COMPANY BANK DETAILS</div>
              <div>Bank: <strong>${esc(s.BankName || "-")}</strong> (${esc(s.BankBranch || "-")})</div>
              <div>A/C No.: <strong>${esc(s.BankAccountNo || "-")}</strong> | IFSC: <strong>${esc(s.BankIFSC || "-")}</strong></div>
              <div style="font-size:11px;color:var(--text-light);">Beneficiary: ${esc(s.CompanyName)}</div>
            </div>
          </div>
          <div style="padding:10px 12px;background:#f8fafc;">
            <div style="display:flex;justify-content:space-between;"><span>Taxable Value:</span><strong>${money(inv.Subtotal)}</strong></div>
            ${isIntra
              ? `<div style="display:flex;justify-content:space-between;"><span>Add: CGST:</span><span>${money(inv.CGSTAmount)}</span></div>
                 <div style="display:flex;justify-content:space-between;"><span>Add: SGST:</span><span>${money(inv.SGSTAmount)}</span></div>`
              : `<div style="display:flex;justify-content:space-between;"><span>Add: IGST:</span><span>${money(inv.IGSTAmount)}</span></div>`}
            <div style="display:flex;justify-content:space-between;"><span>Total Tax Amount:</span><span>${money(totalTaxAmt)}</span></div>
            <hr style="border:none;border-top:1px solid var(--border-strong);margin:6px 0;" />
            <div style="display:flex;justify-content:space-between;font-size:14px;"><strong>Total Invoice Value:</strong><strong>${money(inv.GrandTotal)}</strong></div>
          </div>
        </div>
        ${hsnRows.length > 0 ? `
          <table style="border:1px solid #94a3b8;border-top:none;font-size:11.5px;">
            <thead><tr><th>HSN/SAC</th><th class="num">Taxable Value</th>${isIntra ? `<th class="num">CGST</th><th class="num">SGST</th>` : `<th class="num">IGST</th>`}<th class="num">Total Tax</th></tr></thead>
            <tbody>
              ${hsnRows.map((h) => `<tr>
                <td>${esc(h.hsn)}</td><td class="num">${money(h.taxable)}</td>
                ${isIntra
                  ? `<td class="num">${h.rate / 2}% (${money(h.tax / 2)})</td><td class="num">${h.rate / 2}% (${money(h.tax - h.tax / 2)})</td>`
                  : `<td class="num">${h.rate}% (${money(h.tax)})</td>`}
                <td class="num"><strong>${money(h.tax)}</strong></td>
              </tr>`).join("")}
            </tbody>
          </table>` : ""}
        <div style="display:grid;grid-template-columns:1.35fr 1fr;border:1px solid #94a3b8;border-top:none;font-size:11.5px;">
          <div style="padding:9px 12px;border-right:1px solid #94a3b8;">
            ${inv.Remarks ? `<div style="margin-bottom:6px;padding:5px 8px;background:#eff6ff;border-left:3px solid #2563eb;border-radius:3px;"><strong style="color:#1e3a8a;">INVOICE REMARKS:</strong> <span>${esc(inv.Remarks)}</span></div>` : ""}
            <strong>DECLARATION &amp; TERMS:</strong><br>
            <span class="text-muted">We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct. ${esc(s.InvoiceTerms || "")} ${esc(inv.Notes || "")}</span>
          </div>
          <div style="padding:9px 12px;text-align:right;">
            <strong>For ${esc(s.CompanyName)}</strong><br>
            ${s.SignatureDataUrl ? `<img src="${esc(s.SignatureDataUrl)}" style="max-height:42px;margin:4px 0 2px auto;display:block;" />` : `<div style="height:32px;"></div>`}
            <strong>${esc(s.SignatoryName || "Authorized Signatory")}</strong><br>
            <span class="text-muted">${esc(s.SignatoryTitle || "")}</span>
          </div>
        </div>
      </div>
      <div class="modal-footer no-print">
        <button class="btn btn-primary" id="invPrevPdfBtn">⬇ Download PDF</button>
        <button class="btn btn-secondary" id="invPrevLogoBtn">🖼️ Upload Logo</button>
        <button class="btn btn-secondary" onclick="window.print()">🖨 Print</button>
        <button class="btn btn-ghost" id="invPrevClose">Close</button>
      </div>
    `, true);
    $("invPrevPdfBtn").onclick = () => downloadPdf("invoice", inv.InvoiceId);
    if ($("invPrevLogoBtn")) $("invPrevLogoBtn").onclick = () => openLogoUploadModal(() => previewInvoice(state.data.Invoices.find((x) => x.InvoiceId === inv.InvoiceId)));
    $("invPrevClose").onclick = closeModal;
  }

  // ---------------- CLIENTS & HISTORY ----------------
  function renderClients(el) {
    const q = state.filters.q.trim().toLowerCase();
    const clients = state.data.Clients.filter((c) => {
      if (state.filters.state && c.State !== state.filters.state) return false;
      if (q && ![c.ClientId, c.Name, c.ContactPerson, c.GSTIN, c.State, c.Email].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });

    el.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Client Directory &amp; History (${clients.length})</h3>
            <div class="panel-sub">Click <strong>360° History</strong> on any client to view orders, challans, invoices &amp; profitability</div>
          </div>
          <button class="btn btn-primary btn-sm" id="btnAddClient">+ Add Client</button>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Client Name</th><th>Contact</th><th>GSTIN &amp; State</th><th class="num">Orders</th><th class="num">Total Sales</th><th class="num">Net Profit</th><th class="num">Balance Due</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${clients.map((c) => {
                const orders = state.data.Procurement.filter((p) => p.ClientId === c.ClientId && p.DeliveryStatus !== "Cancelled");
                const sales = orders.reduce((s, o) => s + o.SalesTotal, 0);
                const profit = orders.reduce((s, o) => s + o.ProfitLoss, 0);
                const due = state.data.Invoices.filter((i) => i.ClientId === c.ClientId).reduce((s, i) => s + i.BalanceDue, 0);
                return `
                  <tr>
                    <td><strong>${esc(c.ClientId)}</strong></td>
                    <td><strong>${esc(c.Name)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(c.BillToAddress)}</span></td>
                    <td style="font-size:11.5px;">${esc(c.ContactPerson)}<br><span class="text-muted">${esc(c.Phone)} • ${esc(c.Email)}</span></td>
                    <td style="font-size:11.5px;"><strong>${esc(c.State)}</strong><br><span class="text-muted">${esc(c.GSTIN)}</span></td>
                    <td class="num">${orders.length}</td>
                    <td class="num">${money(sales)}</td>
                    <td class="num ${profit >= 0 ? "text-profit" : "text-loss"}">${money(profit)}</td>
                    <td class="num ${due > 0 ? "text-loss" : ""}">${money(due)}</td>
                    <td>
                      <div style="display:flex;gap:5px;">
                        <button class="btn btn-xs btn-primary btn-cl-hist" data-id="${esc(c.ClientId)}">360° History</button>
                        <button class="btn btn-xs btn-secondary btn-cl-edit" data-id="${esc(c.ClientId)}">Edit</button>
                        <button class="btn btn-xs btn-ghost btn-cl-del" data-id="${esc(c.ClientId)}" style="color:var(--danger);">✕</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${clients.map((c) => {
            const orders = state.data.Procurement.filter((p) => p.ClientId === c.ClientId && p.DeliveryStatus !== "Cancelled");
            const sales = orders.reduce((s, o) => s + o.SalesTotal, 0);
            const profit = orders.reduce((s, o) => s + o.ProfitLoss, 0);
            const due = state.data.Invoices.filter((i) => i.ClientId === c.ClientId).reduce((s, i) => s + i.BalanceDue, 0);
            return `
              <div class="m-card">
                <div class="m-card-top">
                  <div>
                    <div class="m-card-title">${esc(c.Name)}</div>
                    <div class="m-card-sub">${esc(c.ClientId)} • ${esc(c.State)} • ${esc(c.GSTIN || "No GSTIN")}</div>
                  </div>
                </div>
                <div class="m-card-meta">
                  <div><span class="text-muted">Orders:</span> <strong>${orders.length}</strong></div>
                  <div><span class="text-muted">Sales:</span> <strong>${money(sales)}</strong></div>
                  <div class="${profit >= 0 ? "text-profit" : "text-loss"}">Profit: <strong>${money(profit)}</strong></div>
                  <div class="${due > 0 ? "text-loss" : ""}">Due: <strong>${money(due)}</strong></div>
                </div>
                <div class="m-card-actions">
                  <button class="btn btn-sm btn-primary btn-cl-hist" data-id="${esc(c.ClientId)}">360° History</button>
                  <button class="btn btn-sm btn-secondary btn-cl-edit" data-id="${esc(c.ClientId)}">Edit</button>
                  <button class="btn btn-sm btn-ghost btn-cl-del" data-id="${esc(c.ClientId)}" style="color:var(--danger);">Delete</button>
                </div>
              </div>`;
          }).join("")}
        </div>
      </div>
    `;

    $("btnAddClient").onclick = () => openClientModal(null);
    el.querySelectorAll(".btn-cl-hist").forEach((b) => (b.onclick = () => openClientHistoryDrawer(b.dataset.id)));
    el.querySelectorAll(".btn-cl-edit").forEach((b) => (b.onclick = () => openClientModal(state.data.Clients.find((c) => c.ClientId === b.dataset.id))));
    el.querySelectorAll(".btn-cl-del").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete client " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/clients?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          populateFilterSelects();
          render();
          toast("Client deleted.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
  }

  function openClientModal(existing) {
    const c = existing || { Name: "", ContactPerson: "", Phone: "", Email: "", GSTIN: "", State: "Maharashtra", BillToAddress: "", ShipToAddress: "", CreditDays: 30, Notes: "" };
    openModal(existing ? `Edit Client (${c.ClientId})` : "Add New Client", `
      <form id="clientForm">
        <div class="form-grid">
          <div class="form-field"><label>Client Name *</label><input name="Name" value="${esc(c.Name)}" required /></div>
          <div class="form-field"><label>Contact Person</label><input name="ContactPerson" value="${esc(c.ContactPerson)}" /></div>
          <div class="form-field"><label>Phone</label><input name="Phone" value="${esc(c.Phone)}" /></div>
          <div class="form-field"><label>Email</label><input type="email" name="Email" value="${esc(c.Email)}" /></div>
          <div class="form-field"><label>GSTIN</label><input name="GSTIN" value="${esc(c.GSTIN)}" /></div>
          <div class="form-field">
            <label>State *</label>
            <select name="State">
              ${state.data.IndianStates.map((s) => `<option ${c.State === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field full"><label>Bill-To Address</label><textarea name="BillToAddress" rows="2">${esc(c.BillToAddress)}</textarea></div>
          <div class="form-field full"><label>Ship-To Address</label><textarea name="ShipToAddress" rows="2">${esc(c.ShipToAddress)}</textarea></div>
          <div class="form-field"><label>Credit Days</label><input type="number" name="CreditDays" value="${c.CreditDays || 30}" /></div>
          <div class="form-field"><label>Notes</label><input name="Notes" value="${esc(c.Notes)}" /></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="clCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Client to Excel</button>
        </div>
      </form>
    `);
    $("clCancel").onclick = closeModal;
    $("clientForm").onsubmit = async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      if (existing) payload.ClientId = existing.ClientId;
      payload.CreditDays = Number(payload.CreditDays || 30);
      try {
        state.data = await api("/api/clients", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        populateFilterSelects();
        render();
        toast("Client saved to Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function openClientHistoryDrawer(clientId) {
    const c = state.data.Clients.find((x) => x.ClientId === clientId);
    if (!c) return;
    const orders = state.data.Procurement.filter((p) => p.ClientId === clientId);
    const active = orders.filter((p) => p.DeliveryStatus !== "Cancelled");
    const challans = state.data.Challans.filter((ch) => ch.ClientId === clientId);
    const invoices = state.data.Invoices.filter((inv) => inv.ClientId === clientId);
    const sales = active.reduce((s, o) => s + o.SalesTotal, 0);
    const profit = active.reduce((s, o) => s + o.ProfitLoss, 0);
    const margin = sales > 0 ? (profit / sales) * 100 : 0;

    openDrawer(`Client History: ${c.Name}`, `${c.ClientId} • ${c.State} • GSTIN: ${c.GSTIN || "N/A"}`, `
      <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);margin-bottom:14px;">
        <div class="kpi-card"><div class="kpi-label">Orders</div><div class="kpi-value" style="font-size:17px;">${orders.length}</div></div>
        <div class="kpi-card kpi-sales"><div class="kpi-label">Active Sales</div><div class="kpi-value" style="font-size:17px;">${money(sales)}</div></div>
        <div class="kpi-card kpi-profit"><div class="kpi-label">Net Profit</div><div class="kpi-value ${profit >= 0 ? "text-profit" : "text-loss"}" style="font-size:17px;">${money(profit)}</div><div class="kpi-sub">${margin.toFixed(1)}% margin</div></div>
        <div class="kpi-card kpi-invoice"><div class="kpi-label">Balance Due</div><div class="kpi-value" style="font-size:17px;">${money(invoices.reduce((s, i) => s + i.BalanceDue, 0))}</div></div>
      </div>

      <div class="party-box" style="margin-bottom:14px;font-size:12px;">
        <div><strong>Bill-To:</strong> ${esc(c.BillToAddress)}</div>
        <div><strong>Ship-To:</strong> ${esc(c.ShipToAddress)}</div>
        <div><strong>Contact:</strong> ${esc(c.ContactPerson)} (${esc(c.Phone)}) • Credit: ${c.CreditDays} days</div>
      </div>

      <h4 style="margin:12px 0 6px;">Procurement &amp; Delivery History (${orders.length})</h4>
      <table>
        <thead><tr><th>Order</th><th>Date</th><th>Material</th><th>Vendor</th><th class="num">Sales</th><th class="num">P/L</th><th>Status</th></tr></thead>
        <tbody>
          ${orders.map((o) => `<tr>
            <td><strong>${esc(o.OrderId)}</strong></td><td>${esc(o.OrderDate)}</td><td>${esc(o.MaterialName)}</td><td>${esc(o.VendorName)}</td>
            <td class="num">${money(o.SalesTotal)}</td><td class="num ${o.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">${money(o.ProfitLoss)}</td>
            <td><span class="badge ${statusClass(o.DeliveryStatus)}">${esc(o.DeliveryStatus)}</span></td>
          </tr>`).join("") || `<tr><td colspan="7" class="text-muted">No orders yet.</td></tr>`}
        </tbody>
      </table>

      <h4 style="margin:16px 0 6px;">Delivery Challans Issued (${challans.length})</h4>
      <table>
        <thead><tr><th>Challan</th><th>Date</th><th>Ship-To</th><th>Items</th><th>Status</th></tr></thead>
        <tbody>
          ${challans.map((ch) => `<tr>
            <td><strong>${esc(ch.ChallanNo)}</strong></td><td>${esc(ch.ChallanDate)}</td><td>${esc(ch.ShipToName)}</td>
            <td>${(ch.Items || []).length} items</td><td>${esc(ch.Status)}</td>
          </tr>`).join("") || `<tr><td colspan="5" class="text-muted">No challans issued.</td></tr>`}
        </tbody>
      </table>

      <h4 style="margin:16px 0 6px;">Invoices &amp; Payment History (${invoices.length})</h4>
      <table>
        <thead><tr><th>Invoice</th><th>Date</th><th class="num">Grand Total</th><th class="num">Paid</th><th class="num">Due</th><th>Status</th></tr></thead>
        <tbody>
          ${invoices.map((i) => `<tr>
            <td><strong>${esc(i.InvoiceNo)}</strong></td><td>${esc(i.InvoiceDate)}</td>
            <td class="num">${money(i.GrandTotal)}</td><td class="num text-profit">${money(i.PaidAmount)}</td>
            <td class="num">${money(i.BalanceDue)}</td><td><span class="badge ${invStatusClass(i.InvoiceStatus)}">${esc(i.InvoiceStatus)}</span></td>
          </tr>`).join("") || `<tr><td colspan="6" class="text-muted">No invoices raised.</td></tr>`}
        </tbody>
      </table>
    `);
  }

  // ---------------- VENDORS & HISTORY ----------------
  function renderVendors(el) {
    const q = state.filters.q.trim().toLowerCase();
    const vendors = state.data.Vendors.filter((v) => {
      if (state.filters.state && v.State !== state.filters.state) return false;
      if (q && ![v.VendorId, v.Name, v.Category, v.ContactPerson, v.GSTIN, v.State].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });

    el.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Vendor Directory &amp; History (${vendors.length})</h3>
            <div class="panel-sub">Track vendor purchase spend, delivery fulfillment &amp; margin performance</div>
          </div>
          <button class="btn btn-primary btn-sm" id="btnAddVendor">+ Add Vendor</button>
        </div>
        <div class="table-wrap desktop-table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Vendor Name</th><th>Category</th><th>Contact &amp; Terms</th><th>State &amp; GSTIN</th><th class="num">POs</th><th class="num">Delivered</th><th class="num">Purchase Spend</th><th class="num">Profit Gen.</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${vendors.map((v) => {
                const orders = state.data.Procurement.filter((p) => p.VendorId === v.VendorId && p.DeliveryStatus !== "Cancelled");
                const deliv = orders.filter((p) => p.DeliveryStatus === "Delivered").length;
                const spend = orders.reduce((s, o) => s + o.PurchaseTotal, 0);
                const profit = orders.reduce((s, o) => s + o.ProfitLoss, 0);
                return `
                  <tr>
                    <td><strong>${esc(v.VendorId)}</strong></td>
                    <td><strong>${esc(v.Name)}</strong><br><span class="text-muted" style="font-size:11px;">${esc(v.Address)}</span></td>
                    <td>${esc(v.Category)}</td>
                    <td style="font-size:11.5px;">${esc(v.ContactPerson)} • ${esc(v.Phone)}<br><span class="text-muted">${esc(v.PaymentTerms)}</span></td>
                    <td style="font-size:11.5px;"><strong>${esc(v.State)}</strong><br><span class="text-muted">${esc(v.GSTIN)}</span></td>
                    <td class="num">${orders.length}</td>
                    <td class="num">${deliv}</td>
                    <td class="num">${money(spend)}</td>
                    <td class="num ${profit >= 0 ? "text-profit" : "text-loss"}">${money(profit)}</td>
                    <td>
                      <div style="display:flex;gap:5px;">
                        <button class="btn btn-xs btn-primary btn-vn-hist" data-id="${esc(v.VendorId)}">360° History</button>
                        <button class="btn btn-xs btn-secondary btn-vn-edit" data-id="${esc(v.VendorId)}">Edit</button>
                        <button class="btn btn-xs btn-ghost btn-vn-del" data-id="${esc(v.VendorId)}" style="color:var(--danger);">✕</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
        <div class="m-card-list">
          ${vendors.map((v) => {
            const orders = state.data.Procurement.filter((p) => p.VendorId === v.VendorId && p.DeliveryStatus !== "Cancelled");
            const deliv = orders.filter((p) => p.DeliveryStatus === "Delivered").length;
            const spend = orders.reduce((s, o) => s + o.PurchaseTotal, 0);
            const profit = orders.reduce((s, o) => s + o.ProfitLoss, 0);
            return `
              <div class="m-card">
                <div class="m-card-top">
                  <div>
                    <div class="m-card-title">${esc(v.Name)}</div>
                    <div class="m-card-sub">${esc(v.VendorId)} • ${esc(v.Category)} • ${esc(v.State)}</div>
                  </div>
                </div>
                <div class="m-card-meta">
                  <div><span class="text-muted">POs:</span> <strong>${deliv}/${orders.length} deliv</strong></div>
                  <div><span class="text-muted">Spend:</span> <strong>${money(spend)}</strong></div>
                  <div class="${profit >= 0 ? "text-profit" : "text-loss"}">Profit Gen: <strong>${money(profit)}</strong></div>
                  <div><span class="text-muted">Terms:</span> ${esc(v.PaymentTerms)}</div>
                </div>
                <div class="m-card-actions">
                  <button class="btn btn-sm btn-primary btn-vn-hist" data-id="${esc(v.VendorId)}">360° History</button>
                  <button class="btn btn-sm btn-secondary btn-vn-edit" data-id="${esc(v.VendorId)}">Edit</button>
                  <button class="btn btn-sm btn-ghost btn-vn-del" data-id="${esc(v.VendorId)}" style="color:var(--danger);">Delete</button>
                </div>
              </div>`;
          }).join("")}
        </div>
      </div>
    `;

    $("btnAddVendor").onclick = () => openVendorModal(null);
    el.querySelectorAll(".btn-vn-hist").forEach((b) => (b.onclick = () => openVendorHistoryDrawer(b.dataset.id)));
    el.querySelectorAll(".btn-vn-edit").forEach((b) => (b.onclick = () => openVendorModal(state.data.Vendors.find((v) => v.VendorId === b.dataset.id))));
    el.querySelectorAll(".btn-vn-del").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete vendor " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/vendors?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          populateFilterSelects();
          render();
          toast("Vendor deleted.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
  }

  function openVendorModal(existing) {
    const v = existing || { Name: "", Category: "Electricals", ContactPerson: "", Phone: "", Email: "", GSTIN: "", State: "Maharashtra", Address: "", PaymentTerms: "Net 30 Days", Notes: "" };
    openModal(existing ? `Edit Vendor (${v.VendorId})` : "Add New Vendor", `
      <form id="vendorForm">
        <div class="form-grid">
          <div class="form-field"><label>Vendor Name *</label><input name="Name" value="${esc(v.Name)}" required /></div>
          <div class="form-field"><label>Category</label><input name="Category" value="${esc(v.Category)}" /></div>
          <div class="form-field"><label>Contact Person</label><input name="ContactPerson" value="${esc(v.ContactPerson)}" /></div>
          <div class="form-field"><label>Phone</label><input name="Phone" value="${esc(v.Phone)}" /></div>
          <div class="form-field"><label>Email</label><input type="email" name="Email" value="${esc(v.Email)}" /></div>
          <div class="form-field"><label>GSTIN</label><input name="GSTIN" value="${esc(v.GSTIN)}" /></div>
          <div class="form-field">
            <label>State</label>
            <select name="State">
              ${state.data.IndianStates.map((s) => `<option ${v.State === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-field"><label>Payment Terms</label><input name="PaymentTerms" value="${esc(v.PaymentTerms)}" /></div>
          <div class="form-field full"><label>Address</label><textarea name="Address" rows="2">${esc(v.Address)}</textarea></div>
          <div class="form-field full"><label>Notes</label><input name="Notes" value="${esc(v.Notes)}" /></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="vnCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Vendor to Excel</button>
        </div>
      </form>
    `);
    $("vnCancel").onclick = closeModal;
    $("vendorForm").onsubmit = async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      if (existing) payload.VendorId = existing.VendorId;
      try {
        state.data = await api("/api/vendors", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        populateFilterSelects();
        render();
        toast("Vendor saved to Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function openVendorHistoryDrawer(vendorId) {
    const v = state.data.Vendors.find((x) => x.VendorId === vendorId);
    if (!v) return;
    const orders = state.data.Procurement.filter((p) => p.VendorId === vendorId);
    const active = orders.filter((p) => p.DeliveryStatus !== "Cancelled");
    const spend = active.reduce((s, o) => s + o.PurchaseTotal, 0);
    const sales = active.reduce((s, o) => s + o.SalesTotal, 0);
    const profit = sales - spend;
    const deliv = active.filter((o) => o.DeliveryStatus === "Delivered").length;

    openDrawer(`Vendor History: ${v.Name}`, `${v.VendorId} • ${v.Category} • ${v.State} • GSTIN: ${v.GSTIN || "N/A"}`, `
      <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);margin-bottom:14px;">
        <div class="kpi-card"><div class="kpi-label">Total POs</div><div class="kpi-value" style="font-size:17px;">${orders.length}</div></div>
        <div class="kpi-card kpi-purchase"><div class="kpi-label">Purchase Spend</div><div class="kpi-value" style="font-size:17px;">${money(spend)}</div></div>
        <div class="kpi-card kpi-delivery"><div class="kpi-label">Delivered</div><div class="kpi-value" style="font-size:17px;">${deliv} / ${active.length}</div></div>
        <div class="kpi-card kpi-profit"><div class="kpi-label">Profit on Supply</div><div class="kpi-value ${profit >= 0 ? "text-profit" : "text-loss"}" style="font-size:17px;">${money(profit)}</div></div>
      </div>

      <div class="party-box" style="margin-bottom:14px;font-size:12px;">
        <div><strong>Address:</strong> ${esc(v.Address)}</div>
        <div><strong>Contact:</strong> ${esc(v.ContactPerson)} (${esc(v.Phone)}) • <strong>Terms:</strong> ${esc(v.PaymentTerms)}</div>
      </div>

      <h4 style="margin:12px 0 6px;">Material Procurement &amp; Delivery Performance (${orders.length})</h4>
      <table>
        <thead><tr><th>Order</th><th>Date</th><th>Client</th><th>Material</th><th class="num">Vendor Rate</th><th class="num">Purchase</th><th class="num">P/L</th><th>Status</th></tr></thead>
        <tbody>
          ${orders.map((o) => `<tr>
            <td><strong>${esc(o.OrderId)}</strong></td><td>${esc(o.OrderDate)}</td><td>${esc(o.ClientName)}</td><td>${esc(o.MaterialName)}</td>
            <td class="num">${money(o.VendorRate)}</td><td class="num">${money(o.PurchaseTotal)}</td>
            <td class="num ${o.ProfitLoss >= 0 ? "text-profit" : "text-loss"}">${money(o.ProfitLoss)}</td>
            <td><span class="badge ${statusClass(o.DeliveryStatus)}">${esc(o.DeliveryStatus)}</span></td>
          </tr>`).join("") || `<tr><td colspan="8" class="text-muted">No orders yet.</td></tr>`}
        </tbody>
      </table>
    `);
  }

  // ---------------- REPORTS & EXPORTS ----------------
  function renderReports(el) {
    const rows = getFilteredProcurement();
    const sum = computeSummary(rows);
    const s = state.data.Settings;

    const sigPreviewUrl = state.reportSigDataUrl || s.SignatureDataUrl || "";
    const sigName = state.reportSigName || s.SignatoryName || "Authorized Signatory";
    const sigTitle = state.reportSigTitle || s.SignatoryTitle || "";

    const qs = new URLSearchParams({
      clientId: state.filters.clientId,
      vendorId: state.filters.vendorId,
      status: state.filters.status,
      state: state.filters.state,
      from: state.filters.from,
      to: state.filters.to,
      q: state.filters.q
    }).toString();

    const byClient = groupBy(rows.filter((r) => r.DeliveryStatus !== "Cancelled"), (r) => r.ClientName);
    const byVendor = groupBy(rows.filter((r) => r.DeliveryStatus !== "Cancelled"), (r) => r.VendorName);

    el.innerHTML = `
      <div class="banner banner-info">
        <span>Reports reflect your active search &amp; filter criteria (${rows.length} orders, Net P/L: <strong>${money(sum.profit)}</strong>).</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" id="btnExportRepPdf">⬇ Export Profitability PDF</button>
          <button class="btn btn-secondary btn-sm" id="btnExportCsv">⬇ Export Filtered CSV</button>
          <button class="btn btn-success btn-sm" id="btnExportRepXlsx">⬇ Download Master Excel (.xlsx)</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Report Sign-Off: Manual Remarks &amp; Digital Signature</h3>
            <div class="panel-sub">Included directly in the exported Profitability Report PDF</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="form-grid">
            <div class="form-field">
              <label>Manual Remarks / Audit Notes</label>
              <textarea id="repRemarksInp" rows="4" placeholder="Enter management remarks, payment observations, or audit notes for this report...">${esc(state.reportRemarks)}</textarea>
            </div>
            <div>
              <div class="form-grid">
                <div class="form-field">
                  <label>Signatory Name</label>
                  <input id="repSigNameInp" value="${esc(sigName)}" placeholder="Authorized Signatory" />
                </div>
                <div class="form-field">
                  <label>Designation / Title</label>
                  <input id="repSigTitleInp" value="${esc(sigTitle)}" placeholder="Director / Manager" />
                </div>
              </div>
              <div class="form-field" style="margin-top:8px;">
                <label>Digital Signature Image (Upload PNG/JPG)</label>
                <div class="sig-preview-box" id="repSigPreview">
                  ${sigPreviewUrl ? `<img src="${esc(sigPreviewUrl)}" alt="Digital Signature" />` : `<span class="text-muted" style="font-size:12px;">No signature image uploaded</span>`}
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
                  <label class="btn btn-xs btn-primary" style="cursor:pointer;">
                    ⬆ Upload Signature File <input type="file" id="repSigFile" accept="image/*" style="display:none;" />
                  </label>
                  <button type="button" class="btn btn-xs btn-secondary" id="repSigSaveDef">Save as Default</button>
                  <button type="button" class="btn btn-xs btn-ghost" id="repSigClear" style="color:var(--danger);">Clear</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-header"><h3 class="panel-title">Client-Wise Profitability Summary</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Client</th><th class="num">Orders</th><th class="num">Purchase</th><th class="num">Sales</th><th class="num">Profit/Loss</th><th class="num">Margin</th></tr></thead>
              <tbody>
                ${byClient.map((g) => `<tr>
                  <td><strong>${esc(g.key)}</strong></td><td class="num">${g.count}</td>
                  <td class="num">${money(g.purchase)}</td><td class="num">${money(g.sales)}</td>
                  <td class="num ${g.profit >= 0 ? "text-profit" : "text-loss"}">${money(g.profit)}</td>
                  <td class="num">${g.margin.toFixed(2)}%</td>
                </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><h3 class="panel-title">Vendor-Wise Spend &amp; Margin Summary</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Vendor</th><th class="num">Orders</th><th class="num">Purchase</th><th class="num">Sales</th><th class="num">Profit Gen.</th><th class="num">Margin</th></tr></thead>
              <tbody>
                ${byVendor.map((g) => `<tr>
                  <td><strong>${esc(g.key)}</strong></td><td class="num">${g.count}</td>
                  <td class="num">${money(g.purchase)}</td><td class="num">${money(g.sales)}</td>
                  <td class="num ${g.profit >= 0 ? "text-profit" : "text-loss"}">${money(g.profit)}</td>
                  <td class="num">${g.margin.toFixed(2)}%</td>
                </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    $("repRemarksInp").oninput = (e) => { state.reportRemarks = e.target.value; };
    $("repSigNameInp").oninput = (e) => { state.reportSigName = e.target.value; };
    $("repSigTitleInp").oninput = (e) => { state.reportSigTitle = e.target.value; };
    $("repSigFile").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        state.reportSigDataUrl = await resizeImageFileToDataUrl(f, 280, 100);
        render();
        toast("Digital signature uploaded for report.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
    $("repSigClear").onclick = () => {
      state.reportSigDataUrl = "";
      render();
    };
    $("repSigSaveDef").onclick = async () => {
      const nextSettings = {
        ...state.data.Settings,
        SignatureDataUrl: state.reportSigDataUrl || state.data.Settings.SignatureDataUrl || "",
        SignatoryName: $("repSigNameInp").value.trim(),
        SignatoryTitle: $("repSigTitleInp").value.trim()
      };
      try {
        state.data = await api("/api/settings", { method: "POST", body: JSON.stringify(nextSettings) });
        toast("Saved digital signature as company default in Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };

    $("btnExportRepPdf").onclick = () => {
      const payload = {
        clientId: state.filters.clientId,
        vendorId: state.filters.vendorId,
        status: state.filters.status,
        state: state.filters.state,
        from: state.filters.from,
        to: state.filters.to,
        q: state.filters.q,
        remarks: $("repRemarksInp").value,
        signatureDataUrl: state.reportSigDataUrl || s.SignatureDataUrl || "",
        signatoryName: $("repSigNameInp").value,
        signatoryTitle: $("repSigTitleInp").value
      };
      downloadPdf("report", "", qs, payload);
    };
    $("btnExportCsv").onclick = () => exportProcurementCsv(rows);
    $("btnExportRepXlsx").onclick = downloadExcelWorkbook;
  }

  function groupBy(items, keyFn) {
    const map = new Map();
    items.forEach((o) => {
      const k = keyFn(o) || "Unknown";
      const cur = map.get(k) || { key: k, count: 0, purchase: 0, sales: 0, profit: 0, margin: 0 };
      cur.count++;
      cur.purchase += o.PurchaseTotal;
      cur.sales += o.SalesTotal;
      cur.profit += o.ProfitLoss;
      cur.margin = cur.sales > 0 ? (cur.profit / cur.sales) * 100 : 0;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.sales - a.sales);
  }

  function exportProcurementCsv(rows) {
    const headers = ["OrderId", "OrderDate", "PONumber", "ClientName", "VendorName", "MaterialName", "HSNCode", "Unit",
      "OrderedQty", "DeliveredQty", "VendorRate", "ClientRate", "PurchaseTotal", "SalesTotal", "ProfitLoss", "MarginPct", "DeliveryStatus", "State"];
    const lines = [headers.join(",")];
    rows.forEach((r) => {
      lines.push(headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Procurement_Profitability_Report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------------- SETTINGS, LOGO DESIGNER & USERS ----------------
  function renderSettings(el) {
    const s = state.data.Settings;
    const users = state.data.Users || [];
    el.innerHTML = `
      <div class="grid-2">
        <div class="panel">
          <div class="panel-header"><h3 class="panel-title">Billing Entity &amp; Tax Settings (tblSettings)</h3></div>
          <div class="panel-body">
            <form id="settingsForm" class="form-grid">
              <div class="form-field full"><label>Company Name</label><input name="CompanyName" value="${esc(s.CompanyName)}" required /></div>
              <div class="form-field full"><label>Company Address</label><input name="CompanyAddress" value="${esc(s.CompanyAddress)}" /></div>
              <div class="form-field"><label>Company GSTIN</label><input name="CompanyGSTIN" value="${esc(s.CompanyGSTIN)}" /></div>
              <div class="form-field">
                <label>Home State (Used for CGST+SGST vs IGST)</label>
                <select name="CompanyState">
                  ${state.data.IndianStates.map((st) => `<option ${s.CompanyState === st ? "selected" : ""}>${esc(st)}</option>`).join("")}
                </select>
              </div>
              <div class="form-field"><label>Phone</label><input name="CompanyPhone" value="${esc(s.CompanyPhone)}" /></div>
              <div class="form-field"><label>Email</label><input name="CompanyEmail" value="${esc(s.CompanyEmail)}" /></div>
              <div class="form-field"><label>Default GST %</label><input type="number" step="any" name="DefaultTaxPct" value="${s.DefaultTaxPct}" /></div>
              <div class="form-field"><label>Currency Code</label><input name="CurrencySymbol" value="${esc(s.CurrencySymbol)}" /></div>
              <div class="form-field"><label>Bank Name (For Invoices)</label><input name="BankName" value="${esc(s.BankName || "")}" placeholder="e.g. HDFC Bank Ltd." /></div>
              <div class="form-field"><label>Bank Branch</label><input name="BankBranch" value="${esc(s.BankBranch || "")}" placeholder="e.g. Andheri East, Mumbai" /></div>
              <div class="form-field"><label>Bank Account No.</label><input name="BankAccountNo" value="${esc(s.BankAccountNo || "")}" /></div>
              <div class="form-field"><label>Bank IFSC Code</label><input name="BankIFSC" value="${esc(s.BankIFSC || "")}" /></div>
              <div class="form-field full"><label>Invoice Declaration / Standard Terms</label><textarea name="InvoiceTerms" rows="2">${esc(s.InvoiceTerms || "")}</textarea></div>
              <div class="form-field full" style="margin-top:8px;">
                <button type="submit" class="btn btn-primary">Save Company Settings</button>
              </div>
            </form>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><h3 class="panel-title">Logo Redesign &amp; Default Digital Signature</h3></div>
          <div class="panel-body">
            <form id="brandForm" class="form-grid">
              <div class="form-field">
                <label>Logo Monogram (2-3 chars)</label>
                <input name="LogoMonogram" maxlength="3" value="${esc(s.LogoMonogram || "PB")}" />
              </div>
              <div class="form-field">
                <label>Brand Accent Color</label>
                <input type="color" name="LogoColor" value="${esc(s.LogoColor || "#2563eb")}" style="height:38px;padding:3px;" />
              </div>
              <div class="form-field full">
                <label>Brand Tagline</label>
                <input name="LogoTagline" value="${esc(s.LogoTagline || "Procurement & Billing")}" />
              </div>
              <div class="form-field full">
                <label>Custom Logo Image (Web, Mobile &amp; PDFs)</label>
                <div class="logo-preview-box" id="setLogoPreview">
                  ${s.CompanyLogoDataUrl ? `<img src="${esc(s.CompanyLogoDataUrl)}" alt="Company Logo" />` : `<span class="text-muted">Using Monogram (${esc(s.LogoMonogram || "PB")})</span>`}
                </div>
                <div style="display:flex;gap:8px;margin-top:6px;">
                  <label class="btn btn-xs btn-primary" style="cursor:pointer;">
                    ⬆ Upload Logo Image <input type="file" id="setLogoFile" accept="image/*" style="display:none;" />
                  </label>
                  <button type="button" class="btn btn-xs btn-ghost" id="setLogoClear" style="color:var(--danger);">Use Monogram</button>
                </div>
              </div>
              <div class="form-field">
                <label>Default Signatory Name</label>
                <input name="SignatoryName" value="${esc(s.SignatoryName || "Authorized Signatory")}" />
              </div>
              <div class="form-field">
                <label>Default Designation</label>
                <input name="SignatoryTitle" value="${esc(s.SignatoryTitle || "")}" />
              </div>
              <div class="form-field full">
                <label>Default Digital Signature Image</label>
                <div class="sig-preview-box" id="setSigPreview">
                  ${s.SignatureDataUrl ? `<img src="${esc(s.SignatureDataUrl)}" alt="Signature" />` : `<span class="text-muted">No default signature uploaded</span>`}
                </div>
                <div style="display:flex;gap:8px;margin-top:6px;">
                  <label class="btn btn-xs btn-primary" style="cursor:pointer;">
                    ⬆ Upload Signature <input type="file" id="setSigFile" accept="image/*" style="display:none;" />
                  </label>
                  <button type="button" class="btn btn-xs btn-ghost" id="setSigClear" style="color:var(--danger);">Clear</button>
                </div>
              </div>
              <div class="form-field full" style="margin-top:6px;">
                <button type="submit" class="btn btn-success">Apply Logo &amp; Signature Across Web + Mobile</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Login Access &amp; Role Management (Excel tblUsers)</h3>
            <div class="panel-sub">Roles: <strong>Admin</strong> (Full), <strong>Procurement</strong> (Orders/Vendors/Delivery/Challan), <strong>Billing</strong> (Invoices/Clients/Reports), <strong>Dispatch</strong> (Deliveries &amp; Rate-Free Challans)</div>
          </div>
          <button class="btn btn-primary btn-sm" id="btnAddUser">+ Add User</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>ID</th><th>Username</th><th>Full Name</th><th>Role</th><th>Modules</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${users.map((u) => `<tr>
                <td><strong>${esc(u.UserId)}</strong></td>
                <td><code>${esc(u.Username)}</code></td>
                <td>${esc(u.FullName)}</td>
                <td><span class="badge st-ordered">${esc(u.Role)}</span></td>
                <td style="font-size:11.5px;" class="text-muted">${(u.AllowedModules || []).join(", ")}</td>
                <td><span class="badge ${u.IsActive ? "st-delivered" : "st-cancelled"}">${u.IsActive ? "Active" : "Disabled"}</span></td>
                <td>
                  <div style="display:flex;gap:5px;">
                    <button class="btn btn-xs btn-secondary btn-edit-usr" data-id="${esc(u.UserId)}">Edit</button>
                    ${String(u.Username).toLowerCase() !== "admin" ? `<button class="btn btn-xs btn-ghost btn-del-usr" data-id="${esc(u.UserId)}" style="color:var(--danger);">✕</button>` : ""}
                  </div>
                </td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $("settingsForm").onsubmit = async (e) => {
      e.preventDefault();
      const formVals = Object.fromEntries(new FormData(e.target).entries());
      const payload = { ...state.data.Settings, ...formVals, DefaultTaxPct: Number(formVals.DefaultTaxPct || 18) };
      try {
        state.data = await api("/api/settings", { method: "POST", body: JSON.stringify(payload) });
        applyBranding();
        toast("Company settings saved to Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };

    let tempLogo = s.CompanyLogoDataUrl || "";
    let tempSig = s.SignatureDataUrl || "";
    $("setLogoFile").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        tempLogo = await resizeImageFileToDataUrl(f, 220, 220);
        $("setLogoPreview").innerHTML = `<img src="${esc(tempLogo)}" alt="Logo" />`;
        state.data = await api("/api/settings/logo", {
          method: "POST",
          body: JSON.stringify({ CompanyLogoDataUrl: tempLogo })
        });
        applyBranding();
        toast("Company Logo uploaded and reflected in Web, Mobile, Previews & PDFs!", "success");
      } catch (err) { toast(err.message, "error"); }
    };
    $("setLogoClear").onclick = async () => {
      tempLogo = "";
      $("setLogoPreview").innerHTML = `<span class="text-muted">Using Monogram</span>`;
      try {
        state.data = await api("/api/settings/logo", {
          method: "POST",
          body: JSON.stringify({ CompanyLogoDataUrl: "" })
        });
        applyBranding();
        toast("Cleared custom logo (switched to Monogram).", "info");
      } catch (err) { toast(err.message, "error"); }
    };
    $("setSigFile").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        tempSig = await resizeImageFileToDataUrl(f, 280, 100);
        $("setSigPreview").innerHTML = `<img src="${esc(tempSig)}" alt="Signature" />`;
      } catch (err) { toast(err.message, "error"); }
    };
    $("setSigClear").onclick = () => {
      tempSig = "";
      $("setSigPreview").innerHTML = `<span class="text-muted">No default signature uploaded</span>`;
    };
    $("brandForm").onsubmit = async (e) => {
      e.preventDefault();
      const fv = Object.fromEntries(new FormData(e.target).entries());
      const payload = { ...state.data.Settings, ...fv, CompanyLogoDataUrl: tempLogo, SignatureDataUrl: tempSig };
      try {
        state.data = await api("/api/settings", { method: "POST", body: JSON.stringify(payload) });
        applyBranding();
        toast("Logo & digital signature updated across Web + Mobile!", "success");
      } catch (err) { toast(err.message, "error"); }
    };

    $("btnAddUser").onclick = () => openUserModal(null);
    el.querySelectorAll(".btn-edit-usr").forEach((b) => (b.onclick = () => openUserModal(users.find((x) => x.UserId === b.dataset.id))));
    el.querySelectorAll(".btn-del-usr").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete user " + b.dataset.id + "?")) return;
        try {
          state.data = await api("/api/users?id=" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
          render();
          toast("User removed from Excel.", "success");
        } catch (err) { toast(err.message, "error"); }
      };
    });
  }

  function openUserModal(existing) {
    const u = existing || { Username: "", FullName: "", Role: "Procurement", IsActive: true };
    openModal(existing ? `Edit User (${u.Username})` : "Add New User", `
      <form id="userForm" class="form-grid">
        <div class="form-field"><label>Username *</label><input name="Username" value="${esc(u.Username)}" required /></div>
        <div class="form-field"><label>${existing ? "New Password (leave blank to keep)" : "Password *"}</label><input type="password" name="Password" ${existing ? "" : "required"} /></div>
        <div class="form-field full"><label>Full Name *</label><input name="FullName" value="${esc(u.FullName)}" required /></div>
        <div class="form-field">
          <label>Role *</label>
          <select name="Role">
            ${(state.data.UserRoles || ["Admin", "Procurement", "Billing", "Dispatch"]).map((r) => `<option ${u.Role === r ? "selected" : ""}>${esc(r)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label>Account Status</label>
          <select name="IsActive">
            <option value="true" ${u.IsActive !== false ? "selected" : ""}>Active</option>
            <option value="false" ${u.IsActive === false ? "selected" : ""}>Disabled</option>
          </select>
        </div>
        <div class="modal-footer full">
          <button type="button" class="btn btn-secondary" id="usrCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save User to Excel</button>
        </div>
      </form>
    `);
    $("usrCancel").onclick = closeModal;
    $("userForm").onsubmit = async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      if (existing) payload.UserId = existing.UserId;
      payload.IsActive = payload.IsActive === "true";
      try {
        state.data = await api("/api/users", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        render();
        toast("User saved to Excel.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  // ---------------- HELPERS ----------------
  function bindHistoryLinks(el) {
    el.querySelectorAll(".link-client").forEach((a) => {
      a.onclick = (e) => { e.preventDefault(); openClientHistoryDrawer(a.dataset.id); };
    });
    el.querySelectorAll(".link-vendor").forEach((a) => {
      a.onclick = (e) => { e.preventDefault(); openVendorHistoryDrawer(a.dataset.id); };
    });
  }

  function openModal(title, html, wide = false) {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = html;
    $("modalBox").classList.toggle("modal-wide", wide);
    $("modalBackdrop").classList.remove("hidden");
  }
  function closeModal() { $("modalBackdrop").classList.add("hidden"); }

  function openDrawer(title, sub, html) {
    $("drawerTitle").textContent = title;
    $("drawerSub").textContent = sub;
    $("drawerBody").innerHTML = html;
    $("drawerBackdrop").classList.remove("hidden");
  }
  function closeDrawer() { $("drawerBackdrop").classList.add("hidden"); }

  function openServerConfigModal() {
    const cfg = getServerConfig();
    const s = (state.data && state.data.Settings) || {};
    const folderUrl = s.DriveFolderUrl || DRIVE_FOLDER_URL;
    const activeKind = activeBackendKind();
    openModal("🔗 Server & Google Drive Link Configuration", `
      <form id="srvCfgForm" class="form-grid">
        <div class="banner banner-info full">
          <span>
            <strong>Linked Google Drive Folder:</strong>
            <a href="${esc(folderUrl)}" target="_blank" style="color:var(--primary);font-weight:700;">${esc(folderUrl)}</a><br>
            Active Mode: <strong>${esc(activeKind.toUpperCase())}</strong>
          </span>
        </div>
        <div class="form-field full">
          <label>Backend Connection Mode</label>
          <select name="mode" id="srvCfgMode">
            <option value="auto" ${cfg.mode === "auto" ? "selected" : ""}>Auto (Local Excel Server on PC / Cloud or Offline on Mobile)</option>
            <option value="cloud" ${cfg.mode === "cloud" ? "selected" : ""}>Google Apps Script Web App API (Google Drive Synced DB)</option>
            <option value="server" ${cfg.mode === "server" ? "selected" : ""}>Custom / LAN Excel Server URL (e.g. http://192.168.1.250:8765)</option>
            <option value="offline" ${cfg.mode === "offline" ? "selected" : ""}>Offline Device Storage Only</option>
          </select>
        </div>
        <div class="form-field full">
          <label>Google Apps Script Web App URL (from Deploy → Web App /exec)</label>
          <input name="cloudApiUrl" id="srvCfgCloudUrl" value="${esc(cfg.cloudApiUrl || s.CloudApiUrl || "")}" placeholder="https://script.google.com/macros/s/.../exec" />
        </div>
        <div class="form-field full">
          <label>Custom / PC LAN Server URL (used by Android APK &amp; Remote Browsers)</label>
          <input name="remoteServerUrl" id="srvCfgRemoteUrl" value="${esc(cfg.remoteServerUrl || s.RemoteServerUrl || "")}" placeholder="http://192.168.1.250:8765" />
        </div>
        <div class="modal-footer full" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <button type="button" class="btn btn-secondary" id="srvCfgPushCloudBtn">☁ Push Excel DB to Cloud API</button>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-secondary" id="srvCfgCancelBtn">Cancel</button>
            <button type="submit" class="btn btn-success">Save &amp; Connect Server</button>
          </div>
        </div>
      </form>
    `);
    $("srvCfgCancelBtn").onclick = closeModal;
    $("srvCfgPushCloudBtn").onclick = async () => {
      const cUrl = $("srvCfgCloudUrl").value.trim();
      if (!cUrl) { toast("Enter the Google Apps Script Web App /exec URL first.", "error"); return; }
      if (!state.data || !state.user) { toast("Sign in as Admin first to push Excel data.", "error"); return; }
      try {
        let cloudToken = activeBackendKind() === "cloud" ? state.user.Token : "";
        if (!cloudToken) {
          const pw = window.prompt(`Enter Admin password for Google Drive Cloud API (${state.user.Username}):`);
          if (pw === null) return;
          const loginRes = await fetch(cUrl, {
            method: "POST",
            redirect: "follow",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ __method: "POST", __route: "/api/auth/login", __token: "", __body: { Username: state.user.Username, Password: pw } })
          });
          const loginData = await loginRes.json().catch(() => ({}));
          if (loginData.Error || !loginData.Token) throw new Error(loginData.Error || "Cloud login failed.");
          cloudToken = loginData.Token;
        }
        const snapshot = (activeBackendKind() === "local-http")
          ? await api("/api/sync/export")
          : { Settings: state.data.Settings, Users: [], Clients: state.data.Clients, Vendors: state.data.Vendors, Procurement: state.data.Procurement, Challans: state.data.Challans, Invoices: state.data.Invoices };
        const res = await fetch(cUrl, {
          method: "POST",
          redirect: "follow",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ __method: "POST", __route: "/api/sync/import", __token: cloudToken, __body: snapshot })
        });
        const out = await res.json().catch(() => ({}));
        if (out.Error) throw new Error(out.Error);
        toast("Pushed database snapshot cleanly to Google Drive Cloud API!", "success");
      } catch (err) { toast(err.message, "error"); }
    };
    $("srvCfgForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nextCfg = {
        mode: fd.get("mode"),
        cloudApiUrl: fd.get("cloudApiUrl").trim(),
        remoteServerUrl: fd.get("remoteServerUrl").trim().replace(/\/+$/, "")
      };
      saveServerConfig(nextCfg);
      if (state.user && state.user.Role === "Admin" && activeBackendKind() === "local-http") {
        try {
          await api("/api/settings/server", {
            method: "POST",
            body: JSON.stringify({ CloudApiUrl: nextCfg.cloudApiUrl, RemoteServerUrl: nextCfg.remoteServerUrl })
          });
        } catch (err) {}
      }
      closeModal();
      doLogout(false);
      await loadPublicBranding();
      toast("Server connection updated. Please sign in to connect.", "success");
    };
  }

  async function openPhoneConnectModal() {
    let net = { LanMode: false, LanUrls: [], LocalUrl: window.location.origin };
    if (!state.offlineMode && !isStandaloneProtocol()) {
      try { net = await api("/api/network-info"); } catch (e) {}
    }

    const baseOnlineUrl = (net.LanUrls && net.LanUrls[0]) || (window.location.origin + "/");
    const offlineLink = baseOnlineUrl.replace(/\/+$/, "") + "/index.html?offline=1";

    const urlsHtml = (net.LanUrls && net.LanUrls.length > 0)
      ? net.LanUrls.map((u) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#fff;border:1px solid var(--border-strong);border-radius:6px;margin-bottom:6px;">
            <code style="font-size:12.5px;font-weight:700;color:var(--primary);word-break:break-all;">${esc(u)}</code>
            <button class="btn btn-xs btn-primary btn-copy-url" data-url="${esc(u)}">Copy</button>
          </div>`).join("")
      : `<div class="text-muted" style="font-size:12px;">No Wi-Fi LAN interface detected or running in Offline Phone Mode.</div>`;

    openModal("📱 Phone App, Offline Link & Backup", `
      <div class="banner ${net.LanMode ? "banner-success" : "banner-info"}">
        <span>
          ${state.offlineMode
            ? "<strong>Running in Offline Phone Mode:</strong> All data is saved locally on your device and works with zero internet/server."
            : (net.LanMode
              ? "<strong>LAN Mobile Access ENABLED:</strong> Phones on the same Wi-Fi can open the URL below to sync live with Excel!"
              : "<strong>Localhost Mode:</strong> Double-click <code>Start_Mobile_LAN.bat</code> on your PC to allow phones on the same Wi-Fi to connect.")}
        </span>
      </div>

      <div class="party-box" style="margin-bottom:12px;">
        <h4>0. Cloud Drive Server &amp; Android APK Link</h4>
        <div style="font-size:12px;margin-bottom:6px;">
          Drive Folder: <a href="${esc(DRIVE_FOLDER_URL)}" target="_blank" style="color:var(--primary);font-weight:700;">Open Google Drive Project Folder</a>
        </div>
        <button type="button" class="btn btn-sm btn-primary" id="btnOpenSrvFromPhone">🔗 Configure Apps Script / Server URL</button>
      </div>

      <div class="party-box" style="margin-bottom:12px;">
        <h4>1. Direct Offline-Capable Link (Web &amp; Phone Bookmark)</h4>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#fff;border:1px solid var(--border-strong);border-radius:6px;margin-bottom:8px;">
          <a href="./index.html?offline=1" style="font-size:12.5px;font-weight:700;color:#b45309;word-break:break-all;">${esc(offlineLink)}</a>
          <button class="btn btn-xs btn-primary btn-copy-url" data-url="${esc(offlineLink)}">Copy</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button class="btn btn-xs btn-secondary" id="btnToggleOfflineMode">${state.offlineMode ? "🔄 Switch Back to Live Excel Server" : "📴 Switch to Offline Storage Now"}</button>
          <span class="text-muted" style="font-size:11.5px;">Cached by Service Worker for 100% offline use on phones &amp; browsers.</span>
        </div>
      </div>

      <div class="party-box" style="margin-bottom:12px;">
        <h4>2. Open on Android / iPhone (Live Wi-Fi Sync with Excel)</h4>
        ${urlsHtml}
        <div style="font-size:12px;color:var(--text-muted);margin-top:6px;">
          <strong>Android Chrome:</strong> Open URL → Menu (⋮) → <em>Add to Home screen / Install App</em>.<br>
          <strong>iPhone Safari:</strong> Open URL → Share (↑) → <em>Add to Home Screen</em>.
        </div>
        ${state.installPrompt ? `<button class="btn btn-success btn-sm" id="btnTriggerInstall" style="margin-top:8px;">📲 Install App on This Device</button>` : ""}
      </div>

      <div class="party-box">
        <h4>3. Offline Phone Backup &amp; Excel (.xlsx) Export</h4>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-success" id="btnPhoneXlsx">⬇ Export .xlsx Workbook</button>
          <button class="btn btn-sm btn-secondary" id="btnPhoneJsonExp">⬇ Backup JSON</button>
          <label class="btn btn-sm btn-secondary" style="cursor:pointer;">
            ⬆ Restore JSON <input type="file" id="inpPhoneJsonImp" accept=".json,application/json" style="display:none;" />
          </label>
        </div>
      </div>
    `);

    $("btnToggleOfflineMode").onclick = () => {
      state.offlineMode = !state.offlineMode;
      closeModal();
      loadState(false);
      toast(state.offlineMode ? "Switched to Offline Mode." : "Switched to Live Excel Server Mode.", "info");
    };
    if ($("btnOpenSrvFromPhone")) $("btnOpenSrvFromPhone").onclick = openServerConfigModal;

    document.querySelectorAll(".btn-copy-url").forEach((b) => {
      b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.url); toast("Copied URL: " + b.dataset.url, "success"); }
        catch (e) { toast(b.dataset.url, "info"); }
      };
    });
    if ($("btnTriggerInstall")) {
      $("btnTriggerInstall").onclick = async () => {
        state.installPrompt.prompt();
        await state.installPrompt.userChoice;
        state.installPrompt = null;
        closeModal();
      };
    }
    $("btnPhoneXlsx").onclick = downloadExcelWorkbook;
    $("btnPhoneJsonExp").onclick = () => window.ProcureLocalEngine.exportBackupJson();
    $("inpPhoneJsonImp").onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          state.offlineMode = true;
          state.data = window.ProcureLocalEngine.importBackupJson(r.result);
          populateFilterSelects();
          updateSidebarBadges();
          render();
          closeModal();
          toast("Restored phone backup successfully!", "success");
        } catch (err) { toast(err.message, "error"); }
      };
      r.readAsText(f);
    };
  }

  function doLogout(sessionExpired = false) {
    state.user = null;
    state.data = null;
    localStorage.removeItem(SESSION_KEY);
    $("loginPass").value = "";
    if (sessionExpired) {
      $("loginError").textContent = "Session expired or unauthorized. Please sign in again.";
      $("loginError").classList.remove("hidden");
    } else {
      $("loginError").classList.add("hidden");
    }
    applyRoleAccess();
  }

  function openLogoUploadModal(onDone = null) {
    if (!state.data) return;
    const s = state.data.Settings || {};
    let draftLogo = s.CompanyLogoDataUrl || "";
    openModal("🖼️ Upload Company Logo (App, Previews & PDFs)", `
      <form id="quickLogoForm" class="form-grid">
        <div class="form-field full">
          <label>Current Company Logo Preview</label>
          <div class="logo-preview-box" id="qlPreviewBox" style="min-height:84px;">
            ${draftLogo ? `<img src="${esc(draftLogo)}" alt="Company Logo" style="max-height:76px;" />` : `<span class="text-muted">No custom logo uploaded — using Monogram (${esc(s.LogoMonogram || "PB")})</span>`}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
            <label class="btn btn-sm btn-primary" style="cursor:pointer;">
              ⬆ Choose Logo File (PNG / JPG / SVG)
              <input type="file" id="qlFileInp" accept="image/*" style="display:none;" />
            </label>
            <button type="button" class="btn btn-sm btn-ghost" id="qlClearBtn" style="color:var(--danger);">Remove Logo (Use Monogram)</button>
          </div>
        </div>
        <div class="form-field">
          <label>Monogram Fallback (2-3 chars)</label>
          <input name="LogoMonogram" maxlength="3" value="${esc(s.LogoMonogram || "PB")}" />
        </div>
        <div class="form-field">
          <label>Brand Accent Color</label>
          <input type="color" name="LogoColor" value="${esc(s.LogoColor || "#2563eb")}" style="height:38px;padding:3px;" />
        </div>
        <div class="form-field full">
          <label>Brand Tagline</label>
          <input name="LogoTagline" value="${esc(s.LogoTagline || "Procurement & Billing")}" />
        </div>
        <div class="modal-footer full">
          <button type="button" class="btn btn-secondary" id="qlCancelBtn">Cancel</button>
          <button type="submit" class="btn btn-success">Save Logo &amp; Reflect in PDFs</button>
        </div>
      </form>
    `);
    $("qlCancelBtn").onclick = closeModal;
    $("qlFileInp").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        draftLogo = await resizeImageFileToDataUrl(f, 220, 220);
        $("qlPreviewBox").innerHTML = `<img src="${esc(draftLogo)}" alt="Company Logo" style="max-height:76px;" />`;
      } catch (err) { toast(err.message, "error"); }
    };
    $("qlClearBtn").onclick = () => {
      draftLogo = "";
      $("qlPreviewBox").innerHTML = `<span class="text-muted">Using Monogram Fallback</span>`;
    };
    $("quickLogoForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        state.data = await api("/api/settings/logo", {
          method: "POST",
          body: JSON.stringify({
            CompanyLogoDataUrl: draftLogo,
            LogoMonogram: fd.get("LogoMonogram"),
            LogoColor: fd.get("LogoColor"),
            LogoTagline: fd.get("LogoTagline")
          })
        });
        applyBranding();
        closeModal();
        render();
        toast("Company Logo saved! Reflected across Web, Mobile, Previews & PDFs.", "success");
        if (onDone) onDone();
      } catch (err) { toast(err.message, "error"); }
    };
  }

  function openChangePasswordModal() {
    if (!state.user) return;
    openModal("🔑 Change Account Password", `
      <form id="changePassForm" class="form-grid">
        <div class="form-field full">
          <label>Current Password *</label>
          <input type="password" name="CurrentPassword" required autocomplete="current-password" />
        </div>
        <div class="form-field">
          <label>New Password (min 6 chars) *</label>
          <input type="password" name="NewPassword" minlength="6" required autocomplete="new-password" />
        </div>
        <div class="form-field">
          <label>Confirm New Password *</label>
          <input type="password" name="ConfirmPassword" minlength="6" required autocomplete="new-password" />
        </div>
        <div class="modal-footer full">
          <button type="button" class="btn btn-secondary" id="cpCancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Update Password</button>
        </div>
      </form>
    `);
    $("cpCancelBtn").onclick = closeModal;
    $("changePassForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cur = fd.get("CurrentPassword");
      const np = fd.get("NewPassword");
      const cp = fd.get("ConfirmPassword");
      if (np !== cp) { toast("New passwords do not match.", "error"); return; }
      try {
        await api("/api/auth/change-password", {
          method: "POST",
          body: JSON.stringify({ CurrentPassword: cur, NewPassword: np })
        });
        closeModal();
        toast("Password updated securely.", "success");
      } catch (err) { toast(err.message, "error"); }
    };
  }

  // Wire static UI events
  function init() {
    try {
      const savedUser = localStorage.getItem(SESSION_KEY);
      if (savedUser) state.user = JSON.parse(savedUser);
    } catch (e) {}

    if ("serviceWorker" in navigator && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.installPrompt = e;
      if ($("mobileBtnInstall")) $("mobileBtnInstall").style.display = "flex";
    });

    $("loginForm").onsubmit = async (e) => {
      e.preventDefault();
      $("loginError").classList.add("hidden");
      try {
        const user = await api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ Username: $("loginUser").value.trim(), Password: $("loginPass").value })
        });
        state.user = user;
        localStorage.setItem(SESSION_KEY, JSON.stringify(user));
        await loadState(false);
        setView(user.AllowedModules[0] || "dashboard");
        toast(`Welcome, ${user.FullName} (${user.Role})`, "success");
      } catch (err) {
        $("loginError").textContent = err.message;
        $("loginError").classList.remove("hidden");
      }
    };

    if ($("btnLogout")) $("btnLogout").onclick = () => doLogout(false);
    if ($("loginServerBtn")) $("loginServerBtn").onclick = openServerConfigModal;
    if ($("btnChangePassword")) $("btnChangePassword").onclick = openChangePasswordModal;
    if ($("mobileTopLogout")) $("mobileTopLogout").onclick = () => doLogout(false);
    if ($("mobileBtnLogout")) $("mobileBtnLogout").onclick = () => { $("mobileMoreBackdrop").classList.add("hidden"); doLogout(false); };
    if ($("mobileBtnPass")) $("mobileBtnPass").onclick = () => { $("mobileMoreBackdrop").classList.add("hidden"); openChangePasswordModal(); };

    document.querySelectorAll(".nav-item").forEach((b) => {
      b.onclick = () => setView(b.dataset.view);
    });
    document.querySelectorAll(".m-nav-btn[data-view]").forEach((b) => {
      b.onclick = () => setView(b.dataset.view);
    });

    const closeMore = () => $("mobileMoreBackdrop").classList.add("hidden");
    if ($("btnMobileMore")) $("btnMobileMore").onclick = () => $("mobileMoreBackdrop").classList.remove("hidden");
    if ($("mobileMoreClose")) $("mobileMoreClose").onclick = closeMore;
    if ($("mobileMoreBackdrop")) $("mobileMoreBackdrop").onclick = (e) => { if (e.target === $("mobileMoreBackdrop")) closeMore(); };
    document.querySelectorAll(".sheet-tile[data-view]").forEach((t) => {
      t.onclick = () => { closeMore(); setView(t.dataset.view); };
    });
    if ($("mobileBtnExcel")) $("mobileBtnExcel").onclick = () => { closeMore(); downloadExcelWorkbook(); };
    if ($("mobileBtnPhone")) $("mobileBtnPhone").onclick = () => { closeMore(); openPhoneConnectModal(); };
    if ($("mobileBtnInstall")) $("mobileBtnInstall").onclick = async () => {
      closeMore();
      if (state.installPrompt) { state.installPrompt.prompt(); await state.installPrompt.userChoice; state.installPrompt = null; }
    };
    if ($("btnToggleFilters")) $("btnToggleFilters").onclick = () => $("globalFilterBar").classList.toggle("mobile-open");
    if ($("btnPhoneConnect")) $("btnPhoneConnect").onclick = openPhoneConnectModal;

    $("modalClose").onclick = closeModal;
    $("modalBackdrop").onclick = (e) => { if (e.target === $("modalBackdrop")) closeModal(); };
    $("drawerClose").onclick = closeDrawer;
    $("drawerBackdrop").onclick = (e) => { if (e.target === $("drawerBackdrop")) closeDrawer(); };

    $("globalSearch").oninput = (e) => { state.filters.q = e.target.value; render(); };
    $("fltClient").onchange = (e) => { state.filters.clientId = e.target.value; render(); };
    $("fltVendor").onchange = (e) => { state.filters.vendorId = e.target.value; render(); };
    $("fltStatus").onchange = (e) => { state.filters.status = e.target.value; render(); };
    $("fltState").onchange = (e) => { state.filters.state = e.target.value; render(); };
    $("fltFrom").onchange = (e) => { state.filters.from = e.target.value; render(); };
    $("fltTo").onchange = (e) => { state.filters.to = e.target.value; render(); };

    $("btnClearFilters").onclick = () => {
      state.filters = { q: "", clientId: "", vendorId: "", status: "", state: "", from: "", to: "", plMode: "all" };
      $("globalSearch").value = "";
      $("fltClient").value = "";
      $("fltVendor").value = "";
      $("fltStatus").value = "";
      $("fltState").value = "";
      $("fltFrom").value = "";
      $("fltTo").value = "";
      render();
    };

    if ($("btnQuickNewPO")) $("btnQuickNewPO").onclick = () => {
      if (state.data) openProcurementModal(null);
    };
    if ($("btnQuickLogo")) $("btnQuickLogo").onclick = () => openLogoUploadModal();
    if ($("mobileBtnLogo")) $("mobileBtnLogo").onclick = () => { closeMore(); openLogoUploadModal(); };
    if ($("sidebarBrandLogo")) $("sidebarBrandLogo").onclick = () => {
      if (state.data && (canAccess("procurement") || canAccess("invoices") || canAccess("settings"))) openLogoUploadModal();
    };
    $("btnReloadExcel").onclick = () => loadState(true);
    $("btnDownloadExcel").onclick = downloadExcelWorkbook;

    loadState(false);
  }

  init();
})();
