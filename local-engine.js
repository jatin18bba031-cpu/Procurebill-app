/* Offline Phone & Capacitor Storage, Business Rules, Pure-JS Excel (.xlsx) & PDF 1.4 Engine */
(function (global) {
  "use strict";

  const STORAGE_KEY = "procurebill_offline_db_v1";

  const DELIVERY_STATUSES = [
    "Pending PO", "Ordered", "Will Deliver Today",
    "Partially Delivered", "Delivered", "On Hold", "Cancelled"
  ];
  const INVOICE_STATUSES = ["Unpaid", "Partial", "Paid", "Overdue"];
  const INDIAN_STATES = [
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
    "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
    "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
    "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
    "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
    "Uttarakhand", "West Bengal", "Chandigarh", "Puducherry"
  ];

  function round2(n) { return Math.round(Number(n || 0) * 100) / 100; }

  function recalcProcurement(po) {
    po.OrderedQty = Math.max(0, Number(po.OrderedQty || 0));
    po.DeliveredQty = Math.max(0, Math.min(po.OrderedQty, Number(po.DeliveredQty || 0)));
    po.VendorRate = Number(po.VendorRate || 0);
    po.ClientRate = Number(po.ClientRate || 0);
    po.GSTRate = po.GSTRate !== undefined && po.GSTRate !== "" ? Number(po.GSTRate) : 18;
    const match = DELIVERY_STATUSES.find((s) => s.toLowerCase() === String(po.DeliveryStatus || "").toLowerCase());
    po.DeliveryStatus = match || "Pending PO";
    if (po.DeliveryStatus === "Delivered") {
      po.DeliveredQty = po.OrderedQty;
      if (!po.ActualDeliveryDate) po.ActualDeliveryDate = new Date().toISOString().slice(0, 10);
    } else if (["Pending PO", "Ordered", "Cancelled"].includes(po.DeliveryStatus)) {
      po.DeliveredQty = 0;
    }
    po.PurchaseTotal = round2(po.OrderedQty * po.VendorRate);
    po.SalesTotal = round2(po.OrderedQty * po.ClientRate);
    po.ProfitLoss = round2(po.SalesTotal - po.PurchaseTotal);
    po.MarginPct = po.SalesTotal > 0 ? round2((po.ProfitLoss / po.SalesTotal) * 100) : 0;
    return po;
  }

  function recalcInvoice(inv, companyState) {
    const isIntra = companyState && String(inv.State || "").trim().toLowerCase() === String(companyState).trim().toLowerCase();
    inv.TaxType = isIntra ? "CGST+SGST" : "IGST";
    let sub = 0, tax = 0;
    (inv.Items || []).forEach((it) => {
      it.Qty = Number(it.Qty || 0);
      it.SellingRate = Number(it.SellingRate || 0);
      it.TaxPct = Number(it.TaxPct || 0);
      it.TaxableValue = round2(it.Qty * it.SellingRate);
      it.TaxAmount = round2(it.TaxableValue * (it.TaxPct / 100));
      it.LineTotal = round2(it.TaxableValue + it.TaxAmount);
      sub += it.TaxableValue;
      tax += it.TaxAmount;
    });
    inv.Subtotal = round2(sub);
    if (isIntra) {
      inv.CGSTAmount = round2(tax / 2);
      inv.SGSTAmount = round2(tax - inv.CGSTAmount);
      inv.IGSTAmount = 0;
    } else {
      inv.CGSTAmount = 0;
      inv.SGSTAmount = 0;
      inv.IGSTAmount = round2(tax);
    }
    inv.GrandTotal = round2(inv.Subtotal + inv.CGSTAmount + inv.SGSTAmount + inv.IGSTAmount);
    inv.PaidAmount = Math.max(0, Math.min(inv.GrandTotal, Number(inv.PaidAmount || 0)));
    inv.BalanceDue = round2(inv.GrandTotal - inv.PaidAmount);
    if (inv.BalanceDue <= 0.01 && inv.GrandTotal > 0) {
      inv.BalanceDue = 0;
      inv.InvoiceStatus = "Paid";
    } else if (inv.PaidAmount > 0) {
      inv.InvoiceStatus = "Partial";
    } else {
      const today = new Date().toISOString().slice(0, 10);
      inv.InvoiceStatus = (inv.DueDate && inv.DueDate < today) ? "Overdue" : "Unpaid";
    }
    return inv;
  }

  const USER_ROLES = ["Admin", "Procurement", "Billing", "Dispatch"];
  function getAllowedModules(role) {
    switch (String(role || "").trim().toLowerCase()) {
      case "procurement": return ["dashboard", "procurement", "deliveries", "challans", "vendors", "reports"];
      case "billing": return ["dashboard", "invoices", "challans", "clients", "reports"];
      case "dispatch": return ["deliveries", "challans"];
      default: return ["dashboard", "procurement", "deliveries", "challans", "invoices", "clients", "vendors", "reports", "settings"];
    }
  }

  function randomSaltHex() {
    const arr = new Uint8Array(8);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function hashPasswordLocal(pw) {
    const salt = randomSaltHex();
    return "sha256$" + salt + "$" + sha256HexSync(salt + ":" + String(pw || ""));
  }

  function verifyPasswordLocal(stored, provided) {
    if (!stored || provided === undefined || provided === null) return false;
    const s = String(stored);
    if (s.startsWith("sha256$")) {
      const parts = s.split("$");
      if (parts.length !== 3) return false;
      return sha256HexSync(parts[1] + ":" + String(provided)) === parts[2];
    }
    return s === String(provided);
  }

  function createDefaultUsers() {
    return [
      { UserId: "USR-001", Username: "admin", Password: "sha256$a9f4c21e88b03d12$2ccbd15ef692c5568608d6de9999317db3f10ca4fabe0cdf1511e16a62ba0674", FullName: "System Administrator", Role: "Admin", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-002", Username: "procure", Password: "sha256$b71d0e449c2a65f1$5e28bea83755005fe1f9a7ff0270aae1b7297b88ff91244b9ae540f5fb27f13c", FullName: "Procurement Manager", Role: "Procurement", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-003", Username: "billing", Password: "sha256$c38a72f10e549b08$3f573b8446eb4f09547f6344a97d711827960c31d691d6eaaf3b8cc6c4061392", FullName: "Billing & Accounts", Role: "Billing", IsActive: true, CreatedAt: "2026-11-01" },
      { UserId: "USR-004", Username: "dispatch", Password: "sha256$d5e19a3371bc042f$93e1b722943f4eb1c4c4c1e53c8ff426ba72c2e83bb0afa75eb32d2694c5e7f7", FullName: "Dispatch & Delivery Staff", Role: "Dispatch", IsActive: true, CreatedAt: "2026-11-01" }
    ];
  }

  function createSeedDb() {
    const db = {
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
        DriveFolderId: "1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp",
        DriveFolderUrl: "https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp",
        DriveDbFileId: "12EwNKP4UwiwRMQXMeXjMaj9BhM_eJQKT",
        CloudApiUrl: "",
        RemoteServerUrl: ""
      },
      Users: createDefaultUsers(),
      Clients: [
        { ClientId: "CL-001", Name: "Sahyadri Heavy Engineering Ltd.", ContactPerson: "Rajesh Kulkarni", Phone: "+91 98201 44512", Email: "procurement@sahyadrieng.in", GSTIN: "27AAACS4421M1Z8", State: "Maharashtra", BillToAddress: "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083", ShipToAddress: "Gate 3, Chakan MIDC Phase II, Pune - 410501", CreditDays: 30, Notes: "Priority client", CreatedAt: "2026-11-01" },
        { ClientId: "CL-002", Name: "Narmada Petrochem & Infra Pvt. Ltd.", ContactPerson: "Meera Patel", Phone: "+91 98795 22108", Email: "accounts@narmadapetro.com", GSTIN: "24AABCN8890D1Z2", State: "Gujarat", BillToAddress: "402 Titanium Square, S.G. Highway, Ahmedabad - 380054", ShipToAddress: "Dahej SEZ Plot 18, Bharuch, Gujarat - 392130", CreditDays: 45, Notes: "Rate-free challans required", CreatedAt: "2026-11-04" },
        { ClientId: "CL-003", Name: "Deccan Precision Systems", ContactPerson: "Karthik Rao", Phone: "+91 99001 77340", Email: "ops@deccanprecision.co.in", GSTIN: "29AABCD3319R1Z6", State: "Karnataka", BillToAddress: "88 Indiranagar 100ft Road, Bengaluru - 560038", ShipToAddress: "Peenya Industrial Area Stage III, Bengaluru - 560058", CreditDays: 30, Notes: "Assembly spares", CreatedAt: "2026-11-10" },
        { ClientId: "CL-004", Name: "Indraprastha Metro Contractors", ContactPerson: "Vikram Malhotra", Phone: "+91 98112 60981", Email: "billing@indrametro.in", GSTIN: "07AAACI5120L1Z4", State: "Delhi", BillToAddress: "21 Barakhamba Road, Connaught Place, New Delhi - 110001", ShipToAddress: "Depot Yard 4, Mundka Industrial Corridor, New Delhi - 110041", CreditDays: 15, Notes: "Strict QC", CreatedAt: "2026-11-14" }
      ],
      Vendors: [
        { VendorId: "VN-001", Name: "Bharat Switchgear & Cables Co.", Category: "Electricals", ContactPerson: "Suresh Nair", Phone: "+91 98220 31900", Email: "sales@bharatswitchgear.in", GSTIN: "27AAACB7712H1Z1", State: "Maharashtra", Address: "Unit 14, Rabale MIDC, Navi Mumbai - 400701", PaymentTerms: "Net 15 Days", Notes: "Switchgear & cables", CreatedAt: "2026-10-20" },
        { VendorId: "VN-002", Name: "Kalyani Steel & Alloy Tubes", Category: "Steel & Pipes", ContactPerson: "Amitabh Deshmukh", Phone: "+91 97650 88214", Email: "dispatch@kalyanitubes.com", GSTIN: "27AAACK9941B1Z7", State: "Maharashtra", Address: "Plot 9, Bhosari Industrial Estate, Pune - 411026", PaymentTerms: "50% Advance", Notes: "SS & MS pipes", CreatedAt: "2026-10-24" },
        { VendorId: "VN-003", Name: "Zenith Industrial Automation", Category: "Automation & Valves", ContactPerson: "Priya Iyer", Phone: "+91 98450 55419", Email: "orders@zenithauto.in", GSTIN: "29AAACZ1087P1Z3", State: "Karnataka", Address: "Electronic City Phase 1, Hosur Road, Bengaluru - 560100", PaymentTerms: "Net 30 Days", Notes: "PLC & transmitters", CreatedAt: "2026-10-28" },
        { VendorId: "VN-004", Name: "ShieldPro Packaging & Safety", Category: "Packaging & PPE", ContactPerson: "Harpreet Singh", Phone: "+91 98104 33710", Email: "info@shieldpro.co.in", GSTIN: "06AAACS6602E1Z9", State: "Haryana", Address: "Sector 37 Pace City II, Gurugram - 122001", PaymentTerms: "Net 20 Days", Notes: "PPE & packaging", CreatedAt: "2026-11-02" }
      ],
      Procurement: [
        { OrderId: "PO-0001", OrderDate: "2026-11-18", PONumber: "PO/26-27/101", ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", VendorId: "VN-001", VendorName: "Bharat Switchgear & Cables Co.", ItemCode: "EL-440", MaterialName: "4-Core Armoured Copper Cable 95 sqmm", Category: "Electricals", HSNCode: "8544", Unit: "Mtr", OrderedQty: 500, DeliveredQty: 500, VendorRate: 680, ClientRate: 845, DeliveryStatus: "Delivered", ExpectedDeliveryDate: "2026-11-25", ActualDeliveryDate: "2026-11-24", State: "Maharashtra", Notes: "Delivered to Chakan plant & billed." },
        { OrderId: "PO-0002", OrderDate: "2026-11-20", PONumber: "PO/26-27/102", ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", VendorId: "VN-002", VendorName: "Kalyani Steel & Alloy Tubes", ItemCode: "ST-304", MaterialName: "SS 304 Seamless Pipe 2 Inch Sch 40", Category: "Steel & Pipes", HSNCode: "7304", Unit: "Mtr", OrderedQty: 200, DeliveredQty: 200, VendorRate: 1420, ClientRate: 1790, DeliveryStatus: "Delivered", ExpectedDeliveryDate: "2026-11-28", ActualDeliveryDate: "2026-11-27", State: "Maharashtra", Notes: "Mill cert verified." },
        { OrderId: "PO-0003", OrderDate: "2026-11-26", PONumber: "PO/26-27/103", ClientId: "CL-002", ClientName: "Narmada Petrochem & Infra Pvt. Ltd.", VendorId: "VN-003", VendorName: "Zenith Industrial Automation", ItemCode: "AV-910", MaterialName: "Flameproof Pressure Transmitter 0-40 Bar", Category: "Automation & Valves", HSNCode: "9026", Unit: "Nos", OrderedQty: 24, DeliveredQty: 24, VendorRate: 8200, ClientRate: 10400, DeliveryStatus: "Delivered", ExpectedDeliveryDate: "2026-12-03", ActualDeliveryDate: "2026-12-02", State: "Gujarat", Notes: "Dispatched to Dahej SEZ." },
        { OrderId: "PO-0004", OrderDate: "2026-12-01", PONumber: "PO/26-27/104", ClientId: "CL-003", ClientName: "Deccan Precision Systems", VendorId: "VN-003", VendorName: "Zenith Industrial Automation", ItemCode: "AV-205", MaterialName: "Siemens S7-1200 PLC Expansion Module", Category: "Automation & Valves", HSNCode: "8537", Unit: "Nos", OrderedQty: 18, DeliveredQty: 18, VendorRate: 11500, ClientRate: 14200, GSTRate: 18, DeliveryStatus: "Delivered", ExpectedDeliveryDate: "2026-12-09", ActualDeliveryDate: "2026-12-08", State: "Karnataka", Notes: "Delivered, ready to invoice." },
        { OrderId: "PO-0005", OrderDate: "2026-12-05", PONumber: "PO/26-27/105", ClientId: "CL-002", ClientName: "Narmada Petrochem & Infra Pvt. Ltd.", VendorId: "VN-002", VendorName: "Kalyani Steel & Alloy Tubes", ItemCode: "ST-316", MaterialName: "SS 316L Flanged Gate Valve 4 Inch", Category: "Steel & Pipes", HSNCode: "8481", Unit: "Nos", OrderedQty: 16, DeliveredQty: 10, VendorRate: 12800, ClientRate: 15600, GSTRate: 12, DeliveryStatus: "Partially Delivered", ExpectedDeliveryDate: "2026-12-18", ActualDeliveryDate: "", State: "Gujarat", Notes: "10 Nos delivered via DC-0002." },
        { OrderId: "PO-0006", OrderDate: "2026-12-09", PONumber: "PO/26-27/106", ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", VendorId: "VN-001", VendorName: "Bharat Switchgear & Cables Co.", ItemCode: "EL-115", MaterialName: "400A MCCB 3-Pole Motorized Breaker", Category: "Electricals", HSNCode: "8536", Unit: "Nos", OrderedQty: 12, DeliveredQty: 0, VendorRate: 16500, ClientRate: 19950, GSTRate: 28, DeliveryStatus: "Will Deliver Today", ExpectedDeliveryDate: "2026-12-15", ActualDeliveryDate: "", State: "Maharashtra", Notes: "Out for delivery." },
        { OrderId: "PO-0007", OrderDate: "2026-12-10", PONumber: "PO/26-27/107", ClientId: "CL-004", ClientName: "Indraprastha Metro Contractors", VendorId: "VN-004", VendorName: "ShieldPro Packaging & Safety", ItemCode: "PK-088", MaterialName: "Fire-Retardant Safety Harness & Helmet Kit", Category: "Packaging & PPE", HSNCode: "6506", Unit: "Set", OrderedQty: 150, DeliveredQty: 0, VendorRate: 1120, ClientRate: 1480, DeliveryStatus: "Ordered", ExpectedDeliveryDate: "2026-12-20", ActualDeliveryDate: "", State: "Delhi", Notes: "In production." },
        { OrderId: "PO-0008", OrderDate: "2026-12-12", PONumber: "PO/26-27/108", ClientId: "CL-003", ClientName: "Deccan Precision Systems", VendorId: "VN-001", VendorName: "Bharat Switchgear & Cables Co.", ItemCode: "EL-710", MaterialName: "24V DC Industrial SMPS 20A DIN-Rail", Category: "Electricals", HSNCode: "8504", Unit: "Nos", OrderedQty: 40, DeliveredQty: 0, VendorRate: 3400, ClientRate: 3150, DeliveryStatus: "On Hold", ExpectedDeliveryDate: "2026-12-22", ActualDeliveryDate: "", State: "Karnataka", Notes: "Negative margin - rate revision requested." },
        { OrderId: "PO-0009", OrderDate: "2026-12-13", PONumber: "PO/26-27/109", ClientId: "CL-004", ClientName: "Indraprastha Metro Contractors", VendorId: "VN-002", VendorName: "Kalyani Steel & Alloy Tubes", ItemCode: "ST-110", MaterialName: "Heavy Galvanized Cable Tray 300mm", Category: "Steel & Pipes", HSNCode: "7308", Unit: "Mtr", OrderedQty: 320, DeliveredQty: 0, VendorRate: 540, ClientRate: 710, DeliveryStatus: "Pending PO", ExpectedDeliveryDate: "2026-12-26", ActualDeliveryDate: "", State: "Delhi", Notes: "Awaiting signed PO." },
        { OrderId: "PO-0010", OrderDate: "2026-11-29", PONumber: "PO/26-27/110", ClientId: "CL-004", ClientName: "Indraprastha Metro Contractors", VendorId: "VN-004", VendorName: "ShieldPro Packaging & Safety", ItemCode: "PK-021", MaterialName: "Shrink Wrap Stretch Film 500mm Roll", Category: "Packaging & PPE", HSNCode: "3920", Unit: "Box", OrderedQty: 60, DeliveredQty: 0, VendorRate: 1850, ClientRate: 2250, DeliveryStatus: "Cancelled", ExpectedDeliveryDate: "2026-12-05", ActualDeliveryDate: "", State: "Delhi", Notes: "Cancelled by client." }
      ],
      Challans: [
        {
          ChallanId: "DC-0001", ChallanNo: "DC/26-27/001", ChallanDate: "2026-11-24", ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", State: "Maharashtra",
          BillToName: "Sahyadri Heavy Engineering Ltd.", BillToAddress: "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083", BillToGSTIN: "27AAACS4421M1Z8",
          ShipToName: "Sahyadri Chakan Works - Gate 3", ShipToAddress: "Gate 3, Chakan MIDC Phase II, Pune - 410501", ShipToState: "Maharashtra", ShipToContact: "Rajesh Kulkarni (+91 98201 44512)",
          VehicleNo: "MH-14-HG-4821", Transporter: "Shree Sai Roadlines", LRNumber: "LR-88412", Status: "Delivered", Notes: "Without commercial rates.",
          Items: [
            { LineId: "DCL-001", ChallanId: "DC-0001", OrderId: "PO-0001", PONumber: "PO/26-27/101", ItemCode: "EL-440", MaterialName: "4-Core Armoured Copper Cable 95 sqmm", HSNCode: "8544", Unit: "Mtr", DispatchQty: 500, Remarks: "2 Drums" },
            { LineId: "DCL-002", ChallanId: "DC-0001", OrderId: "PO-0002", PONumber: "PO/26-27/102", ItemCode: "ST-304", MaterialName: "SS 304 Seamless Pipe 2 Inch Sch 40", HSNCode: "7304", Unit: "Mtr", DispatchQty: 200, Remarks: "With MTC" }
          ]
        }
      ],
      Invoices: []
    };

    db.Procurement.forEach(recalcProcurement);
    const inv1 = {
      InvoiceId: "INV-0001", InvoiceNo: "INV/26-27/001", InvoiceDate: "2026-11-28", DueDate: "2026-12-28",
      ClientId: "CL-001", ClientName: "Sahyadri Heavy Engineering Ltd.", State: "Maharashtra",
      BillToName: "Sahyadri Heavy Engineering Ltd.", BillToAddress: "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083", BillToGSTIN: "27AAACS4421M1Z8",
      ShipToName: "Sahyadri Chakan Works - Gate 3", ShipToAddress: "Gate 3, Chakan MIDC Phase II, Pune - 410501",
      PaidAmount: 921108, Notes: "Full payment received.",
      Items: [
        { LineId: "INL-001", InvoiceId: "INV-0001", OrderId: "PO-0001", PONumber: "PO/26-27/101", MaterialName: "4-Core Armoured Copper Cable 95 sqmm", HSNCode: "8544", Unit: "Mtr", Qty: 500, SellingRate: 845, TaxPct: 18 },
        { LineId: "INL-002", InvoiceId: "INV-0001", OrderId: "PO-0002", PONumber: "PO/26-27/102", MaterialName: "SS 304 Seamless Pipe 2 Inch Sch 40", HSNCode: "7304", Unit: "Mtr", Qty: 200, SellingRate: 1790, TaxPct: 18 }
      ]
    };
    recalcInvoice(inv1, db.Settings.CompanyState);
    db.Invoices.push(inv1);
    return db;
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const db = JSON.parse(raw);
        let migrated = false;
        if (!Array.isArray(db.Users) || db.Users.length === 0) {
          db.Users = createDefaultUsers();
          migrated = true;
        } else {
          db.Users.forEach((u) => {
            if (u.Password && !String(u.Password).startsWith("sha256$")) {
              u.Password = hashPasswordLocal(u.Password);
              migrated = true;
            }
          });
        }
        (db.Procurement || []).forEach((p) => { if (p.GSTRate === undefined) p.GSTRate = db.Settings.DefaultTaxPct || 18; });
        if (migrated) saveDb(db);
        return db;
      }
    } catch (e) {}
    const seeded = createSeedDb();
    saveDb(seeded);
    return seeded;
  }

  function saveDb(db) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  }

  function nextId(arr, field, prefix, digits) {
    let max = 0;
    (arr || []).forEach((x) => {
      const id = String(x[field] || "");
      if (id.startsWith(prefix)) {
        const n = parseInt(id.slice(prefix.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    return prefix + String(max + 1).padStart(digits, "0");
  }

  function buildPayload(db, role = "Admin") {
    const isAdmin = String(role || "").toLowerCase() === "admin";
    const hideFinancials = String(role || "").toLowerCase() === "dispatch";
    const invoicedSet = new Set();
    if (!hideFinancials) {
      db.Invoices.forEach((i) => (i.Items || []).forEach((ii) => invoicedSet.add(ii.OrderId)));
    }
    const active = db.Procurement.filter((p) => p.DeliveryStatus !== "Cancelled");
    const totalPurchase = hideFinancials ? 0 : active.reduce((s, p) => s + p.PurchaseTotal, 0);
    const totalSales = hideFinancials ? 0 : active.reduce((s, p) => s + p.SalesTotal, 0);
    const netProfit = hideFinancials ? 0 : round2(totalSales - totalPurchase);
    const marginPct = (!hideFinancials && totalSales > 0) ? round2((netProfit / totalSales) * 100) : 0;

    const deliveryCounts = {}, deliveryValues = {};
    DELIVERY_STATUSES.forEach((st) => {
      const m = db.Procurement.filter((p) => p.DeliveryStatus === st);
      deliveryCounts[st] = m.length;
      deliveryValues[st] = hideFinancials ? 0 : m.reduce((s, x) => s + x.SalesTotal, 0);
    });
    const invCounts = {}, invValues = {};
    INVOICE_STATUSES.forEach((st) => {
      const m = hideFinancials ? [] : db.Invoices.filter((i) => i.InvoiceStatus === st);
      invCounts[st] = m.length;
      invValues[st] = m.reduce((s, x) => s + x.GrandTotal, 0);
    });
    const ready = hideFinancials ? [] : db.Procurement.filter((p) => p.DeliveryStatus === "Delivered" && !invoicedSet.has(p.OrderId));

    const procurementRows = hideFinancials
      ? db.Procurement.map((p) => ({
          ...p, VendorRate: 0, ClientRate: 0, GSTRate: 0,
          PurchaseTotal: 0, SalesTotal: 0, ProfitLoss: 0, MarginPct: 0
        }))
      : db.Procurement;

    return {
      Mode: "Offline Phone Storage",
      ExcelPath: isAdmin ? "Local Phone Storage (Exportable to .xlsx)" : "",
      DeliveryStatuses: DELIVERY_STATUSES,
      InvoiceStatuses: INVOICE_STATUSES,
      UserRoles: USER_ROLES,
      IndianStates: INDIAN_STATES,
      InvoicedOrderIds: Array.from(invoicedSet),
      Settings: db.Settings,
      Users: isAdmin
        ? (db.Users || []).map((u) => ({
            UserId: u.UserId, Username: u.Username, FullName: u.FullName,
            Role: u.Role, IsActive: u.IsActive !== false, CreatedAt: u.CreatedAt,
            AllowedModules: getAllowedModules(u.Role)
          }))
        : [],
      Clients: db.Clients,
      Vendors: hideFinancials ? [] : db.Vendors,
      Procurement: procurementRows,
      Challans: db.Challans,
      Invoices: hideFinancials ? [] : db.Invoices,
      KPIs: {
        TotalPurchase: totalPurchase, TotalSales: totalSales, NetProfit: netProfit, MarginPct: marginPct,
        ActiveOrders: active.length, CancelledOrders: db.Procurement.length - active.length,
        LossOrdersCount: hideFinancials ? 0 : active.filter((p) => p.ProfitLoss < 0).length,
        DeliveryCounts: deliveryCounts, DeliveryValues: deliveryValues,
        TotalInvoiced: hideFinancials ? 0 : db.Invoices.reduce((s, i) => s + i.GrandTotal, 0),
        TotalPaid: hideFinancials ? 0 : db.Invoices.reduce((s, i) => s + i.PaidAmount, 0),
        TotalBalanceDue: hideFinancials ? 0 : db.Invoices.reduce((s, i) => s + i.BalanceDue, 0),
        ReadyToInvoiceCount: ready.length,
        ReadyToInvoiceValue: ready.reduce((s, r) => s + r.SalesTotal, 0),
        InvoiceCounts: invCounts, InvoiceValues: invValues,
        TotalChallans: db.Challans.length
      }
    };
  }

  function hasRole(userRole, ...allowed) {
    return allowed.some((r) => String(r).toLowerCase() === String(userRole || "").toLowerCase());
  }

  function authenticateLocal(db, opts) {
    const hdrs = (opts && opts.headers) || {};
    const rawAuth = hdrs.Authorization || hdrs.authorization || "";
    const tok = rawAuth.startsWith("Bearer ") ? rawAuth.slice(7).trim() : "";
    if (!tok || !tok.startsWith("local.")) return null;
    try {
      const data = JSON.parse(atob(tok.slice(6)));
      if (!data || !data.uid || (data.exp && Date.now() > data.exp)) return null;
      return (db.Users || []).find((u) => u.UserId === data.uid && u.IsActive !== false) || null;
    } catch (e) {
      return null;
    }
  }

  function handleRequest(url, opts) {
    const db = loadDb();
    const method = (opts && opts.method ? opts.method : "GET").toUpperCase();
    const u = new URL(url, "http://localhost");
    const path = u.pathname.toLowerCase();
    const body = opts && opts.body ? JSON.parse(opts.body) : {};

    if (method === "GET" && path === "/api/public-branding") {
      return {
        CompanyName: db.Settings.CompanyName,
        LogoMonogram: db.Settings.LogoMonogram,
        LogoColor: db.Settings.LogoColor,
        LogoTagline: db.Settings.LogoTagline,
        CompanyLogoDataUrl: db.Settings.CompanyLogoDataUrl
      };
    }

    if (method === "POST" && path === "/api/auth/login") {
      const usr = (db.Users || []).find((x) =>
        String(x.Username || "").toLowerCase() === String(body.Username || "").trim().toLowerCase() &&
        verifyPasswordLocal(x.Password, body.Password || "")
      );
      if (!usr) throw new Error("Invalid username or password.");
      if (usr.IsActive === false) throw new Error("This user account is disabled.");
      const token = "local." + btoa(JSON.stringify({ uid: usr.UserId, role: usr.Role, exp: Date.now() + 86400000 }));
      return {
        UserId: usr.UserId, Username: usr.Username, FullName: usr.FullName,
        Role: usr.Role, AllowedModules: getAllowedModules(usr.Role), Token: token
      };
    }

    const authUser = authenticateLocal(db, opts);
    if (!authUser) throw new Error("Authentication required. Please sign in.");
    const role = authUser.Role || "Dispatch";

    if (method === "POST" && path === "/api/auth/change-password") {
      if (!body.NewPassword || String(body.NewPassword).length < 6) {
        throw new Error("New password must be at least 6 characters.");
      }
      if (!verifyPasswordLocal(authUser.Password, body.CurrentPassword || "")) {
        throw new Error("Current password is incorrect.");
      }
      authUser.Password = hashPasswordLocal(body.NewPassword);
      saveDb(db);
      return { Ok: true };
    }

    if (method === "POST" && path === "/api/users") {
      if (!hasRole(role, "Admin")) throw new Error("Admin role required.");
      if (!body.Username || !body.FullName) throw new Error("Username and Full Name are required.");
      const ex = (db.Users || []).find((x) => x.UserId === body.UserId);
      if (!ex) {
        if ((db.Users || []).some((x) => x.Username.toLowerCase() === body.Username.trim().toLowerCase())) {
          throw new Error("Username already exists.");
        }
        if (!body.Password || String(body.Password).length < 6) throw new Error("Password (min 6 characters) is required for new users.");
        db.Users.push({
          UserId: nextId(db.Users, "UserId", "USR-", 3),
          Username: body.Username.trim(), Password: hashPasswordLocal(body.Password),
          FullName: body.FullName.trim(), Role: body.Role || "Dispatch",
          IsActive: body.IsActive !== false, CreatedAt: new Date().toISOString().slice(0, 10)
        });
      } else {
        ex.Username = body.Username.trim();
        if (body.Password) ex.Password = hashPasswordLocal(body.Password);
        ex.FullName = body.FullName.trim();
        ex.Role = body.Role || ex.Role;
        ex.IsActive = body.IsActive !== false;
      }
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/users") {
      if (!hasRole(role, "Admin")) throw new Error("Admin role required.");
      const id = u.searchParams.get("id");
      const t = (db.Users || []).find((x) => x.UserId === id);
      if (t && t.Username.toLowerCase() === "admin") throw new Error("Default admin cannot be deleted.");
      db.Users = (db.Users || []).filter((x) => x.UserId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "GET" && (path === "/api/state" || path === "/api/reload")) {
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/reload") {
      if (!hasRole(role, "Admin")) throw new Error("Admin role required.");
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/settings") {
      if (!hasRole(role, "Admin")) throw new Error("Admin role required.");
      db.Settings = body;
      db.Invoices.forEach((i) => recalcInvoice(i, db.Settings.CompanyState));
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/settings/logo") {
      if (!hasRole(role, "Admin", "Billing", "Procurement")) throw new Error("Unauthorized to update company branding.");
      if (body.CompanyLogoDataUrl !== undefined) db.Settings.CompanyLogoDataUrl = body.CompanyLogoDataUrl;
      if (body.LogoMonogram) db.Settings.LogoMonogram = String(body.LogoMonogram).trim();
      if (body.LogoColor) db.Settings.LogoColor = String(body.LogoColor).trim();
      if (body.LogoTagline) db.Settings.LogoTagline = String(body.LogoTagline).trim();
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/clients") {
      if (!hasRole(role, "Admin", "Billing")) throw new Error("Admin or Billing role required.");
      if (!body.Name || !body.Name.trim()) throw new Error("Client Name is required.");
      const ex = db.Clients.find((c) => c.ClientId === body.ClientId);
      if (!ex) {
        body.ClientId = nextId(db.Clients, "ClientId", "CL-", 3);
        body.CreatedAt = new Date().toISOString().slice(0, 10);
        db.Clients.push(body);
      } else {
        Object.assign(ex, body);
        db.Procurement.filter((p) => p.ClientId === ex.ClientId).forEach((p) => (p.ClientName = ex.Name));
      }
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/clients") {
      if (!hasRole(role, "Admin", "Billing")) throw new Error("Admin or Billing role required.");
      const id = u.searchParams.get("id");
      if (db.Procurement.some((p) => p.ClientId === id) || db.Challans.some((c) => c.ClientId === id) || db.Invoices.some((i) => i.ClientId === id)) {
        throw new Error("Cannot delete client referenced by orders, challans, or invoices.");
      }
      db.Clients = db.Clients.filter((c) => c.ClientId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/vendors") {
      if (!hasRole(role, "Admin", "Procurement")) throw new Error("Admin or Procurement role required.");
      if (!body.Name || !body.Name.trim()) throw new Error("Vendor Name is required.");
      const ex = db.Vendors.find((v) => v.VendorId === body.VendorId);
      if (!ex) {
        body.VendorId = nextId(db.Vendors, "VendorId", "VN-", 3);
        body.CreatedAt = new Date().toISOString().slice(0, 10);
        db.Vendors.push(body);
      } else {
        Object.assign(ex, body);
        db.Procurement.filter((p) => p.VendorId === ex.VendorId).forEach((p) => (p.VendorName = ex.Name));
      }
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/vendors") {
      if (!hasRole(role, "Admin", "Procurement")) throw new Error("Admin or Procurement role required.");
      const id = u.searchParams.get("id");
      if (db.Procurement.some((p) => p.VendorId === id)) throw new Error("Cannot delete vendor referenced by procurement orders.");
      db.Vendors = db.Vendors.filter((v) => v.VendorId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/procurement") {
      if (!hasRole(role, "Admin", "Procurement")) throw new Error("Admin or Procurement role required.");
      const cl = db.Clients.find((c) => c.ClientId === body.ClientId);
      const vn = db.Vendors.find((v) => v.VendorId === body.VendorId);
      if (!cl || !vn) throw new Error("Valid Client and Vendor are required.");
      if (!body.MaterialName || Number(body.OrderedQty) <= 0) throw new Error("Material Name and Qty > 0 required.");
      body.ClientName = cl.Name;
      body.VendorName = vn.Name;
      if (!body.State) body.State = cl.State;
      if (!body.OrderDate) body.OrderDate = new Date().toISOString().slice(0, 10);
      const ex = db.Procurement.find((p) => p.OrderId === body.OrderId);
      if (!ex) {
        body.OrderId = nextId(db.Procurement, "OrderId", "PO-", 4);
        if (!body.PONumber) body.PONumber = "PO/26-27/" + body.OrderId.replace("PO-", "");
        recalcProcurement(body);
        db.Procurement.push(body);
      } else {
        Object.assign(ex, body);
        recalcProcurement(ex);
      }
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/procurement/status") {
      if (!hasRole(role, "Admin", "Procurement", "Dispatch")) throw new Error("Unauthorized to update delivery status.");
      const po = db.Procurement.find((p) => p.OrderId === body.OrderId);
      if (!po) throw new Error("Order not found.");
      po.DeliveryStatus = body.DeliveryStatus;
      if (body.DeliveredQty !== undefined) po.DeliveredQty = body.DeliveredQty;
      if (body.ActualDeliveryDate !== undefined) po.ActualDeliveryDate = body.ActualDeliveryDate;
      recalcProcurement(po);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/procurement") {
      if (!hasRole(role, "Admin", "Procurement")) throw new Error("Admin or Procurement role required.");
      const id = u.searchParams.get("id");
      if (db.Invoices.some((i) => (i.Items || []).some((ii) => ii.OrderId === id))) throw new Error("Cannot delete an invoiced order.");
      db.Procurement = db.Procurement.filter((p) => p.OrderId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/challans") {
      if (!hasRole(role, "Admin", "Procurement", "Billing", "Dispatch")) throw new Error("Unauthorized.");
      const cl = db.Clients.find((c) => c.ClientId === body.ClientId);
      if (!cl) throw new Error("Client required.");
      if (!body.State || !body.BillToName || !body.BillToAddress || !body.ShipToName || !body.ShipToAddress) {
        throw new Error("State, Bill-To, and Ship-To details are required.");
      }
      if (!body.Items || body.Items.length === 0) throw new Error("Select at least one material item.");
      const chId = nextId(db.Challans, "ChallanId", "DC-", 4);
      let lineNo = db.Challans.reduce((s, c) => s + (c.Items || []).length, 0) + 1;
      const cleanItems = body.Items.map((it) => {
        const po = db.Procurement.find((p) => p.OrderId === it.OrderId);
        if (!po) throw new Error("Order " + it.OrderId + " not found.");
        if (po.DeliveryStatus === "Cancelled") throw new Error("Cannot dispatch cancelled order " + po.OrderId);
        return {
          LineId: "DCL-" + String(lineNo++).padStart(3, "0"),
          ChallanId: chId, OrderId: po.OrderId, PONumber: po.PONumber,
          ItemCode: po.ItemCode, MaterialName: po.MaterialName, HSNCode: po.HSNCode, Unit: po.Unit,
          DispatchQty: Number(it.DispatchQty || po.OrderedQty), Remarks: it.Remarks || ""
        };
      });
      db.Challans.push({
        ChallanId: chId, ChallanNo: "DC/26-27/" + chId.replace("DC-", ""),
        ChallanDate: body.ChallanDate || new Date().toISOString().slice(0, 10),
        ClientId: cl.ClientId, ClientName: cl.Name, State: body.State,
        BillToName: body.BillToName, BillToAddress: body.BillToAddress, BillToGSTIN: body.BillToGSTIN || "",
        ShipToName: body.ShipToName, ShipToAddress: body.ShipToAddress, ShipToState: body.ShipToState || body.State,
        ShipToContact: body.ShipToContact || "", VehicleNo: body.VehicleNo || "",
        Transporter: body.Transporter || "", LRNumber: body.LRNumber || "",
        Status: "Dispatched", Notes: body.Notes || "", Items: cleanItems
      });
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/challans/status") {
      if (!hasRole(role, "Admin", "Procurement", "Billing", "Dispatch")) throw new Error("Unauthorized.");
      const ch = db.Challans.find((c) => c.ChallanId === body.ChallanId);
      if (!ch) throw new Error("Challan not found.");
      ch.Status = body.Status;
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/challans") {
      if (!hasRole(role, "Admin", "Billing", "Dispatch")) throw new Error("Unauthorized.");
      const id = u.searchParams.get("id");
      db.Challans = db.Challans.filter((c) => c.ChallanId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/invoices") {
      if (!hasRole(role, "Admin", "Billing")) throw new Error("Admin or Billing role required.");
      const cl = db.Clients.find((c) => c.ClientId === body.ClientId);
      if (!cl) throw new Error("Client required.");
      if (!body.Items || body.Items.length === 0) throw new Error("Select at least one Delivered item.");
      const invoicedSet = new Set();
      db.Invoices.forEach((i) => (i.Items || []).forEach((ii) => invoicedSet.add(ii.OrderId)));
      const invId = nextId(db.Invoices, "InvoiceId", "INV-", 4);
      let lineNo = db.Invoices.reduce((s, i) => s + (i.Items || []).length, 0) + 1;
      const lines = body.Items.map((it) => {
        const po = db.Procurement.find((p) => p.OrderId === it.OrderId);
        if (!po) throw new Error("Order " + it.OrderId + " not found.");
        if (po.DeliveryStatus !== "Delivered") {
          throw new Error(`Order ${po.OrderId} has status '${po.DeliveryStatus}'. Invoices can ONLY be created for Delivered items.`);
        }
        if (invoicedSet.has(po.OrderId)) throw new Error(`Order ${po.OrderId} is already invoiced.`);
        return {
          LineId: "INL-" + String(lineNo++).padStart(3, "0"),
          InvoiceId: invId, OrderId: po.OrderId, PONumber: po.PONumber,
          MaterialName: po.MaterialName, HSNCode: po.HSNCode, Unit: po.Unit,
          Qty: po.DeliveredQty || po.OrderedQty,
          SellingRate: it.SellingRate !== undefined ? Number(it.SellingRate) : po.ClientRate,
          TaxPct: it.TaxPct !== undefined ? Number(it.TaxPct) : (po.GSTRate !== undefined ? Number(po.GSTRate) : (db.Settings.DefaultTaxPct || 18))
        };
      });
      const inv = {
        InvoiceId: invId, InvoiceNo: "INV/26-27/" + invId.replace("INV-", ""),
        InvoiceDate: body.InvoiceDate || new Date().toISOString().slice(0, 10),
        DueDate: body.DueDate || new Date().toISOString().slice(0, 10),
        ClientId: cl.ClientId, ClientName: cl.Name, State: body.State || cl.State,
        BillToName: body.BillToName || cl.Name, BillToAddress: body.BillToAddress || cl.BillToAddress,
        BillToGSTIN: body.BillToGSTIN || cl.GSTIN, ShipToName: body.ShipToName || cl.Name,
        ShipToAddress: body.ShipToAddress || cl.ShipToAddress, PaidAmount: Number(body.PaidAmount || 0),
        Notes: body.Notes || "",
        Remarks: body.Remarks || "",
        IRN: body.IRN || "",
        AckNo: body.AckNo || "",
        AckDate: body.AckDate || "",
        Items: lines
      };
      recalcInvoice(inv, db.Settings.CompanyState);
      ensureIrnMetadata(inv, db.Settings.CompanyGSTIN);
      db.Invoices.push(inv);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "POST" && path === "/api/invoices/payment") {
      if (!hasRole(role, "Admin", "Billing")) throw new Error("Admin or Billing role required.");
      const inv = db.Invoices.find((i) => i.InvoiceId === body.InvoiceId);
      if (!inv) throw new Error("Invoice not found.");
      inv.PaidAmount = Number(body.PaidAmount || 0);
      if (body.Notes) inv.Notes = body.Notes;
      recalcInvoice(inv, db.Settings.CompanyState);
      saveDb(db);
      return buildPayload(db, role);
    }
    if (method === "DELETE" && path === "/api/invoices") {
      if (!hasRole(role, "Admin", "Billing")) throw new Error("Admin or Billing role required.");
      const id = u.searchParams.get("id");
      db.Invoices = db.Invoices.filter((i) => i.InvoiceId !== id);
      saveDb(db);
      return buildPayload(db, role);
    }
    throw new Error("Unsupported offline route: " + path);
  }

  // ---- Pure-JS CRC32 & Uncompressed ZIP Builder for Offline .xlsx Export ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function buildZipBlob(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    files.forEach((f) => {
      const nameB = enc.encode(f.name);
      const dataB = typeof f.data === "string" ? enc.encode(f.data) : f.data;
      const crc = crc32(dataB);
      const lh = new Uint8Array(30 + nameB.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, dataB.length, true); lv.setUint32(22, dataB.length, true);
      lv.setUint16(26, nameB.length, true);
      lh.set(nameB, 30);
      parts.push(lh, dataB);

      const ch = new Uint8Array(46 + nameB.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, dataB.length, true); cv.setUint32(24, dataB.length, true);
      cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      central.push(ch);
      offset += lh.length + dataB.length;
    });
    let cSize = 0; central.forEach((c) => (cSize += c.length));
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cSize, true); ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, eocd], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  function xEsc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function colLetter(idx) {
    let n = idx + 1, s = "";
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - m) / 26); }
    return s;
  }

  function exportOfflineXlsx(snapshotDb = null) {
    const db = snapshotDb || loadDb();
    const defs = [
      { name: "Clients", tbl: "tblClients", cols: ["ClientId","Name","ContactPerson","Phone","Email","GSTIN","State","BillToAddress","ShipToAddress","CreditDays","Notes","CreatedAt"],
        rows: db.Clients.map((c) => [c.ClientId,c.Name,c.ContactPerson,c.Phone,c.Email,c.GSTIN,c.State,c.BillToAddress,c.ShipToAddress,Number(c.CreditDays||0),c.Notes,c.CreatedAt]) },
      { name: "Vendors", tbl: "tblVendors", cols: ["VendorId","Name","Category","ContactPerson","Phone","Email","GSTIN","State","Address","PaymentTerms","Notes","CreatedAt"],
        rows: db.Vendors.map((v) => [v.VendorId,v.Name,v.Category,v.ContactPerson,v.Phone,v.Email,v.GSTIN,v.State,v.Address,v.PaymentTerms,v.Notes,v.CreatedAt]) },
      { name: "Procurement", tbl: "tblProcurement", cols: ["OrderId","OrderDate","PONumber","ClientId","ClientName","VendorId","VendorName","ItemCode","MaterialName","Category","HSNCode","Unit","OrderedQty","DeliveredQty","VendorRate","ClientRate","PurchaseTotal","SalesTotal","ProfitLoss","MarginPct","DeliveryStatus","ExpectedDeliveryDate","ActualDeliveryDate","State","Notes"],
        rows: db.Procurement.map((p) => [p.OrderId,p.OrderDate,p.PONumber,p.ClientId,p.ClientName,p.VendorId,p.VendorName,p.ItemCode,p.MaterialName,p.Category,p.HSNCode,p.Unit,Number(p.OrderedQty),Number(p.DeliveredQty),Number(p.VendorRate),Number(p.ClientRate),Number(p.PurchaseTotal),Number(p.SalesTotal),Number(p.ProfitLoss),Number(p.MarginPct)/100,p.DeliveryStatus,p.ExpectedDeliveryDate,p.ActualDeliveryDate,p.State,p.Notes]) },
      { name: "Challans", tbl: "tblChallans", cols: ["ChallanId","ChallanNo","ChallanDate","ClientId","ClientName","State","BillToName","BillToAddress","BillToGSTIN","ShipToName","ShipToAddress","ShipToState","ShipToContact","VehicleNo","Transporter","LRNumber","Status","Notes"],
        rows: db.Challans.map((c) => [c.ChallanId,c.ChallanNo,c.ChallanDate,c.ClientId,c.ClientName,c.State,c.BillToName,c.BillToAddress,c.BillToGSTIN,c.ShipToName,c.ShipToAddress,c.ShipToState,c.ShipToContact,c.VehicleNo,c.Transporter,c.LRNumber,c.Status,c.Notes]) },
      { name: "ChallanItems", tbl: "tblChallanItems", cols: ["LineId","ChallanId","OrderId","PONumber","ItemCode","MaterialName","HSNCode","Unit","DispatchQty","Remarks"],
        rows: db.Challans.flatMap((c) => (c.Items||[]).map((i) => [i.LineId,i.ChallanId,i.OrderId,i.PONumber,i.ItemCode,i.MaterialName,i.HSNCode,i.Unit,Number(i.DispatchQty),i.Remarks])) },
      { name: "Invoices", tbl: "tblInvoices", cols: ["InvoiceId","InvoiceNo","InvoiceDate","DueDate","ClientId","ClientName","State","BillToName","BillToAddress","BillToGSTIN","ShipToName","ShipToAddress","TaxType","Subtotal","CGSTAmount","SGSTAmount","IGSTAmount","GrandTotal","PaidAmount","BalanceDue","InvoiceStatus","Notes"],
        rows: db.Invoices.map((i) => [i.InvoiceId,i.InvoiceNo,i.InvoiceDate,i.DueDate,i.ClientId,i.ClientName,i.State,i.BillToName,i.BillToAddress,i.BillToGSTIN,i.ShipToName,i.ShipToAddress,i.TaxType,Number(i.Subtotal),Number(i.CGSTAmount),Number(i.SGSTAmount),Number(i.IGSTAmount),Number(i.GrandTotal),Number(i.PaidAmount),Number(i.BalanceDue),i.InvoiceStatus,i.Notes]) },
      { name: "InvoiceItems", tbl: "tblInvoiceItems", cols: ["LineId","InvoiceId","OrderId","PONumber","MaterialName","HSNCode","Unit","Qty","SellingRate","TaxPct","TaxableValue","TaxAmount","LineTotal"],
        rows: db.Invoices.flatMap((i) => (i.Items||[]).map((ii) => [ii.LineId,ii.InvoiceId,ii.OrderId,ii.PONumber,ii.MaterialName,ii.HSNCode,ii.Unit,Number(ii.Qty),Number(ii.SellingRate),Number(ii.TaxPct),Number(ii.TaxableValue),Number(ii.TaxAmount),Number(ii.LineTotal)])) },
      { name: "Settings", tbl: "tblSettings", cols: ["Key","Value"],
        rows: Object.entries(db.Settings).map(([k, v]) => [k, String(v)]) }
    ];

    const files = [];
    const ctOverrides = [
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    ];
    const wbSheets = [], wbRels = [];
    defs.forEach((d, idx) => {
      const sNum = idx + 1;
      ctOverrides.push(`<Override PartName="/xl/worksheets/sheet${sNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
      ctOverrides.push(`<Override PartName="/xl/tables/table${sNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
      wbSheets.push(`<sheet name="${xEsc(d.name)}" sheetId="${sNum}" r:id="rId${sNum}"/>`);
      wbRels.push(`<Relationship Id="rId${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sNum}.xml"/>`);

      const lastCol = colLetter(d.cols.length - 1);
      const totalRows = Math.max(2, d.rows.length + 1);
      const dataRows = d.rows.length > 0 ? d.rows : [d.cols.map(() => "")];
      let sXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>`;
      sXml += `<row r="1">` + d.cols.map((c, ci) => `<c r="${colLetter(ci)}1" t="inlineStr"><is><t>${xEsc(c)}</t></is></c>`).join("") + `</row>`;
      dataRows.forEach((r, ri) => {
        const rn = ri + 2;
        sXml += `<row r="${rn}">` + d.cols.map((_, ci) => {
          const v = r[ci];
          const ref = colLetter(ci) + rn;
          if (typeof v === "number" && !isNaN(v)) return `<c r="${ref}"><v>${v}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t>${xEsc(v)}</t></is></c>`;
        }).join("") + `</row>`;
      });
      sXml += `</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`;
      files.push({ name: `xl/worksheets/sheet${sNum}.xml`, data: sXml });
      files.push({ name: `xl/worksheets/_rels/sheet${sNum}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${sNum}.xml"/></Relationships>` });
      const tblRef = `A1:${lastCol}${totalRows}`;
      files.push({ name: `xl/tables/table${sNum}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${sNum}" name="${xEsc(d.tbl)}" displayName="${xEsc(d.tbl)}" ref="${tblRef}" totalsRowShown="0"><autoFilter ref="${tblRef}"/><tableColumns count="${d.cols.length}">` + d.cols.map((c, ci) => `<tableColumn id="${ci + 1}" name="${xEsc(c)}"/>`).join("") + `</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>` });
    });

    files.push({ name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${ctOverrides.join("")}</Types>` });
    files.push({ name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
    files.push({ name: "xl/styles.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="10"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>` });
    files.push({ name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheets.join("")}</sheets></workbook>` });
    files.push({ name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join("")}<Relationship Id="rId${defs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });

    return buildZipBlob(files);
  }

  // ---- Pure-JS Corporate Graphical PDF 1.4 Generator (with Logos, Signatures, Borders & Vector QR) ----
  function pdfAscii(s) {
    return String(s == null ? "" : s).replace(/₹/g, "INR ").replace(/[–—]/g, "-").replace(/[^\x20-\x7e\n]/g, " ");
  }
  function pdfEsc(s) {
    return pdfAscii(s).replace(/\n/g, " ").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  }
  function fmtNumPdf(v) {
    return Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtMoneyPdf(v) {
    return "INR " + fmtNumPdf(v);
  }
  function decodeImageToRgb(dataUrl, maxW, maxH) {
    return new Promise((resolve) => {
      if (!dataUrl || typeof Image === "undefined" || typeof document === "undefined") { resolve(null); return; }
      const img = new Image();
      img.onload = () => {
        try {
          const sc = Math.min(1, maxW / (img.width || maxW), maxH / (img.height || maxH));
          const w = Math.max(1, Math.round(img.width * sc));
          const h = Math.max(1, Math.round(img.height * sc));
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const rgba = ctx.getImageData(0, 0, w, h).data;
          const rgb = new Uint8Array(w * h * 3);
          for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
            rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
          }
          resolve({ width: w, height: h, rgb });
        } catch (e) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function createPdfBuilder() {
    const PAGE_W = 595, PAGE_H = 842, ML = 34, MR = 34, CW = PAGE_W - ML - MR;
    const pages = [];
    const images = [];
    let cur = null;
    const pdf = {
      PageW: PAGE_W, PageH: PAGE_H, MarginL: ML, MarginR: MR, ContentW: CW, Y: PAGE_H - 36,
      newPage() {
        cur = [];
        pages.push(cur);
        pdf.Y = PAGE_H - 36;
      },
      ensureSpace(needed, onNewPage) {
        if (pdf.Y - needed < 46) {
          pdf.newPage();
          if (onNewPage) onNewPage();
        }
      },
      estW(s, size) { return String(s || "").length * size * 0.52; },
      trunc(s, size, maxW) {
        const clean = pdfAscii(s).replace(/\n/g, " ");
        if (!maxW || pdf.estW(clean, size) <= maxW) return clean;
        const n = Math.max(3, Math.floor(maxW / (size * 0.52)) - 2);
        return clean.length <= n ? clean : clean.slice(0, n) + "..";
      },
      wrap(text, size, maxW) {
        const safe = pdfAscii(text);
        if (!safe.trim()) return [""];
        const out = [];
        safe.split("\n").forEach((para) => {
          const words = para.trim().split(/\s+/).filter(Boolean);
          if (!words.length) { out.push(""); return; }
          let line = "";
          words.forEach((w) => {
            const cand = line ? line + " " + w : w;
            if (pdf.estW(cand, size) <= maxW) line = cand;
            else { if (line) out.push(line); line = w; }
          });
          if (line) out.push(line);
        });
        return out;
      },
      fill(r, g, b) { cur.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`); },
      stroke(r, g, b) { cur.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`); },
      rect(x, yB, w, h, f, s, lw = 0.6) {
        const op = (f && s) ? "B" : f ? "f" : s ? "S" : "n";
        cur.push(`${lw.toFixed(2)} w ${x.toFixed(2)} ${yB.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${op}`);
      },
      line(x1, y1, x2, y2, lw = 0.6) {
        cur.push(`${lw.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
      },
      text(str, x, y, size, bold = false, align = "left", maxW = 0) {
        const s = maxW > 0 ? pdf.trunc(str, size, maxW) : pdfAscii(str).replace(/\n/g, " ");
        let tx = x;
        if (align === "right") tx = x - pdf.estW(s, size);
        else if (align === "center") tx = x - pdf.estW(s, size) / 2;
        cur.push(`BT /${bold ? "F2" : "F1"} ${size.toFixed(2)} Tf 1 0 0 1 ${tx.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEsc(s)}) Tj ET`);
      },
      async addImage(dataUrl, maxPxW, maxPxH) {
        const dec = await decodeImageToRgb(dataUrl, maxPxW, maxPxH);
        if (!dec) return null;
        const name = "Im" + (images.length + 1);
        images.push({ name, ...dec });
        return name;
      },
      drawImageFit(name, x, yB, boxW, boxH) {
        if (!name) return;
        const im = images.find((m) => m.name === name);
        if (!im) return;
        const sc = Math.min(boxW / im.width, boxH / im.height);
        const dw = im.width * sc, dh = im.height * sc;
        const dx = x + (boxW - dw) / 2, dy = yB + (boxH - dh) / 2;
        cur.push(`q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /${name} Do Q`);
      },
      drawQr(payload, x, yB, boxSize) {
        const m = encodeQrMatrix(payload);
        const n = m.length, pad = 4, ms = (boxSize - pad * 2) / n;
        pdf.fill(1, 1, 1); pdf.stroke(0.55, 0.62, 0.72);
        pdf.rect(x, yB, boxSize, boxSize, true, true, 0.55);
        pdf.fill(0.05, 0.07, 0.12);
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
          if (!m[r][c]) continue;
          pdf.rect(x + pad + c * ms, yB + boxSize - pad - (r + 1) * ms, ms + 0.05, ms + 0.05, true, false);
        }
      },
      drawVCols(yTop, yBot, cols) {
        pdf.stroke(0.65, 0.7, 0.78);
        let cx = ML;
        pdf.line(cx, yTop, cx, yBot, 0.55);
        cols.forEach((w) => { cx += w; pdf.line(cx, yTop, cx, yBot, 0.55); });
      },
      buildBlob() {
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
        pages.forEach((p, idx) => {
          p.push("0.45 0.5 0.58 rg");
          p.push(`BT /F1 7.5 Tf 1 0 0 1 ${ML} 22 Tm (Generated on ${stamp} | Vendor Procurement & Client Billing System) Tj ET`);
          const lbl = `Page ${idx + 1} of ${pages.length}`;
          p.push(`BT /F1 7.5 Tf 1 0 0 1 ${(PAGE_W - MR - pdf.estW(lbl, 7.5)).toFixed(2)} 22 Tm (${lbl}) Tj ET`);
        });
        const enc = new TextEncoder();
        const chunks = [];
        const offsets = [];
        let pos = 0;
        const pushStr = (str) => { const b = enc.encode(str); chunks.push(b); pos += b.length; };
        const pushBytes = (u8) => { chunks.push(u8); pos += u8.length; };
        const beginObj = (id) => { offsets.push(pos); pushStr(`${id} 0 obj\n`); };

        pushStr("%PDF-1.4\n%ProcureBill\n");
        const firstImgId = 5;
        const firstPageId = firstImgId + images.length;

        beginObj(1); pushStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
        const kids = pages.map((_, i) => `${firstPageId + i * 2} 0 R`).join(" ");
        beginObj(2); pushStr(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);
        beginObj(3); pushStr("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n");
        beginObj(4); pushStr("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n");

        let xobjDict = "";
        images.forEach((im, idx) => {
          const objId = firstImgId + idx;
          xobjDict += `/${im.name} ${objId} 0 R `;
          beginObj(objId);
          pushStr(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${im.rgb.length} >>\nstream\n`);
          pushBytes(im.rgb);
          pushStr("\nendstream\nendobj\n");
        });
        const xobjEntry = images.length > 0 ? ` /XObject << ${xobjDict}>>` : "";

        pages.forEach((linesArr, idx) => {
          const pId = firstPageId + idx * 2, cId = pId + 1;
          const contentBytes = enc.encode(linesArr.join("\n"));
          beginObj(pId);
          pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjEntry} >> /Contents ${cId} 0 R >>\nendobj\n`);
          beginObj(cId);
          pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
          pushBytes(contentBytes);
          pushStr("\nendstream\nendobj\n");
        });

        const xrefPos = pos;
        pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
        offsets.forEach((o) => pushStr(String(o).padStart(10, "0") + " 00000 n \n"));
        pushStr(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
        return new Blob(chunks, { type: "application/pdf" });
      }
    };
    pdf.newPage();
    return pdf;
  }

  function hexToRgb01(hex) {
    const h = String(hex || "").trim().replace(/^#/, "");
    if (h.length === 6) {
      return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
    }
    return [0.145, 0.388, 0.922];
  }

  async function drawOfflineDocHeader(pdf, s, docTitle, copyLabel, metaPairs) {
    const titleH = 22, titleB = pdf.Y - titleH;
    pdf.fill(0.09, 0.14, 0.24);
    pdf.rect(pdf.MarginL, titleB, pdf.ContentW, titleH, true, false);
    pdf.fill(1, 1, 1); pdf.text(docTitle, pdf.MarginL + 10, titleB + 7, 11, true);
    pdf.fill(0.8, 0.88, 0.98); pdf.text(copyLabel, pdf.PageW - pdf.MarginR - 10, titleB + 7.5, 8, true, "right");
    pdf.Y = titleB;

    const boxH = 82, boxB = pdf.Y - boxH, leftW = 295, rightW = pdf.ContentW - leftW;
    pdf.fill(1, 1, 1); pdf.stroke(0.55, 0.62, 0.72);
    pdf.rect(pdf.MarginL, boxB, pdf.ContentW, boxH, true, true, 0.7);
    pdf.line(pdf.MarginL + leftW, pdf.Y, pdf.MarginL + leftW, boxB, 0.7);

    const logoName = await pdf.addImage(s.CompanyLogoDataUrl, 160, 160);
    if (logoName) {
      pdf.fill(1, 1, 1); pdf.stroke(0.8, 0.84, 0.9);
      pdf.rect(pdf.MarginL + 8, pdf.Y - 54, 46, 46, true, true, 0.6);
      pdf.drawImageFit(logoName, pdf.MarginL + 10, pdf.Y - 52, 42, 42);
    } else {
      const [r, g, b] = hexToRgb01(s.LogoColor);
      pdf.fill(r, g, b); pdf.rect(pdf.MarginL + 8, pdf.Y - 54, 46, 46, true, false);
      pdf.fill(1, 1, 1);
      pdf.text(String(s.LogoMonogram || "PB").slice(0, 3).toUpperCase(), pdf.MarginL + 31, pdf.Y - 36, 14, true, "center");
    }

    const compX = pdf.MarginL + 62, compMaxW = leftW - 70;
    pdf.fill(0.06, 0.1, 0.18); pdf.text(s.CompanyName, compX, pdf.Y - 15, 10.5, true, "left", compMaxW);
    pdf.fill(0.25, 0.3, 0.38);
    const addrLines = pdf.wrap(s.CompanyAddress, 7.6, compMaxW);
    for (let i = 0; i < Math.min(2, addrLines.length); i++) pdf.text(addrLines[i], compX, pdf.Y - 27 - i * 9.5, 7.6);
    pdf.fill(0.12, 0.16, 0.24);
    pdf.text("GSTIN/UIN: " + (s.CompanyGSTIN || "-"), pdf.MarginL + 8, boxB + 27, 7.8, true, "left", leftW - 14);
    pdf.text("State: " + (s.CompanyState || "-"), pdf.MarginL + 8, boxB + 16.5, 7.6, false, "left", leftW - 14);
    pdf.fill(0.3, 0.35, 0.44);
    pdf.text(`Ph: ${s.CompanyPhone || "-"} | Email: ${s.CompanyEmail || "-"}`, pdf.MarginL + 8, boxB + 6.5, 7.3, false, "left", leftW - 14);

    const rx = pdf.MarginL + leftW, colW = rightW / 2;
    const rows = Math.max(2, Math.floor((metaPairs.length + 3) / 4));
    const rowH = boxH / rows;
    pdf.stroke(0.7, 0.75, 0.82);
    pdf.line(rx + colW, pdf.Y, rx + colW, boxB, 0.55);
    for (let r = 1; r < rows; r++) pdf.line(rx, pdf.Y - r * rowH, rx + rightW, pdf.Y - r * rowH, 0.55);
    for (let idx = 0; idx < metaPairs.length / 2; idx++) {
      const r = Math.floor(idx / 2), c = idx % 2;
      const cx = rx + c * colW + 6, cyTop = pdf.Y - r * rowH;
      pdf.fill(0.4, 0.46, 0.54); pdf.text(metaPairs[idx * 2], cx, cyTop - 9.5, 6.8, true, "left", colW - 10);
      pdf.fill(0.06, 0.1, 0.18); pdf.text(metaPairs[idx * 2 + 1], cx, cyTop - 20, 8, true, "left", colW - 10);
    }
    pdf.Y = boxB;
  }

  function drawOfflinePartiesGrid(pdf, billTitle, billName, billAddr, billGstin, billState, shipTitle, shipName, shipAddr, shipState, shipContact) {
    const halfW = pdf.ContentW / 2, boxH = 74, bot = pdf.Y - boxH;
    pdf.fill(0.98, 0.99, 1); pdf.stroke(0.55, 0.62, 0.72);
    pdf.rect(pdf.MarginL, bot, pdf.ContentW, boxH, true, true, 0.7);
    pdf.line(pdf.MarginL + halfW, pdf.Y, pdf.MarginL + halfW, bot, 0.7);

    pdf.fill(0.35, 0.42, 0.52); pdf.text(billTitle, pdf.MarginL + 8, pdf.Y - 11, 7.2, true);
    pdf.fill(0.05, 0.08, 0.14); pdf.text(billName, pdf.MarginL + 8, pdf.Y - 23, 8.8, true, "left", halfW - 16);
    pdf.fill(0.22, 0.28, 0.36);
    const bl = pdf.wrap(billAddr, 7.6, halfW - 16);
    for (let i = 0; i < Math.min(2, bl.length); i++) pdf.text(bl[i], pdf.MarginL + 8, pdf.Y - 34 - i * 9.5, 7.6);
    pdf.fill(0.1, 0.15, 0.24);
    pdf.text("GSTIN/UIN: " + (billGstin || "Unregistered / N/A"), pdf.MarginL + 8, bot + 15, 7.6, true);
    pdf.text("State: " + (billState || "-"), pdf.MarginL + 8, bot + 5.5, 7.5);

    const sx = pdf.MarginL + halfW;
    pdf.fill(0.35, 0.42, 0.52); pdf.text(shipTitle, sx + 8, pdf.Y - 11, 7.2, true);
    pdf.fill(0.05, 0.08, 0.14); pdf.text(shipName, sx + 8, pdf.Y - 23, 8.8, true, "left", halfW - 16);
    pdf.fill(0.22, 0.28, 0.36);
    const sl = pdf.wrap(shipAddr, 7.6, halfW - 16);
    for (let i = 0; i < Math.min(2, sl.length); i++) pdf.text(sl[i], sx + 8, pdf.Y - 34 - i * 9.5, 7.6);
    pdf.fill(0.1, 0.15, 0.24);
    pdf.text("Destination State: " + (shipState || "-"), sx + 8, bot + 15, 7.6, true, "left", halfW - 16);
    pdf.text("Contact: " + (shipContact || "-"), sx + 8, bot + 5.5, 7.5, false, "left", halfW - 16);
    pdf.Y = bot;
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

  async function exportOfflinePdf(kind, id, filters, snapshotDb = null) {
    const db = snapshotDb || loadDb();
    const s = db.Settings || {};
    const pdf = createPdfBuilder();
    let fname = "Report.pdf";

    if (kind === "challan") {
      const ch = db.Challans.find((c) => c.ChallanId === id);
      if (!ch) throw new Error("Challan not found.");
      fname = `Challan_${ch.ChallanId}.pdf`;
      const poRefs = Array.from(new Set((ch.Items || []).map((i) => i.PONumber).filter(Boolean))).join(", ") || "-";
      await drawOfflineDocHeader(pdf, s, "DELIVERY CHALLAN", "ORIGINAL FOR CONSIGNEE | NON-COMMERCIAL (NO RATES)", [
        "Challan No.", ch.ChallanNo || ch.ChallanId,
        "Dated", ch.ChallanDate || "-",
        "Buyer PO Ref.", poRefs,
        "Place of Supply", ch.State || "-",
        "Vehicle No.", ch.VehicleNo || "-",
        "Transporter / LR", `${ch.Transporter || "-"} (${ch.LRNumber || "-"})`
      ]);
      drawOfflinePartiesGrid(pdf,
        "CONSIGNEE / BILL-TO PARTY", ch.BillToName, ch.BillToAddress, ch.BillToGSTIN, ch.State,
        "DELIVERY ADDRESS / SHIP-TO SITE", ch.ShipToName, ch.ShipToAddress, ch.ShipToState || ch.State, ch.ShipToContact);

      const stripB = pdf.Y - 18;
      pdf.fill(0.95, 0.96, 0.98); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, stripB, pdf.ContentW, 18, true, true, 0.6);
      pdf.fill(0.15, 0.22, 0.34);
      pdf.text("Dispatch Purpose: Material Supply Against PO (Non-Commercial - Rates & Values Omitted)", pdf.MarginL + 8, stripB + 6, 7.5, true);
      pdf.text("Status: " + (ch.Status || "Dispatched"), pdf.PageW - pdf.MarginR - 8, stripB + 6, 7.5, true, "right");
      pdf.Y = stripB - 6;

      const cols = [24, 72, 52, 184, 46, 36, 54, 59];
      const hdrs = ["S.No", "PO Ref", "Code", "Description of Goods", "HSN/SAC", "Unit", "Disp. Qty", "Remarks"];
      const drawHdr = () => {
        const hb = pdf.Y - 20;
        pdf.fill(0.91, 0.94, 0.97); pdf.stroke(0.55, 0.62, 0.72);
        pdf.rect(pdf.MarginL, hb, pdf.ContentW, 20, true, true, 0.65);
        pdf.drawVCols(pdf.Y, hb, cols);
        pdf.fill(0.08, 0.12, 0.2);
        let cx = pdf.MarginL;
        cols.forEach((w, c) => {
          const right = c === 6;
          pdf.text(hdrs[c], right ? cx + w - 4 : cx + 4, hb + 6.5, 7.6, true, right ? "right" : "left");
          cx += w;
        });
        pdf.Y = hb;
      };
      drawHdr();
      let totQty = 0;
      (ch.Items || []).forEach((item, i) => {
        totQty += Number(item.DispatchQty || 0);
        const dl = pdf.wrap(item.MaterialName, 7.8, cols[3] - 8);
        const lc = Math.max(1, Math.min(3, dl.length));
        const rh = 11 + lc * 10;
        pdf.ensureSpace(rh + 30, drawHdr);
        const rt = pdf.Y, rb = rt - rh;
        if (i % 2 === 1) { pdf.fill(0.985, 0.99, 1); pdf.rect(pdf.MarginL, rb, pdf.ContentW, rh, true, false); }
        pdf.stroke(0.72, 0.77, 0.84); pdf.line(pdf.MarginL, rb, pdf.MarginL + pdf.ContentW, rb, 0.45);
        pdf.drawVCols(rt, rb, cols);
        pdf.fill(0.08, 0.12, 0.2);
        const cy = rt - 12;
        pdf.text(String(i + 1), pdf.MarginL + 4, cy, 7.8);
        pdf.text(item.PONumber || item.OrderId, pdf.MarginL + cols[0] + 4, cy, 7.6, false, "left", cols[1] - 6);
        pdf.text(item.ItemCode || "-", pdf.MarginL + cols[0] + cols[1] + 4, cy, 7.6, false, "left", cols[2] - 6);
        const descX = pdf.MarginL + cols[0] + cols[1] + cols[2] + 4;
        for (let l = 0; l < lc; l++) pdf.text(dl[l], descX, cy - l * 10, 7.8, l === 0);
        const xHsn = descX + cols[3];
        pdf.text(item.HSNCode || "-", xHsn, cy, 7.6, false, "left", cols[4] - 6);
        pdf.text(item.Unit || "Nos", xHsn + cols[4], cy, 7.6, false, "left", cols[5] - 6);
        pdf.text(String(item.DispatchQty || 0), xHsn + cols[4] + cols[5] + cols[6] - 8, cy, 8, true, "right");
        pdf.text(item.Remarks || "", xHsn + cols[4] + cols[5] + cols[6], cy, 7.4, false, "left", cols[7] - 6);
        pdf.Y = rb;
      });
      const totB = pdf.Y - 22;
      pdf.fill(0.93, 0.95, 0.98); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, totB, pdf.ContentW, 22, true, true, 0.65);
      pdf.fill(0.08, 0.12, 0.2);
      pdf.text(`Total Line Items: ${(ch.Items || []).length} | Commercial Value: NOT APPLICABLE (RATE-FREE CHALLAN)`, pdf.MarginL + 8, totB + 7.5, 7.8, true);
      const qRight = pdf.MarginL + cols.slice(0, 7).reduce((a, b) => a + b, 0) - 4;
      pdf.text("Total Qty: " + totQty, qRight, totB + 7.5, 8.2, true, "right");
      pdf.Y = totB - 8;

      pdf.ensureSpace(112);
      const noteB = pdf.Y - 28;
      pdf.fill(0.98, 0.99, 1); pdf.stroke(0.65, 0.7, 0.78);
      pdf.rect(pdf.MarginL, noteB, pdf.ContentW, 28, true, true, 0.55);
      pdf.fill(0.18, 0.24, 0.34);
      pdf.text("Dispatch Instructions / Notes:", pdf.MarginL + 8, pdf.Y - 10, 7.5, true);
      pdf.text(ch.Notes || "Goods dispatched in good order against client purchase order. Commercial Tax Invoice follows separately.", pdf.MarginL + 8, pdf.Y - 21, 7.5, false, "left", pdf.ContentW - 16);
      pdf.Y = noteB;

      const sigB = pdf.Y - 78, halfW = pdf.ContentW / 2, rx = pdf.MarginL + halfW;
      pdf.fill(1, 1, 1); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, sigB, pdf.ContentW, 78, true, true, 0.7);
      pdf.line(rx, pdf.Y, rx, sigB, 0.7);
      pdf.fill(0.15, 0.22, 0.34); pdf.text("RECEIVER'S ACKNOWLEDGEMENT", pdf.MarginL + 8, pdf.Y - 12, 7.6, true);
      pdf.fill(0.32, 0.38, 0.46);
      pdf.text("Received the above materials in good condition.", pdf.MarginL + 8, pdf.Y - 23, 7.4);
      pdf.text("Name & Mobile: _____________________________", pdf.MarginL + 8, sigB + 22, 7.5);
      pdf.text("Receiver Signature & Stamp         Date: _________", pdf.MarginL + 8, sigB + 8, 7.5, true);

      pdf.fill(0.1, 0.14, 0.22);
      pdf.text("For " + s.CompanyName, rx + halfW - 8, pdf.Y - 12, 7.8, true, "right", halfW - 16);
      const sigName = await pdf.addImage(s.SignatureDataUrl, 180, 70);
      if (sigName) pdf.drawImageFit(sigName, rx + halfW - 130, sigB + 26, 118, 34);
      pdf.text(s.SignatoryName || "Authorized Signatory", rx + halfW - 8, sigB + 15, 7.8, true, "right", halfW - 16);
      pdf.fill(0.38, 0.44, 0.52);
      pdf.text(s.SignatoryTitle || "Authorized Signatory", rx + halfW - 8, sigB + 5.5, 6.8, false, "right", halfW - 16);
    } else if (kind === "invoice") {
      const inv = db.Invoices.find((i) => i.InvoiceId === id);
      if (!inv) throw new Error("Invoice not found.");
      ensureIrnMetadata(inv, s.CompanyGSTIN);
      fname = `Invoice_${inv.InvoiceId}.pdf`;
      const isIntra = inv.TaxType === "CGST+SGST";
      const poRefs = Array.from(new Set((inv.Items || []).map((i) => i.PONumber).filter(Boolean))).join(", ") || "-";

      await drawOfflineDocHeader(pdf, s, "TAX INVOICE", "ORIGINAL FOR RECIPIENT | GST e-INVOICE", [
        "Invoice No.", inv.InvoiceNo || inv.InvoiceId,
        "Invoice Date", inv.InvoiceDate || "-",
        "Due Date", inv.DueDate || "-",
        "Buyer's PO Ref.", poRefs,
        "Place of Supply", inv.State || "-",
        "Tax Regime", `${inv.TaxType} (Delivered Only)`
      ]);

      const irnH = 68, irnB = pdf.Y - irnH, qrSize = 62, qrX = pdf.PageW - pdf.MarginR - qrSize - 4, irnTW = qrX - pdf.MarginL - 12;
      pdf.fill(0.975, 0.985, 1); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, irnB, pdf.ContentW, irnH, true, true, 0.7);
      pdf.fill(0.15, 0.23, 0.36); pdf.text("e-INVOICE DETAILS (GOVT. IRP COMPLIANCE)", pdf.MarginL + 8, pdf.Y - 12, 7.2, true);
      pdf.fill(0.06, 0.1, 0.18);
      pdf.text("IRN:", pdf.MarginL + 8, pdf.Y - 25, 7.8, true);
      pdf.text(inv.IRN || "-", pdf.MarginL + 32, pdf.Y - 25, 7.4, true, "left", irnTW - 26);
      pdf.text("Ack No.: " + (inv.AckNo || "-"), pdf.MarginL + 8, pdf.Y - 39, 7.8, true);
      pdf.text("Ack Date: " + (inv.AckDate || inv.InvoiceDate || "-"), pdf.MarginL + 190, pdf.Y - 39, 7.8, true);
      pdf.fill(0.32, 0.38, 0.48);
      pdf.text("QR Payload: Seller GSTIN | Buyer GSTIN | Doc No | Date | Total Value | HSN | IRN", pdf.MarginL + 8, irnB + 8, 6.9, false, "left", irnTW);
      pdf.drawQr(buildGstQrPayload(inv, s), qrX, irnB + 3, qrSize);
      pdf.Y = irnB;

      drawOfflinePartiesGrid(pdf,
        "BUYER / BILL-TO PARTY", inv.BillToName, inv.BillToAddress, inv.BillToGSTIN, inv.State,
        "CONSIGNEE / SHIP-TO SITE", inv.ShipToName, inv.ShipToAddress, inv.State, "");
      pdf.Y -= 6;

      const cols = [20, 158, 40, 56, 54, 58, 32, 50, 59];
      const hdrs = ["#", "Description & PO Ref", "HSN/SAC", "Qty", "Rate", "Taxable", "GST%", "Tax Amt", "Total"];
      const drawHdr = () => {
        const hb = pdf.Y - 20;
        pdf.fill(0.91, 0.94, 0.97); pdf.stroke(0.55, 0.62, 0.72);
        pdf.rect(pdf.MarginL, hb, pdf.ContentW, 20, true, true, 0.65);
        pdf.drawVCols(pdf.Y, hb, cols);
        pdf.fill(0.08, 0.12, 0.2);
        let cx = pdf.MarginL;
        cols.forEach((w, c) => {
          const right = c >= 3;
          pdf.text(hdrs[c], right ? cx + w - 3 : cx + 3, hb + 6.5, 7.2, true, right ? "right" : "left");
          cx += w;
        });
        pdf.Y = hb;
      };
      drawHdr();
      (inv.Items || []).forEach((item, i) => {
        const dl = pdf.wrap(item.MaterialName, 7.6, cols[1] - 8);
        const lc = Math.max(1, Math.min(2, dl.length));
        const rh = 19 + lc * 9.5;
        pdf.ensureSpace(rh + 30, drawHdr);
        const rt = pdf.Y, rb = rt - rh;
        if (i % 2 === 1) { pdf.fill(0.985, 0.99, 1); pdf.rect(pdf.MarginL, rb, pdf.ContentW, rh, true, false); }
        pdf.stroke(0.72, 0.77, 0.84); pdf.line(pdf.MarginL, rb, pdf.MarginL + pdf.ContentW, rb, 0.45);
        pdf.drawVCols(rt, rb, cols);
        pdf.fill(0.08, 0.12, 0.2);
        const cy = rt - 11;
        pdf.text(String(i + 1), pdf.MarginL + 3, cy, 7.5);
        const descX = pdf.MarginL + cols[0] + 3;
        for (let l = 0; l < lc; l++) pdf.text(dl[l], descX, cy - l * 9.5, 7.6, l === 0);
        pdf.fill(0.38, 0.44, 0.52); pdf.text("PO: " + (item.PONumber || item.OrderId), descX, rb + 4.5, 6.8);
        pdf.fill(0.08, 0.12, 0.2);
        let cx = pdf.MarginL + cols[0] + cols[1];
        pdf.text(item.HSNCode || "-", cx + 3, cy, 7.4, false, "left", cols[2] - 5); cx += cols[2];
        pdf.text(`${item.Qty || 0} ${item.Unit || "Nos"}`, cx + cols[3] - 3, cy, 7.4, false, "right", cols[3] - 5); cx += cols[3];
        pdf.text(fmtNumPdf(item.SellingRate), cx + cols[4] - 3, cy, 7.5, false, "right"); cx += cols[4];
        pdf.text(fmtNumPdf(item.TaxableValue), cx + cols[5] - 3, cy, 7.5, false, "right"); cx += cols[5];
        pdf.text(String(item.TaxPct) + "%", cx + cols[6] - 3, cy, 7.4, false, "right"); cx += cols[6];
        pdf.text(fmtNumPdf(item.TaxAmount), cx + cols[7] - 3, cy, 7.5, false, "right"); cx += cols[7];
        pdf.text(fmtNumPdf(item.LineTotal), cx + cols[8] - 3, cy, 7.6, true, "right");
        pdf.Y = rb;
      });

      pdf.ensureSpace(112);
      const sumH = 98, sumB = pdf.Y - sumH, leftSumW = 307, rx = pdf.MarginL + leftSumW;
      pdf.fill(0.985, 0.99, 1); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, sumB, pdf.ContentW, sumH, true, true, 0.7);
      pdf.line(rx, pdf.Y, rx, sumB, 0.7);
      pdf.fill(0.35, 0.42, 0.52); pdf.text("AMOUNT CHARGEABLE (IN WORDS)", pdf.MarginL + 8, pdf.Y - 11, 7, true);
      pdf.fill(0.06, 0.1, 0.18);
      const wl = pdf.wrap(amountInWordsInr(inv.GrandTotal), 8, leftSumW - 16);
      for (let i = 0; i < Math.min(2, wl.length); i++) pdf.text(wl[i], pdf.MarginL + 8, pdf.Y - 22 - i * 10, 8, true);
      pdf.stroke(0.75, 0.8, 0.86); pdf.line(pdf.MarginL, pdf.Y - 40, rx, pdf.Y - 40, 0.55);
      pdf.fill(0.35, 0.42, 0.52); pdf.text("COMPANY BANK DETAILS", pdf.MarginL + 8, pdf.Y - 51, 7, true);
      pdf.fill(0.1, 0.15, 0.24);
      pdf.text(`Bank: ${s.BankName || "-"} | Branch: ${s.BankBranch || "-"}`, pdf.MarginL + 8, pdf.Y - 63, 7.5, false, "left", leftSumW - 14);
      pdf.text(`A/C No.: ${s.BankAccountNo || "-"} | IFSC: ${s.BankIFSC || "-"}`, pdf.MarginL + 8, pdf.Y - 75, 7.6, true, "left", leftSumW - 14);
      pdf.fill(0.3, 0.35, 0.44); pdf.text("Beneficiary: " + s.CompanyName, pdf.MarginL + 8, sumB + 7, 7.3, false, "left", leftSumW - 14);

      const totRow = (lbl, val, yOff, bold) => {
        pdf.fill(0.12, 0.16, 0.24);
        pdf.text(lbl, rx + 8, pdf.Y - yOff, bold ? 8.5 : 7.8, bold);
        pdf.text(val, pdf.PageW - pdf.MarginR - 8, pdf.Y - yOff, bold ? 8.5 : 7.8, bold, "right");
      };
      const totTax = Number(inv.CGSTAmount || 0) + Number(inv.SGSTAmount || 0) + Number(inv.IGSTAmount || 0);
      totRow("Taxable Value:", fmtMoneyPdf(inv.Subtotal), 15, false);
      if (isIntra) {
        totRow("Add: CGST:", fmtMoneyPdf(inv.CGSTAmount), 29, false);
        totRow("Add: SGST:", fmtMoneyPdf(inv.SGSTAmount), 43, false);
      } else {
        totRow("Add: IGST:", fmtMoneyPdf(inv.IGSTAmount), 29, false);
        totRow("Tax Regime:", "Inter-State IGST", 43, false);
      }
      totRow("Total Tax Amount:", fmtMoneyPdf(totTax), 57, false);
      pdf.line(rx, pdf.Y - 66, pdf.PageW - pdf.MarginR, pdf.Y - 66, 0.7);
      totRow("Total Invoice Value:", fmtMoneyPdf(inv.GrandTotal), 83, true);
      pdf.Y = sumB - 8;

      const hsnMap = new Map();
      (inv.Items || []).forEach((it) => {
        const k = `${it.HSNCode || "-"}|${it.TaxPct}`;
        const cur = hsnMap.get(k) || { hsn: it.HSNCode || "-", rate: Number(it.TaxPct || 0), taxable: 0, tax: 0 };
        cur.taxable += Number(it.TaxableValue || 0); cur.tax += Number(it.TaxAmount || 0);
        hsnMap.set(k, cur);
      });
      const hsnGroups = Array.from(hsnMap.values());
      if (hsnGroups.length > 0) {
        pdf.ensureSpace(38 + hsnGroups.length * 15);
        const hCols = isIntra ? [92, 115, 105, 105, 110] : [120, 140, 130, 137];
        const hHdrs = isIntra
          ? ["HSN / SAC", "Taxable Value", "CGST (Rate & Amt)", "SGST (Rate & Amt)", "Total Tax Amt"]
          : ["HSN / SAC", "Taxable Value", "IGST (Rate & Amt)", "Total Tax Amt"];
        const hTop = pdf.Y, hHdrB = hTop - 17;
        pdf.fill(0.91, 0.94, 0.97); pdf.stroke(0.65, 0.7, 0.78);
        pdf.rect(pdf.MarginL, hHdrB, pdf.ContentW, 17, true, true, 0.55);
        pdf.drawVCols(hTop, hHdrB, hCols);
        pdf.fill(0.1, 0.14, 0.22);
        let cx = pdf.MarginL;
        hCols.forEach((w, c) => { pdf.text(hHdrs[c], c === 0 ? cx + 6 : cx + w - 6, hHdrB + 5.5, 7.2, true, c === 0 ? "left" : "right"); cx += w; });
        pdf.Y = hHdrB;
        hsnGroups.forEach((hg) => {
          const rb = pdf.Y - 15;
          pdf.stroke(0.75, 0.8, 0.86); pdf.line(pdf.MarginL, rb, pdf.MarginL + pdf.ContentW, rb, 0.45);
          pdf.drawVCols(pdf.Y, rb, hCols);
          pdf.fill(0.12, 0.16, 0.24);
          cx = pdf.MarginL;
          pdf.text(hg.hsn, cx + 6, rb + 4.5, 7.3); cx += hCols[0];
          pdf.text(fmtNumPdf(hg.taxable), cx + hCols[1] - 6, rb + 4.5, 7.3, false, "right"); cx += hCols[1];
          if (isIntra) {
            const halfR = hg.rate / 2, cg = Math.round((hg.tax / 2) * 100) / 100, sg = hg.tax - cg;
            pdf.text(`${halfR}% (${fmtNumPdf(cg)})`, cx + hCols[2] - 6, rb + 4.5, 7.2, false, "right"); cx += hCols[2];
            pdf.text(`${halfR}% (${fmtNumPdf(sg)})`, cx + hCols[3] - 6, rb + 4.5, 7.2, false, "right"); cx += hCols[3];
            pdf.text(fmtNumPdf(hg.tax), cx + hCols[4] - 6, rb + 4.5, 7.3, true, "right");
          } else {
            pdf.text(`${hg.rate}% (${fmtNumPdf(hg.tax)})`, cx + hCols[2] - 6, rb + 4.5, 7.2, false, "right"); cx += hCols[2];
            pdf.text(fmtNumPdf(hg.tax), cx + hCols[3] - 6, rb + 4.5, 7.3, true, "right");
          }
          pdf.Y = rb;
        });
        pdf.Y -= 8;
      }

      pdf.ensureSpace(100);
      const hasRem = Boolean(inv.Remarks && String(inv.Remarks).trim());
      const declH = hasRem ? 92 : 80, declB = pdf.Y - declH, dLeftW = 335, dRx = pdf.MarginL + dLeftW, dRightW = pdf.ContentW - dLeftW;
      pdf.fill(1, 1, 1); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, declB, pdf.ContentW, declH, true, true, 0.7);
      pdf.line(dRx, pdf.Y, dRx, declB, 0.7);

      let ty = pdf.Y - 12;
      if (hasRem) {
        pdf.fill(0.11, 0.25, 0.56); pdf.text("INVOICE REMARKS:", pdf.MarginL + 8, ty, 7.4, true); ty -= 10;
        pdf.fill(0.12, 0.16, 0.24);
        const rl = pdf.wrap(String(inv.Remarks).trim(), 7.3, dLeftW - 16);
        for (let i = 0; i < Math.min(2, rl.length); i++) { pdf.text(rl[i], pdf.MarginL + 8, ty, 7.3); ty -= 9.5; }
        ty -= 3;
      }
      pdf.fill(0.12, 0.16, 0.24); pdf.text("DECLARATION & TERMS:", pdf.MarginL + 8, ty, 7.4, true);
      pdf.fill(0.28, 0.34, 0.42);
      const termsTxt = "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct. " + (s.InvoiceTerms || "") + (inv.Notes ? " | Note: " + inv.Notes : "");
      const tl = pdf.wrap(termsTxt, 7.1, dLeftW - 16);
      for (let i = 0; i < Math.min(hasRem ? 3 : 5, tl.length); i++) pdf.text(tl[i], pdf.MarginL + 8, ty - 11 - i * 9.5, 7.1);

      pdf.fill(0.08, 0.12, 0.2); pdf.text("For " + s.CompanyName, dRx + dRightW - 8, pdf.Y - 12, 7.8, true, "right", dRightW - 14);
      const sigName = await pdf.addImage(s.SignatureDataUrl, 180, 70);
      if (sigName) pdf.drawImageFit(sigName, dRx + 16, declB + 25, dRightW - 32, 36);
      pdf.text(s.SignatoryName || "Authorized Signatory", dRx + dRightW - 8, declB + 15, 7.6, true, "right", dRightW - 14);
      pdf.fill(0.38, 0.44, 0.52); pdf.text(s.SignatoryTitle || "Authorized Signatory", dRx + dRightW - 8, declB + 5.5, 6.8, false, "right", dRightW - 14);
    } else {
      fname = "Profitability_Report.pdf";
      const opts = filters || {};
      const active = db.Procurement.filter((p) => p.DeliveryStatus !== "Cancelled");
      const pur = active.reduce((acc, p) => acc + p.PurchaseTotal, 0);
      const sal = active.reduce((acc, p) => acc + p.SalesTotal, 0);
      const prf = sal - pur;
      await drawOfflineDocHeader(pdf, s, "PROFITABILITY REPORT", "PROCUREMENT & BILLING", [
        "Active Orders", String(active.length),
        "Total Orders", String(db.Procurement.length),
        "Active Purchase", fmtMoneyPdf(pur),
        "Active Sales", fmtMoneyPdf(sal),
        "Net Profit / Loss", fmtMoneyPdf(prf),
        "Margin %", (sal > 0 ? ((prf / sal) * 100).toFixed(2) : "0.00") + "%"
      ]);
      pdf.Y -= 8;
      const cols = [52, 130, 140, 75, 65, 65];
      const hdrs = ["Order ID", "Client", "Material", "Purchase", "Sales", "P/L & Status"];
      const hb = pdf.Y - 20;
      pdf.fill(0.91, 0.94, 0.97); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, hb, pdf.ContentW, 20, true, true, 0.65);
      pdf.drawVCols(pdf.Y, hb, cols);
      pdf.fill(0.08, 0.12, 0.2);
      let cx = pdf.MarginL;
      cols.forEach((w, c) => { pdf.text(hdrs[c], c >= 3 ? cx + w - 4 : cx + 4, hb + 6.5, 7.5, true, c >= 3 ? "right" : "left"); cx += w; });
      pdf.Y = hb;
      db.Procurement.forEach((p, idx) => {
        pdf.ensureSpace(22);
        const rb = pdf.Y - 18;
        if (idx % 2 === 1) { pdf.fill(0.985, 0.99, 1); pdf.rect(pdf.MarginL, rb, pdf.ContentW, 18, true, false); }
        pdf.stroke(0.72, 0.77, 0.84); pdf.line(pdf.MarginL, rb, pdf.MarginL + pdf.ContentW, rb, 0.45);
        pdf.drawVCols(pdf.Y, rb, cols);
        pdf.fill(0.08, 0.12, 0.2);
        let x = pdf.MarginL;
        pdf.text(p.OrderId, x + 4, rb + 6, 7.5, true); x += cols[0];
        pdf.text(p.ClientName, x + 4, rb + 6, 7.4, false, "left", cols[1] - 6); x += cols[1];
        pdf.text(p.MaterialName, x + 4, rb + 6, 7.4, false, "left", cols[2] - 6); x += cols[2];
        pdf.text(fmtNumPdf(p.PurchaseTotal), x + cols[3] - 4, rb + 6, 7.4, false, "right"); x += cols[3];
        pdf.text(fmtNumPdf(p.SalesTotal), x + cols[4] - 4, rb + 6, 7.4, false, "right"); x += cols[4];
        pdf.text(fmtNumPdf(p.ProfitLoss), x + cols[5] - 4, rb + 6, 7.4, true, "right");
        pdf.Y = rb;
      });
      pdf.Y -= 10;
      pdf.ensureSpace(88);
      const rb = pdf.Y - 78, rx = pdf.MarginL + 340;
      pdf.fill(1, 1, 1); pdf.stroke(0.55, 0.62, 0.72);
      pdf.rect(pdf.MarginL, rb, pdf.ContentW, 78, true, true, 0.7);
      pdf.line(rx, pdf.Y, rx, rb, 0.7);
      pdf.fill(0.12, 0.16, 0.24); pdf.text("MANUAL REMARKS / AUDIT NOTES:", pdf.MarginL + 8, pdf.Y - 12, 7.5, true);
      const rl = pdf.wrap(opts.remarks || "No manual remarks entered.", 7.5, 324);
      for (let i = 0; i < Math.min(5, rl.length); i++) pdf.text(rl[i], pdf.MarginL + 8, pdf.Y - 24 - i * 10, 7.5);
      pdf.text("For " + s.CompanyName, pdf.PageW - pdf.MarginR - 8, pdf.Y - 12, 7.5, true, "right", 175);
      const sigData = opts.signatureDataUrl || s.SignatureDataUrl || "";
      const sigName = await pdf.addImage(sigData, 180, 70);
      if (sigName) pdf.drawImageFit(sigName, rx + 16, rb + 24, 155, 36);
      pdf.text(opts.signatoryName || s.SignatoryName || "Authorized Signatory", pdf.PageW - pdf.MarginR - 8, rb + 14, 7.5, true, "right");
      pdf.text(opts.signatoryTitle || s.SignatoryTitle || "", pdf.PageW - pdf.MarginR - 8, rb + 5, 6.8, false, "right");
    }

    const blob = pdf.buildBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function downloadOfflineXlsx(snapshotDb = null) {
    const blob = exportOfflineXlsx(snapshotDb);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "Procurement_Billing_Phone_DB.xlsx"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportBackupJson() {
    const blob = new Blob([JSON.stringify(loadDb(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "ProcureBill_Phone_Backup.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function importBackupJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || !Array.isArray(parsed.Procurement) || !Array.isArray(parsed.Clients)) {
      throw new Error("Invalid backup JSON file.");
    }
    saveDb(parsed);
    return buildPayload(parsed);
  }

  // ---- Compact ISO/IEC 18004 QR Code Generator (Byte Mode, ECC L, V1..V10) & SHA-256 IRN ----
  function sha256HexSync(str) {
    const bytes = new TextEncoder().encode(str || "");
    const K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const bitLen = bytes.length * 8;
    const padLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const msg = new Uint8Array(padLen);
    msg.set(bytes);
    msg[bytes.length] = 0x80;
    const dv = new DataView(msg.buffer);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    const rr = (x, n) => (x >>> n) | (x << (32 - n));
    const W = new Uint32Array(64);
    for (let i = 0; i < padLen; i += 64) {
      for (let t = 0; t < 16; t++) W[t] = dv.getUint32(i + t * 4, false);
      for (let t = 16; t < 64; t++) {
        const s0 = rr(W[t-15],7) ^ rr(W[t-15],18) ^ (W[t-15] >>> 3);
        const s1 = rr(W[t-2],17) ^ rr(W[t-2],19) ^ (W[t-2] >>> 10);
        W[t] = (W[t-16] + s0 + W[t-7] + s1) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = rr(e,6) ^ rr(e,11) ^ rr(e,25);
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
        const S0 = rr(a,2) ^ rr(a,13) ^ rr(a,22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H = H.map((v, idx) => (v + [a,b,c,d,e,f,g,h][idx]) >>> 0);
    }
    return H.map((v) => v.toString(16).padStart(8, "0")).join("");
  }

  function ensureIrnMetadata(inv, sellerGstin) {
    if (!inv.IRN) {
      inv.IRN = sha256HexSync(`${String(sellerGstin || "").trim().toUpperCase()}|INV|${String(inv.InvoiceNo || inv.InvoiceId || "").trim().toUpperCase()}|${String(inv.InvoiceDate || "").trim()}`);
    }
    if (!inv.AckNo) {
      const digits = String(inv.InvoiceId || "0001").replace(/\D/g, "");
      inv.AckNo = "1126100489" + digits.padStart(5, "0");
    }
    if (!inv.AckDate) inv.AckDate = inv.InvoiceDate || new Date().toISOString().slice(0, 10);
    return inv;
  }

  function buildGstQrPayload(inv, settings) {
    ensureIrnMetadata(inv, settings ? settings.CompanyGSTIN : "");
    const sg = settings && settings.CompanyGSTIN ? settings.CompanyGSTIN.trim() : "";
    const bg = inv.BillToGSTIN ? inv.BillToGSTIN.trim() : "URP";
    const hsn = ((inv.Items || []).find((i) => i.HSNCode) || {}).HSNCode || "9999";
    return `${sg}|${bg}|${String(inv.InvoiceNo || inv.InvoiceId || "").trim()}|${String(inv.InvoiceDate || "").trim()}|${Number(inv.GrandTotal || 0).toFixed(2)}|${(inv.Items || []).length}|${hsn}|${inv.IRN}`;
  }

  const QR_VERSIONS = [
    { v: 1, dc: 19, ecc: 7, g1b: 1, g1d: 19, g2b: 0, g2d: 0, rem: 0, al: [] },
    { v: 2, dc: 34, ecc: 10, g1b: 1, g1d: 34, g2b: 0, g2d: 0, rem: 7, al: [6,18] },
    { v: 3, dc: 55, ecc: 15, g1b: 1, g1d: 55, g2b: 0, g2d: 0, rem: 7, al: [6,22] },
    { v: 4, dc: 80, ecc: 20, g1b: 1, g1d: 80, g2b: 0, g2d: 0, rem: 7, al: [6,26] },
    { v: 5, dc: 108, ecc: 26, g1b: 1, g1d: 108, g2b: 0, g2d: 0, rem: 7, al: [6,30] },
    { v: 6, dc: 136, ecc: 18, g1b: 2, g1d: 68, g2b: 0, g2d: 0, rem: 7, al: [6,34] },
    { v: 7, dc: 156, ecc: 20, g1b: 2, g1d: 78, g2b: 0, g2d: 0, rem: 0, al: [6,22,38] },
    { v: 8, dc: 194, ecc: 24, g1b: 2, g1d: 97, g2b: 0, g2d: 0, rem: 0, al: [6,24,42] },
    { v: 9, dc: 232, ecc: 30, g1b: 2, g1d: 116, g2b: 0, g2d: 0, rem: 0, al: [6,26,46] },
    { v: 10, dc: 274, ecc: 18, g1b: 2, g1d: 68, g2b: 2, g2d: 69, rem: 0, al: [6,28,50] }
  ];
  const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();
  const gfMul = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);
  function rsEcc(data, eccLen) {
    let gen = [1];
    for (let i = 0; i < eccLen; i++) {
      const f = GF_EXP[i], next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j+1] ^= gfMul(gen[j], f); }
      gen = next;
    }
    const rem = new Uint8Array(eccLen);
    for (let k = 0; k < data.length; k++) {
      const lead = data[k] ^ rem[0];
      for (let j = 0; j < eccLen - 1; j++) rem[j] = rem[j + 1];
      rem[eccLen - 1] = 0;
      if (lead) for (let j = 0; j < eccLen; j++) rem[j] ^= gfMul(gen[j + 1], lead);
    }
    return rem;
  }
  function encodeQrMatrix(text) {
    let bytes = new TextEncoder().encode(text || "");
    let spec = QR_VERSIONS.find((s) => 4 + (s.v <= 9 ? 8 : 16) + bytes.length * 8 <= s.dc * 8);
    if (!spec) { spec = QR_VERSIONS[QR_VERSIONS.length - 1]; bytes = bytes.slice(0, 270); }
    const bits = [];
    const pushB = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushB(4, 4); pushB(bytes.length, spec.v <= 9 ? 8 : 16);
    bytes.forEach((b) => pushB(b, 8));
    const totBits = spec.dc * 8;
    pushB(0, Math.min(4, totBits - bits.length));
    while (bits.length % 8) bits.push(0);
    let pad = 0;
    while (bits.length < totBits) pushB((pad++ % 2 === 0) ? 0xec : 0x11, 8);
    const dcw = new Uint8Array(spec.dc);
    for (let i = 0; i < spec.dc; i++) { let v = 0; for (let b = 0; b < 8; b++) v = (v << 1) | bits[i*8+b]; dcw[i] = v; }
    const dBlks = [], eBlks = [];
    let off = 0;
    for (let b = 0; b < spec.g1b; b++) { const blk = dcw.slice(off, off + spec.g1d); off += spec.g1d; dBlks.push(blk); eBlks.push(rsEcc(blk, spec.ecc)); }
    for (let b = 0; b < spec.g2b; b++) { const blk = dcw.slice(off, off + spec.g2d); off += spec.g2d; dBlks.push(blk); eBlks.push(rsEcc(blk, spec.ecc)); }
    const finalBits = [];
    const maxD = Math.max(spec.g1d, spec.g2d);
    for (let i = 0; i < maxD; i++) dBlks.forEach((blk) => { if (i < blk.length) for (let bt = 7; bt >= 0; bt--) finalBits.push((blk[i] >> bt) & 1); });
    for (let i = 0; i < spec.ecc; i++) eBlks.forEach((ecc) => { for (let bt = 7; bt >= 0; bt--) finalBits.push((ecc[i] >> bt) & 1); });
    for (let i = 0; i < spec.rem; i++) finalBits.push(0);

    const sz = spec.v * 4 + 17;
    const mod = Array.from({ length: sz }, () => new Array(sz).fill(false));
    const fn = Array.from({ length: sz }, () => new Array(sz).fill(false));
    const setF = (r, c, d) => { mod[r][c] = d; fn[r][c] = true; };
    const finder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= sz || c < 0 || c >= sz) continue;
        setF(r, c, dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)));
      }
    };
    finder(0, 0); finder(0, sz - 7); finder(sz - 7, 0);
    spec.al.forEach((r) => spec.al.forEach((c) => {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= sz - 9) || (r >= sz - 9 && c <= 8)) return;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setF(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }));
    for (let i = 8; i < sz - 8; i++) { if (!fn[6][i]) setF(6, i, i % 2 === 0); if (!fn[i][6]) setF(i, 6, i % 2 === 0); }
    setF(sz - 8, 8, true);
    for (let i = 0; i < 9; i++) { if (!fn[8][i]) fn[8][i] = true; if (!fn[i][8]) fn[i][8] = true; }
    for (let i = 0; i < 8; i++) { fn[8][sz - 1 - i] = true; fn[sz - 1 - i][8] = true; }
    if (spec.v >= 7) {
      let rem = spec.v; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >> 11) & 1) * 0x1f25);
      const vb = (spec.v << 12) | rem;
      for (let i = 0; i < 18; i++) { const bt = ((vb >> i) & 1) === 1; setF(sz - 11 + (i % 3), Math.floor(i / 3), bt); setF(Math.floor(i / 3), sz - 11 + (i % 3), bt); }
    }
    let bi = 0;
    for (let right = sz - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < sz; vert++) for (let j = 0; j < 2; j++) {
        const col = right - j, up = ((right + 1) & 2) === 0, row = up ? (sz - 1 - vert) : vert;
        if (!fn[row][col] && bi < finalBits.length) mod[row][col] = finalBits[bi++] === 1;
      }
    }
    const apply = (m, mask) => {
      for (let r = 0; r < sz; r++) for (let c = 0; c < sz; c++) {
        if (fn[r][c]) continue;
        let inv = false;
        if (mask === 0) inv = (r + c) % 2 === 0;
        else if (mask === 1) inv = r % 2 === 0;
        else if (mask === 2) inv = c % 3 === 0;
        else if (mask === 3) inv = (r + c) % 3 === 0;
        else if (mask === 4) inv = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        else if (mask === 5) inv = (r * c) % 2 + (r * c) % 3 === 0;
        else if (mask === 6) inv = ((r * c) % 2 + (r * c) % 3) % 2 === 0;
        else inv = ((r + c) % 2 + (r * c) % 3) % 2 === 0;
        if (inv) m[r][c] = !m[r][c];
      }
      const d = (1 << 3) | mask; let rem = d;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537);
      const fmt = ((d << 10) | rem) ^ 0x5412;
      for (let i = 0; i <= 5; i++) m[8][i] = ((fmt >> i) & 1) === 1;
      m[8][7] = ((fmt >> 6) & 1) === 1; m[8][8] = ((fmt >> 7) & 1) === 1; m[7][8] = ((fmt >> 8) & 1) === 1;
      for (let i = 9; i < 15; i++) m[14 - i][8] = ((fmt >> i) & 1) === 1;
      for (let i = 0; i < 8; i++) m[sz - 1 - i][8] = ((fmt >> i) & 1) === 1;
      for (let i = 8; i < 15; i++) m[8][sz - 15 + i] = ((fmt >> i) & 1) === 1;
    };
    let bestM = 0, bestP = 1e9;
    for (let mk = 0; mk < 8; mk++) {
      const cand = mod.map((r) => r.slice());
      apply(cand, mk);
      let p = 0;
      for (let r = 0; r < sz; r++) { let run = 1; for (let c = 1; c < sz; c++) { if (cand[r][c] === cand[r][c-1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      for (let c = 0; c < sz; c++) { let run = 1; for (let r = 1; r < sz; r++) { if (cand[r][c] === cand[r-1][c]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      if (p < bestP) { bestP = p; bestM = mk; }
    }
    apply(mod, bestM);
    return mod;
  }

  function renderQrSvg(text, px = 96) {
    const m = encodeQrMatrix(text);
    const n = m.length;
    const rects = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (m[r][c]) rects.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#0f172a"/>`);
      }
    }
    const vb = n + 4;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${vb} ${vb}" style="background:#fff;border:1px solid #94a3b8;border-radius:4px;display:block;">${rects.join("")}</svg>`;
  }

  global.ProcureLocalEngine = {
    handleRequest,
    exportOfflinePdf,
    downloadOfflineXlsx,
    exportBackupJson,
    importBackupJson,
    sha256HexSync,
    ensureIrnMetadata,
    buildGstQrPayload,
    renderQrSvg
  };
})(window);
