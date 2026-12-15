/**
 * ProcureBill — Google Apps Script Cloud Backend (Linked to Google Drive Folder)
 * Drive Folder: https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp
 * Stores ProcureBill_Cloud_DB.json in the Drive folder's data/ subfolder with ScriptLock concurrency control.
 */

var DRIVE_FOLDER_ID = "1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp";
var DRIVE_FOLDER_URL = "https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp";
var DRIVE_XLSX_FILE_ID = "12EwNKP4UwiwRMQXMeXjMaj9BhM_eJQKT";
var CLOUD_DB_FILENAME = "ProcureBill_Cloud_DB.json";

var DELIVERY_STATUSES = [
  "Pending PO",
  "Ordered",
  "Will Deliver Today",
  "Partially Delivered",
  "Delivered",
  "On Hold",
  "Cancelled"
];

var INVOICE_STATUSES = ["Unpaid", "Partial", "Paid", "Overdue"];
var USER_ROLES = ["Admin", "Procurement", "Billing", "Dispatch"];
var INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
  "Uttarakhand", "West Bengal", "Chandigarh", "Puducherry"
];

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function errOut(code, msg) {
  return jsonOut({ Error: msg, StatusCode: code });
}

function doGet(e) {
  var params = (e && e.parameter) || {};
  var route = String(params.route || "/api/health").toLowerCase();
  var token = String(params.token || "");
  return handleApi("GET", route, params, {}, token);
}

function doPost(e) {
  var params = (e && e.parameter) || {};
  var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
  var envelope = {};
  try {
    envelope = JSON.parse(raw);
  } catch (ex) {
    return errOut(400, "Invalid JSON body.");
  }
  var method = String(envelope.__method || params.method || "POST").toUpperCase();
  var route = String(envelope.__route || params.route || "").toLowerCase();
  var token = String(envelope.__token || params.token || "");
  var body = (envelope.__body !== undefined) ? envelope.__body : envelope;
  return handleApi(method, route, params, body, token);
}

function getAllowedModules(role) {
  switch (String(role || "").trim().toLowerCase()) {
    case "procurement": return ["dashboard", "procurement", "deliveries", "challans", "vendors", "reports"];
    case "billing": return ["dashboard", "invoices", "challans", "clients", "reports"];
    case "dispatch": return ["deliveries", "challans"];
    default: return ["dashboard", "procurement", "deliveries", "challans", "invoices", "clients", "vendors", "reports", "settings"];
  }
}

function hasRole(role, allowed) {
  var r = String(role || "").trim().toLowerCase();
  for (var i = 0; i < allowed.length; i++) {
    if (allowed[i].toLowerCase() === r) return true;
  }
  return false;
}

function getAuthSecret() {
  var props = PropertiesService.getScriptProperties();
  var sec = props.getProperty("PROCUREBILL_AUTH_SECRET");
  if (!sec) {
    sec = Utilities.getUuid() + "-" + Utilities.getUuid();
    props.setProperty("PROCUREBILL_AUTH_SECRET", sec);
  }
  return sec;
}

function toHex(bytes) {
  var hex = [];
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] < 0) ? bytes[i] + 256 : bytes[i];
    hex.push(("0" + v.toString(16)).slice(-2));
  }
  return hex.join("");
}

function sha256Hex(str) {
  return toHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str || ""), Utilities.Charset.UTF_8));
}

function hashPassword(pw) {
  var salt = Utilities.getUuid().replace(/-/g, "").slice(0, 16);
  return "sha256$" + salt + "$" + sha256Hex(salt + ":" + String(pw || ""));
}

function verifyPassword(stored, provided) {
  if (!stored || provided === null || provided === undefined) return false;
  var s = String(stored);
  if (s.indexOf("sha256$") === 0) {
    var parts = s.split("$");
    if (parts.length !== 3) return false;
    return sha256Hex(parts[1] + ":" + String(provided)) === parts[2].toLowerCase();
  }
  return s === String(provided);
}

function b64UrlEncode(str) {
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(str).getBytes()).replace(/=+$/, "");
}

function b64UrlDecode(b64) {
  var s = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4 !== 0) s += "=";
  return Utilities.newBlob(Utilities.base64Decode(s)).getDataAsString();
}

function createToken(usr) {
  var exp = Math.floor(Date.now() / 1000) + (720 * 60);
  var payload = [usr.UserId, usr.Username, usr.Role, exp].join("|");
  var pB64 = b64UrlEncode(payload);
  var sigBytes = Utilities.computeHmacSha256Signature(pB64, getAuthSecret());
  var sigB64 = Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, "");
  return pB64 + "." + sigB64;
}

function validateToken(token, db) {
  if (!token) return null;
  var dot = token.indexOf(".");
  if (dot <= 0) return null;
  var pB64 = token.slice(0, dot);
  var sigB64 = token.slice(dot + 1);
  var expectedSig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(pB64, getAuthSecret())).replace(/=+$/, "");
  if (sigB64 !== expectedSig) return null;
  var parts = b64UrlDecode(pB64).split("|");
  if (parts.length !== 4) return null;
  var exp = parseInt(parts[3], 10);
  if (isNaN(exp) || Math.floor(Date.now() / 1000) > exp) return null;
  var users = db.Users || [];
  for (var i = 0; i < users.length; i++) {
    if (users[i].UserId === parts[0] && users[i].IsActive !== false) return users[i];
  }
  return null;
}

function getDataFolder() {
  var rootFolder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  var it = rootFolder.getFoldersByName("data");
  return it.hasNext() ? it.next() : rootFolder;
}

function loadDb() {
  var dataFolder = getDataFolder();
  var files = dataFolder.getFilesByName(CLOUD_DB_FILENAME);
  if (files.hasNext()) {
    var content = files.next().getBlob().getDataAsString("UTF-8");
    return JSON.parse(content);
  }
  var seeded = createSeedDb();
  saveDb(seeded);
  return seeded;
}

function saveDb(db) {
  var dataFolder = getDataFolder();
  var files = dataFolder.getFilesByName(CLOUD_DB_FILENAME);
  var jsonStr = JSON.stringify(db, null, 2);
  if (files.hasNext()) {
    files.next().setContent(jsonStr);
  } else {
    dataFolder.createFile(CLOUD_DB_FILENAME, jsonStr, MimeType.PLAIN_TEXT);
  }
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function recalcProcurement(p) {
  p.OrderedQty = Number(p.OrderedQty || 0);
  p.DeliveredQty = Number(p.DeliveredQty || 0);
  p.VendorRate = Number(p.VendorRate || 0);
  p.ClientRate = Number(p.ClientRate || 0);
  p.GSTRate = Number(p.GSTRate === undefined ? 18 : p.GSTRate);
  p.PurchaseTotal = round2(p.OrderedQty * p.VendorRate);
  p.SalesTotal = round2(p.OrderedQty * p.ClientRate);
  p.ProfitLoss = round2(p.SalesTotal - p.PurchaseTotal);
  p.MarginPct = p.SalesTotal > 0 ? round2((p.ProfitLoss / p.SalesTotal) * 100) : 0;
}

function recalcInvoice(inv, companyState) {
  var isIntra = String(inv.State || "").trim().toLowerCase() === String(companyState || "").trim().toLowerCase();
  inv.TaxType = isIntra ? "CGST+SGST" : "IGST";
  var sub = 0, cgst = 0, sgst = 0, igst = 0;
  var items = inv.Items || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    it.Qty = Number(it.Qty || 0);
    it.SellingRate = Number(it.SellingRate || 0);
    it.TaxPct = Number(it.TaxPct || 0);
    it.TaxableValue = round2(it.Qty * it.SellingRate);
    it.TaxAmount = round2(it.TaxableValue * (it.TaxPct / 100));
    it.LineTotal = round2(it.TaxableValue + it.TaxAmount);
    sub += it.TaxableValue;
    if (isIntra) {
      var half = round2(it.TaxAmount / 2);
      cgst += half;
      sgst += round2(it.TaxAmount - half);
    } else {
      igst += it.TaxAmount;
    }
  }
  inv.Subtotal = round2(sub);
  inv.CGSTAmount = round2(cgst);
  inv.SGSTAmount = round2(sgst);
  inv.IGSTAmount = round2(igst);
  inv.GrandTotal = round2(inv.Subtotal + inv.CGSTAmount + inv.SGSTAmount + inv.IGSTAmount);
  inv.PaidAmount = Number(inv.PaidAmount || 0);
  inv.BalanceDue = Math.max(0, round2(inv.GrandTotal - inv.PaidAmount));
  inv.InvoiceStatus = inv.PaidAmount >= inv.GrandTotal ? "Paid" : (inv.PaidAmount > 0 ? "Partial" : "Unpaid");
}

function ensureIrnMetadata(inv, sellerGstin) {
  if (!inv.IRN) {
    inv.IRN = sha256Hex((sellerGstin || "") + "|" + (inv.InvoiceNo || inv.InvoiceId || "") + "|" + (inv.InvoiceDate || "") + "|eInvoice");
  }
  if (!inv.AckNo) {
    var num = String(inv.InvoiceId || "1").replace(/\D/g, "") || "1";
    inv.AckNo = "1126100489" + ("00000" + num).slice(-5);
  }
  if (!inv.AckDate) inv.AckDate = inv.InvoiceDate || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
}

function nextId(arr, field, prefix, digits) {
  var max = 0;
  for (var i = 0; i < (arr || []).length; i++) {
    var id = String(arr[i][field] || "");
    if (id.indexOf(prefix) === 0) {
      var n = parseInt(id.slice(prefix.length), 10);
      if (!isNaN(n) && n > max) max = n;
    }
  }
  var s = String(max + 1);
  while (s.length < digits) s = "0" + s;
  return prefix + s;
}

function createSeedDb() {
  var db = {
    Settings: {
      CompanyName: "Apex Industrial Supply & Logistics Pvt. Ltd.",
      CompanyAddress: "Plot 42, MIDC Industrial Area, Andheri East, Mumbai - 400093",
      CompanyGSTIN: "27AABCA9081K1Z5",
      CompanyState: "Maharashtra",
      CompanyPhone: "+91 22 4890 3210",
      CompanyEmail: "billing@apexsupply.in",
      DefaultTaxPct: 18,
      CurrencySymbol: "INR",
      LogoMonogram: "PB",
      LogoColor: "#2563eb",
      LogoTagline: "Procurement & Billing",
      CompanyLogoDataUrl: "",
      SignatureDataUrl: "",
      SignatoryName: "Authorized Signatory",
      SignatoryTitle: "Procurement & Finance Head",
      BankName: "HDFC Bank Ltd.",
      BankAccountNo: "50200048192034",
      BankIFSC: "HDFC0000142",
      BankBranch: "Andheri East, Mumbai",
      InvoiceTerms: "1. Goods once sold will not be taken back. 2. Payment due as per credit terms. 3. Subject to home state jurisdiction.",
      DriveFolderId: DRIVE_FOLDER_ID,
      DriveFolderUrl: DRIVE_FOLDER_URL,
      DriveDbFileId: DRIVE_XLSX_FILE_ID,
      CloudApiUrl: "",
      RemoteServerUrl: ""
    },
    Users: [
      { UserId: "USR-001", Username: "admin", Password: "sha256$a9f4c21e88b03d12$2ccbd15ef692c5568608d6de9999317db3f10ca4fabe0cdf1511e16a62ba0674", FullName: "System Administrator", Role: "Admin", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-002", Username: "procure", Password: "sha256$b71d0e449c2a65f1$5e28bea83755005fe1f9a7ff0270aae1b7297b88ff91244b9ae540f5fb27f13c", FullName: "Procurement Manager", Role: "Procurement", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-003", Username: "billing", Password: "sha256$c38a72f10e549b08$3f573b8446eb4f09547f6344a97d711827960c31d691d6eaaf3b8cc6c4061392", FullName: "Billing & Accounts", Role: "Billing", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-004", Username: "dispatch", Password: "sha256$d5e19a3371bc042f$93e1b722943f4eb1c4c4c1e53c8ff426ba72c2e83bb0afa75eb32d2694c5e7f7", FullName: "Dispatch & Delivery Staff", Role: "Dispatch", IsActive: true, CreatedAt: "2026-11-01" }
    ],
    Clients: [
      { ClientId: "CL-001", Name: "Sahyadri Heavy Engineering Ltd.", ContactPerson: "Rajesh Kulkarni", Phone: "+91 98201 44512", Email: "procurement@sahyadrieng.in", GSTIN: "27AAACS4421M1Z8", State: "Maharashtra", BillToAddress: "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083", ShipToAddress: "Gate 3, Chakan MIDC Phase II, Pune - 410501", CreditDays: 30, Notes: "Priority client", CreatedAt: "2026-11-01" },
      { ClientId: "CL-002", Name: "Narmada Petrochem & Infra Pvt. Ltd.", ContactPerson: "Meera Patel", Phone: "+91 98795 22108", Email: "accounts@narmadapetro.com", GSTIN: "24AABCN8890D1Z2", State: "Gujarat", BillToAddress: "402 Titanium Square, S.G. Highway, Ahmedabad - 380054", ShipToAddress: "Dahej SEZ Plot 18, Bharuch, Gujarat - 392130", CreditDays: 45, Notes: "Rate-free challans", CreatedAt: "2026-11-04" }
    ],
    Vendors: [
      { VendorId: "VN-001", Name: "Bharat Switchgear & Cables Co.", Category: "Electricals", ContactPerson: "Suresh Nair", Phone: "+91 98220 31900", Email: "sales@bharatswitchgear.in", GSTIN: "27AAACB7712H1Z1", State: "Maharashtra", Address: "Unit 14, Rabale MIDC, Navi Mumbai - 400701", PaymentTerms: "Net 15 Days", Notes: "Switchgear", CreatedAt: "2026-10-20" },
      { VendorId: "VN-002", Name: "Kalyani Steel & Alloy Tubes", Category: "Steel & Pipes", ContactPerson: "Amitabh Deshmukh", Phone: "+91 97650 88214", Email: "dispatch@kalyanitubes.com", GSTIN: "27AAACK9941B1Z7", State: "Maharashtra", Address: "Plot 9, Bhosari Industrial Estate, Pune - 411026", PaymentTerms: "50% Advance", Notes: "SS & MS pipes", CreatedAt: "2026-10-24" }
    ],
    Procurement: [
      { OrderId: "PO-0001", OrderDate: "2026-11-18", PONumber: "PO/26-27/101", ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", VendorId: "VN-001", VendorName: "Bharat Switchgear & Cables Co.", ItemCode: "EL-440", MaterialName: "4-Core Armoured Copper Cable 95 sqmm", Category: "Electricals", HSNCode: "8544", Unit: "Mtr", OrderedQty: 500, DeliveredQty: 500, VendorRate: 680, ClientRate: 845, GSTRate: 18, DeliveryStatus: "Delivered", ExpectedDeliveryDate: "2026-11-25", ActualDeliveryDate: "2026-11-24", State: "Maharashtra", Notes: "Delivered to Chakan plant." }
    ],
    Challans: [],
    Invoices: []
  };
  for (var i = 0; i < db.Procurement.length; i++) recalcProcurement(db.Procurement[i]);
  return db;
}

function buildPayload(db, role) {
  var isAdmin = String(role || "").toLowerCase() === "admin";
  var hideFinancials = String(role || "").toLowerCase() === "dispatch";
  var invoicedMap = {};
  if (!hideFinancials) {
    (db.Invoices || []).forEach(function (inv) {
      (inv.Items || []).forEach(function (it) { invoicedMap[it.OrderId] = true; });
    });
  }
  var invoicedIds = Object.keys(invoicedMap);
  var active = (db.Procurement || []).filter(function (p) { return p.DeliveryStatus !== "Cancelled"; });
  var totalPurchase = hideFinancials ? 0 : active.reduce(function (s, p) { return s + Number(p.PurchaseTotal || 0); }, 0);
  var totalSales = hideFinancials ? 0 : active.reduce(function (s, p) { return s + Number(p.SalesTotal || 0); }, 0);
  var netProfit = hideFinancials ? 0 : round2(totalSales - totalPurchase);
  var marginPct = (!hideFinancials && totalSales > 0) ? round2((netProfit / totalSales) * 100) : 0;

  var deliveryCounts = {}, deliveryValues = {};
  DELIVERY_STATUSES.forEach(function (st) {
    var m = (db.Procurement || []).filter(function (p) { return p.DeliveryStatus === st; });
    deliveryCounts[st] = m.length;
    deliveryValues[st] = hideFinancials ? 0 : m.reduce(function (s, x) { return s + Number(x.SalesTotal || 0); }, 0);
  });

  var invCounts = {}, invValues = {};
  INVOICE_STATUSES.forEach(function (st) {
    var m = hideFinancials ? [] : (db.Invoices || []).filter(function (i) { return i.InvoiceStatus === st; });
    invCounts[st] = m.length;
    invValues[st] = m.reduce(function (s, x) { return s + Number(x.GrandTotal || 0); }, 0);
  });

  var ready = hideFinancials ? [] : (db.Procurement || []).filter(function (p) {
    return p.DeliveryStatus === "Delivered" && !invoicedMap[p.OrderId];
  });

  var procRows = hideFinancials
    ? (db.Procurement || []).map(function (p) {
        return {
          OrderId: p.OrderId, OrderDate: p.OrderDate, PONumber: p.PONumber, ClientId: p.ClientId,
          ClientName: p.ClientName, VendorId: p.VendorId, VendorName: p.VendorName, ItemCode: p.ItemCode,
          MaterialName: p.MaterialName, Category: p.Category, HSNCode: p.HSNCode, Unit: p.Unit,
          OrderedQty: p.OrderedQty, DeliveredQty: p.DeliveredQty, DeliveryStatus: p.DeliveryStatus,
          ExpectedDeliveryDate: p.ExpectedDeliveryDate, ActualDeliveryDate: p.ActualDeliveryDate,
          State: p.State, Notes: p.Notes, VendorRate: 0, ClientRate: 0, GSTRate: 0,
          PurchaseTotal: 0, SalesTotal: 0, ProfitLoss: 0, MarginPct: 0
        };
      })
    : (db.Procurement || []);

  return {
    Mode: "Google Drive Cloud API",
    ExcelPath: isAdmin ? ("Google Drive Folder (" + DRIVE_FOLDER_ID + ") / " + CLOUD_DB_FILENAME) : "",
    DriveFolderUrl: DRIVE_FOLDER_URL,
    DeliveryStatuses: DELIVERY_STATUSES,
    InvoiceStatuses: INVOICE_STATUSES,
    UserRoles: USER_ROLES,
    IndianStates: INDIAN_STATES,
    InvoicedOrderIds: invoicedIds,
    Settings: db.Settings,
    Users: isAdmin ? (db.Users || []).map(function (u) {
      return {
        UserId: u.UserId, Username: u.Username, FullName: u.FullName,
        Role: u.Role, IsActive: u.IsActive !== false, CreatedAt: u.CreatedAt,
        AllowedModules: getAllowedModules(u.Role)
      };
    }) : [],
    Clients: db.Clients || [],
    Vendors: hideFinancials ? [] : (db.Vendors || []),
    Procurement: procRows,
    Challans: db.Challans || [],
    Invoices: hideFinancials ? [] : (db.Invoices || []),
    KPIs: {
      TotalPurchase: totalPurchase, TotalSales: totalSales, NetProfit: netProfit, MarginPct: marginPct,
      ActiveOrders: active.length, CancelledOrders: (db.Procurement || []).length - active.length,
      LossOrdersCount: hideFinancials ? 0 : active.filter(function (p) { return p.ProfitLoss < 0; }).length,
      DeliveryCounts: deliveryCounts, DeliveryValues: deliveryValues,
      TotalInvoiced: hideFinancials ? 0 : (db.Invoices || []).reduce(function (s, i) { return s + Number(i.GrandTotal || 0); }, 0),
      TotalPaid: hideFinancials ? 0 : (db.Invoices || []).reduce(function (s, i) { return s + Number(i.PaidAmount || 0); }, 0),
      TotalBalanceDue: hideFinancials ? 0 : (db.Invoices || []).reduce(function (s, i) { return s + Number(i.BalanceDue || 0); }, 0),
      ReadyToInvoiceCount: ready.length,
      ReadyToInvoiceValue: ready.reduce(function (s, r) { return s + Number(r.SalesTotal || 0); }, 0),
      InvoiceCounts: invCounts, InvoiceValues: invValues,
      TotalChallans: (db.Challans || []).length
    }
  };
}

function handleApi(method, route, query, body, token) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var db = loadDb();

    if (route === "/api/health") {
      return jsonOut({ Ok: true, Service: "ProcureBill Apps Script Drive API", DriveFolderId: DRIVE_FOLDER_ID });
    }

    if (method === "GET" && route === "/api/public-branding") {
      return jsonOut({
        CompanyName: db.Settings.CompanyName,
        LogoMonogram: db.Settings.LogoMonogram,
        LogoColor: db.Settings.LogoColor,
        LogoTagline: db.Settings.LogoTagline,
        CompanyLogoDataUrl: db.Settings.CompanyLogoDataUrl,
        DriveFolderUrl: DRIVE_FOLDER_URL
      });
    }

    if (method === "POST" && route === "/api/auth/login") {
      var uname = String(body.Username || "").trim().toLowerCase();
      var usr = null;
      for (var i = 0; i < (db.Users || []).length; i++) {
        var cand = db.Users[i];
        if (String(cand.Username || "").toLowerCase() === uname && verifyPassword(cand.Password, body.Password || "")) {
          usr = cand;
          break;
        }
      }
      if (!usr) return errOut(401, "Invalid username or password.");
      if (usr.IsActive === false) return errOut(403, "This user account is disabled.");
      return jsonOut({
        UserId: usr.UserId, Username: usr.Username, FullName: usr.FullName,
        Role: usr.Role, AllowedModules: getAllowedModules(usr.Role), Token: createToken(usr)
      });
    }

    var authUser = validateToken(token, db);
    if (!authUser) return errOut(401, "Authentication required. Please sign in.");
    var role = authUser.Role || "Dispatch";

    if (method === "POST" && route === "/api/auth/change-password") {
      if (!body.NewPassword || String(body.NewPassword).length < 6) return errOut(400, "New password must be at least 6 characters.");
      if (!verifyPassword(authUser.Password, body.CurrentPassword || "")) return errOut(400, "Current password is incorrect.");
      authUser.Password = hashPassword(body.NewPassword);
      saveDb(db);
      return jsonOut({ Ok: true });
    }

    if (route === "/api/state" || route === "/api/reload") {
      if (method === "POST" && !hasRole(role, ["Admin"])) return errOut(403, "Admin role required.");
      return jsonOut(buildPayload(db, role));
    }

    if (method === "GET" && route === "/api/drive/info") {
      return jsonOut({ DriveFolderId: DRIVE_FOLDER_ID, DriveFolderUrl: DRIVE_FOLDER_URL, DriveDbFileId: DRIVE_XLSX_FILE_ID, CloudDbFile: CLOUD_DB_FILENAME });
    }

    if (method === "POST" && route === "/api/sync/import") {
      if (!hasRole(role, ["Admin"])) return errOut(403, "Admin role required to overwrite Cloud DB.");
      if (!body || !Array.isArray(body.Procurement) || !Array.isArray(body.Clients)) return errOut(400, "Invalid DB snapshot.");
      if (!body.Users || body.Users.length === 0) body.Users = db.Users;
      saveDb(body);
      return jsonOut(buildPayload(body, role));
    }

    if (method === "GET" && route === "/api/sync/export") {
      if (!hasRole(role, ["Admin"])) return errOut(403, "Admin role required.");
      return jsonOut(db);
    }

    if (method === "POST" && route === "/api/users") {
      if (!hasRole(role, ["Admin"])) return errOut(403, "Admin role required.");
      if (!body.Username || !body.FullName) return errOut(400, "Username and Full Name required.");
      var exU = (db.Users || []).filter(function (x) { return x.UserId === body.UserId; })[0];
      if (!exU) {
        if ((db.Users || []).some(function (x) { return x.Username.toLowerCase() === body.Username.trim().toLowerCase(); })) {
          return errOut(400, "Username already exists.");
        }
        if (!body.Password || String(body.Password).length < 6) return errOut(400, "Password (min 6 chars) required.");
        db.Users.push({
          UserId: nextId(db.Users, "UserId", "USR-", 3),
          Username: body.Username.trim(), Password: hashPassword(body.Password),
          FullName: body.FullName.trim(), Role: body.Role || "Dispatch",
          IsActive: body.IsActive !== false, CreatedAt: new Date().toISOString().slice(0, 10)
        });
      } else {
        exU.Username = body.Username.trim();
        if (body.Password) exU.Password = hashPassword(body.Password);
        exU.FullName = body.FullName.trim();
        exU.Role = body.Role || exU.Role;
        exU.IsActive = body.IsActive !== false;
      }
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/users") {
      if (!hasRole(role, ["Admin"])) return errOut(403, "Admin role required.");
      var uid = String(query.id || body.id || "");
      var target = (db.Users || []).filter(function (x) { return x.UserId === uid; })[0];
      if (target && target.Username.toLowerCase() === "admin") return errOut(400, "Default admin cannot be deleted.");
      db.Users = (db.Users || []).filter(function (x) { return x.UserId !== uid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/settings") {
      if (!hasRole(role, ["Admin"])) return errOut(403, "Admin role required.");
      db.Settings = body;
      (db.Invoices || []).forEach(function (inv) { recalcInvoice(inv, db.Settings.CompanyState); });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/settings/logo") {
      if (!hasRole(role, ["Admin", "Billing", "Procurement"])) return errOut(403, "Unauthorized.");
      if (body.CompanyLogoDataUrl !== undefined) db.Settings.CompanyLogoDataUrl = body.CompanyLogoDataUrl;
      if (body.LogoMonogram) db.Settings.LogoMonogram = String(body.LogoMonogram).trim();
      if (body.LogoColor) db.Settings.LogoColor = String(body.LogoColor).trim();
      if (body.LogoTagline) db.Settings.LogoTagline = String(body.LogoTagline).trim();
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/clients") {
      if (!hasRole(role, ["Admin", "Billing"])) return errOut(403, "Admin or Billing role required.");
      if (!body.Name || !String(body.Name).trim()) return errOut(400, "Client Name is required.");
      var exC = (db.Clients || []).filter(function (c) { return c.ClientId === body.ClientId; })[0];
      if (!exC) {
        body.ClientId = nextId(db.Clients, "ClientId", "CL-", 3);
        body.CreatedAt = new Date().toISOString().slice(0, 10);
        db.Clients.push(body);
      } else {
        Object.keys(body).forEach(function (k) { exC[k] = body[k]; });
        (db.Procurement || []).forEach(function (p) { if (p.ClientId === exC.ClientId) p.ClientName = exC.Name; });
      }
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/clients") {
      if (!hasRole(role, ["Admin", "Billing"])) return errOut(403, "Admin or Billing role required.");
      var cid = String(query.id || body.id || "");
      db.Clients = (db.Clients || []).filter(function (c) { return c.ClientId !== cid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/vendors") {
      if (!hasRole(role, ["Admin", "Procurement"])) return errOut(403, "Admin or Procurement role required.");
      if (!body.Name || !String(body.Name).trim()) return errOut(400, "Vendor Name is required.");
      var exV = (db.Vendors || []).filter(function (v) { return v.VendorId === body.VendorId; })[0];
      if (!exV) {
        body.VendorId = nextId(db.Vendors, "VendorId", "VN-", 3);
        body.CreatedAt = new Date().toISOString().slice(0, 10);
        db.Vendors.push(body);
      } else {
        Object.keys(body).forEach(function (k) { exV[k] = body[k]; });
        (db.Procurement || []).forEach(function (p) { if (p.VendorId === exV.VendorId) p.VendorName = exV.Name; });
      }
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/vendors") {
      if (!hasRole(role, ["Admin", "Procurement"])) return errOut(403, "Admin or Procurement role required.");
      var vid = String(query.id || body.id || "");
      db.Vendors = (db.Vendors || []).filter(function (v) { return v.VendorId !== vid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/procurement") {
      if (!hasRole(role, ["Admin", "Procurement"])) return errOut(403, "Admin or Procurement role required.");
      var cl = (db.Clients || []).filter(function (c) { return c.ClientId === body.ClientId; })[0];
      var vn = (db.Vendors || []).filter(function (v) { return v.VendorId === body.VendorId; })[0];
      if (!cl || !vn) return errOut(400, "Valid Client and Vendor required.");
      if (!body.MaterialName || Number(body.OrderedQty) <= 0) return errOut(400, "Material Name and Qty > 0 required.");
      body.ClientName = cl.Name; body.VendorName = vn.Name;
      if (!body.State) body.State = cl.State;
      if (!body.OrderDate) body.OrderDate = new Date().toISOString().slice(0, 10);
      var exP = (db.Procurement || []).filter(function (p) { return p.OrderId === body.OrderId; })[0];
      if (!exP) {
        body.OrderId = nextId(db.Procurement, "OrderId", "PO-", 4);
        if (!body.PONumber) body.PONumber = "PO/26-27/" + body.OrderId.replace("PO-", "");
        recalcProcurement(body);
        db.Procurement.push(body);
      } else {
        Object.keys(body).forEach(function (k) { exP[k] = body[k]; });
        recalcProcurement(exP);
      }
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/procurement/status") {
      if (!hasRole(role, ["Admin", "Procurement", "Dispatch"])) return errOut(403, "Unauthorized.");
      var poS = (db.Procurement || []).filter(function (p) { return p.OrderId === body.OrderId; })[0];
      if (!poS) return errOut(404, "Order not found.");
      if (DELIVERY_STATUSES.indexOf(body.DeliveryStatus) < 0) return errOut(400, "Invalid Delivery Status.");
      poS.DeliveryStatus = body.DeliveryStatus;
      if (body.DeliveredQty !== undefined) poS.DeliveredQty = Number(body.DeliveredQty);
      if (body.ActualDeliveryDate !== undefined) poS.ActualDeliveryDate = body.ActualDeliveryDate;
      recalcProcurement(poS);
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/procurement") {
      if (!hasRole(role, ["Admin", "Procurement"])) return errOut(403, "Admin or Procurement role required.");
      var pid = String(query.id || body.id || "");
      db.Procurement = (db.Procurement || []).filter(function (p) { return p.OrderId !== pid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/challans") {
      if (!hasRole(role, ["Admin", "Procurement", "Billing", "Dispatch"])) return errOut(403, "Unauthorized.");
      var clCh = (db.Clients || []).filter(function (c) { return c.ClientId === body.ClientId; })[0];
      if (!clCh) return errOut(400, "Client required.");
      if (!body.Items || !body.Items.length) return errOut(400, "Select at least one material item.");
      var chId = nextId(db.Challans, "ChallanId", "DC-", 4);
      var lineNo = (db.Challans || []).reduce(function (s, c) { return s + (c.Items || []).length; }, 0) + 1;
      var cleanItems = body.Items.map(function (it) {
        var po = (db.Procurement || []).filter(function (p) { return p.OrderId === it.OrderId; })[0];
        if (!po) throw new Error("Order " + it.OrderId + " not found.");
        if (po.DeliveryStatus === "Cancelled") throw new Error("Cannot dispatch cancelled order " + po.OrderId);
        var lid = "DCL-" + ("000" + (lineNo++)).slice(-3);
        return {
          LineId: lid, ChallanId: chId, OrderId: po.OrderId, PONumber: po.PONumber,
          ItemCode: po.ItemCode, MaterialName: po.MaterialName, HSNCode: po.HSNCode, Unit: po.Unit,
          DispatchQty: Number(it.DispatchQty || po.OrderedQty), Remarks: it.Remarks || ""
        };
      });
      db.Challans.push({
        ChallanId: chId, ChallanNo: "DC/26-27/" + chId.replace("DC-", ""),
        ChallanDate: body.ChallanDate || new Date().toISOString().slice(0, 10),
        ClientId: clCh.ClientId, ClientName: clCh.Name, State: body.State,
        BillToName: body.BillToName, BillToAddress: body.BillToAddress, BillToGSTIN: body.BillToGSTIN || "",
        ShipToName: body.ShipToName, ShipToAddress: body.ShipToAddress, ShipToState: body.ShipToState || body.State,
        ShipToContact: body.ShipToContact || "", VehicleNo: body.VehicleNo || "",
        Transporter: body.Transporter || "", LRNumber: body.LRNumber || "",
        Status: "Dispatched", Notes: body.Notes || "", Items: cleanItems
      });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/challans/status") {
      var chSt = (db.Challans || []).filter(function (c) { return c.ChallanId === body.ChallanId; })[0];
      if (!chSt) return errOut(404, "Challan not found.");
      chSt.Status = body.Status;
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/challans") {
      if (!hasRole(role, ["Admin", "Billing", "Dispatch"])) return errOut(403, "Unauthorized.");
      var chDid = String(query.id || body.id || "");
      db.Challans = (db.Challans || []).filter(function (c) { return c.ChallanId !== chDid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/invoices") {
      if (!hasRole(role, ["Admin", "Billing"])) return errOut(403, "Admin or Billing role required.");
      var clIn = (db.Clients || []).filter(function (c) { return c.ClientId === body.ClientId; })[0];
      if (!clIn) return errOut(400, "Client required.");
      if (!body.Items || !body.Items.length) return errOut(400, "Select at least one Delivered item.");
      var invoiced = {};
      (db.Invoices || []).forEach(function (inv) { (inv.Items || []).forEach(function (ii) { invoiced[ii.OrderId] = true; }); });
      var invId = nextId(db.Invoices, "InvoiceId", "INV-", 4);
      var ln = (db.Invoices || []).reduce(function (s, x) { return s + (x.Items || []).length; }, 0) + 1;
      var lines = [];
      for (var j = 0; j < body.Items.length; j++) {
        var reqIt = body.Items[j];
        var poI = (db.Procurement || []).filter(function (p) { return p.OrderId === reqIt.OrderId; })[0];
        if (!poI) return errOut(400, "Order " + reqIt.OrderId + " not found.");
        if (poI.DeliveryStatus !== "Delivered") return errOut(400, "Order " + poI.OrderId + " must be Delivered before invoicing.");
        if (invoiced[poI.OrderId]) return errOut(400, "Order " + poI.OrderId + " is already invoiced.");
        lines.push({
          LineId: "INL-" + ("000" + (ln++)).slice(-3),
          InvoiceId: invId, OrderId: poI.OrderId, PONumber: poI.PONumber,
          MaterialName: poI.MaterialName, HSNCode: poI.HSNCode, Unit: poI.Unit,
          Qty: poI.DeliveredQty || poI.OrderedQty,
          SellingRate: reqIt.SellingRate !== undefined ? Number(reqIt.SellingRate) : poI.ClientRate,
          TaxPct: reqIt.TaxPct !== undefined ? Number(reqIt.TaxPct) : (poI.GSTRate !== undefined ? Number(poI.GSTRate) : (db.Settings.DefaultTaxPct || 18))
        });
      }
      var inv = {
        InvoiceId: invId, InvoiceNo: body.InvoiceNo || ("INV/26-27/" + invId.replace("INV-", "")),
        InvoiceDate: body.InvoiceDate || new Date().toISOString().slice(0, 10),
        DueDate: body.DueDate || new Date().toISOString().slice(0, 10),
        ClientId: clIn.ClientId, ClientName: clIn.Name, State: body.State || clIn.State,
        BillToName: body.BillToName || clIn.Name, BillToAddress: body.BillToAddress || clIn.BillToAddress,
        BillToGSTIN: body.BillToGSTIN || clIn.GSTIN, ShipToName: body.ShipToName || clIn.Name,
        ShipToAddress: body.ShipToAddress || clIn.ShipToAddress, PaidAmount: Number(body.PaidAmount || 0),
        Notes: body.Notes || "", Remarks: body.Remarks || "",
        IRN: body.IRN || "", AckNo: body.AckNo || "", AckDate: body.AckDate || "", Items: lines
      };
      recalcInvoice(inv, db.Settings.CompanyState);
      ensureIrnMetadata(inv, db.Settings.CompanyGSTIN);
      db.Invoices.push(inv);
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "POST" && route === "/api/invoices/payment") {
      if (!hasRole(role, ["Admin", "Billing"])) return errOut(403, "Admin or Billing role required.");
      var invP = (db.Invoices || []).filter(function (i) { return i.InvoiceId === body.InvoiceId; })[0];
      if (!invP) return errOut(404, "Invoice not found.");
      invP.PaidAmount = Number(body.PaidAmount || 0);
      if (body.Notes) invP.Notes = body.Notes;
      recalcInvoice(invP, db.Settings.CompanyState);
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    if (method === "DELETE" && route === "/api/invoices") {
      if (!hasRole(role, ["Admin", "Billing"])) return errOut(403, "Admin or Billing role required.");
      var idid = String(query.id || body.id || "");
      db.Invoices = (db.Invoices || []).filter(function (i) { return i.InvoiceId !== idid; });
      saveDb(db);
      return jsonOut(buildPayload(db, role));
    }

    return errOut(404, "Endpoint not found: " + route);
  } catch (err) {
    return errOut(500, "Server error: " + (err && err.message ? err.message : String(err)));
  } finally {
    lock.releaseLock();
  }
}
