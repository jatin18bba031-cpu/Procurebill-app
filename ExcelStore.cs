using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Xml.Linq;

namespace ProcurementBilling
{
    public class ExcelColumnDef
    {
        public string Name { get; set; }
        public double Width { get; set; }
        public string FormatType { get; set; } // "text", "num", "int", "currency", "pct"
    }

    public class ExcelCellVal
    {
        public string RawValue { get; set; }
        public bool IsNumeric { get; set; }
        public string Formula { get; set; }
        public int StyleIndex { get; set; }
    }

    public class ExcelTableSheetDef
    {
        public string SheetName { get; set; }
        public string TableName { get; set; }
        public int TableId { get; set; }
        public List<ExcelColumnDef> Columns { get; set; }
        public List<List<ExcelCellVal>> Rows { get; set; }
    }

    public class ExcelWorkbookStore
    {
        private readonly string _filePath;
        private readonly object _syncLock = new object();

        private static readonly XNamespace MainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        private static readonly XNamespace RelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        private static readonly XNamespace PkgRelNs = "http://schemas.openxmlformats.org/package/2006/relationships";
        private static readonly XNamespace CtNs = "http://schemas.openxmlformats.org/package/2006/content-types";

        public ExcelWorkbookStore(string filePath)
        {
            _filePath = filePath;
        }

        public string FilePath { get { return _filePath; } }

        public AppDatabase LoadOrInitialize(Func<AppDatabase> seedFactory)
        {
            lock (_syncLock)
            {
                if (!File.Exists(_filePath))
                {
                    var seeded = seedFactory();
                    SaveInternal(seeded);
                    return seeded;
                }
                return LoadInternal();
            }
        }

        public AppDatabase Load()
        {
            lock (_syncLock)
            {
                if (!File.Exists(_filePath))
                    return new AppDatabase();
                return LoadInternal();
            }
        }

        public void Save(AppDatabase db)
        {
            lock (_syncLock)
            {
                SaveInternal(db);
            }
        }

        private static string ColIndexToLetter(int indexZeroBased)
        {
            int dividend = indexZeroBased + 1;
            string colName = string.Empty;
            while (dividend > 0)
            {
                int modulo = (dividend - 1) % 26;
                colName = Convert.ToChar(65 + modulo) + colName;
                dividend = (dividend - modulo) / 26;
            }
            return colName;
        }

        private static int CellRefToColIndex(string cellRef)
        {
            if (string.IsNullOrEmpty(cellRef)) return 0;
            int col = 0;
            foreach (char ch in cellRef)
            {
                if (ch >= 'A' && ch <= 'Z')
                    col = col * 26 + (ch - 'A' + 1);
                else if (ch >= 'a' && ch <= 'z')
                    col = col * 26 + (char.ToUpperInvariant(ch) - 'A' + 1);
                else
                    break;
            }
            return col > 0 ? col - 1 : 0;
        }

        private static string Str(string val) { return val ?? ""; }

        private static decimal Dec(string val)
        {
            decimal d;
            if (decimal.TryParse(val, NumberStyles.Any, CultureInfo.InvariantCulture, out d))
                return d;
            return 0m;
        }

        private static int IntVal(string val)
        {
            decimal d;
            if (decimal.TryParse(val, NumberStyles.Any, CultureInfo.InvariantCulture, out d))
                return (int)Math.Round(d);
            return 0;
        }

        private static ExcelCellVal TextCell(string value, int style = 0)
        {
            return new ExcelCellVal { RawValue = value ?? "", IsNumeric = false, StyleIndex = style };
        }

        private static ExcelCellVal NumCell(decimal value, int style = 2, string formula = null)
        {
            return new ExcelCellVal
            {
                RawValue = value.ToString(CultureInfo.InvariantCulture),
                IsNumeric = true,
                StyleIndex = style,
                Formula = formula
            };
        }

        private AppDatabase LoadInternal()
        {
            var db = new AppDatabase();
            using (var fs = new FileStream(_filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var zip = new ZipArchive(fs, ZipArchiveMode.Read))
            {
                var sharedStrings = ReadSharedStrings(zip);
                var sheetPaths = ReadSheetPaths(zip);

                var settingsRows = ReadSheetRows(zip, sheetPaths, "Settings", sharedStrings);
                if (settingsRows.Count > 1)
                {
                    var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var r in settingsRows.Skip(1))
                    {
                        var k = GetCol(r, 0);
                        if (!string.IsNullOrWhiteSpace(k))
                            map[k.Trim()] = GetCol(r, 1);
                    }
                    if (map.ContainsKey("CompanyName")) db.Settings.CompanyName = map["CompanyName"];
                    if (map.ContainsKey("CompanyAddress")) db.Settings.CompanyAddress = map["CompanyAddress"];
                    if (map.ContainsKey("CompanyGSTIN")) db.Settings.CompanyGSTIN = map["CompanyGSTIN"];
                    if (map.ContainsKey("CompanyState")) db.Settings.CompanyState = map["CompanyState"];
                    if (map.ContainsKey("CompanyPhone")) db.Settings.CompanyPhone = map["CompanyPhone"];
                    if (map.ContainsKey("CompanyEmail")) db.Settings.CompanyEmail = map["CompanyEmail"];
                    if (map.ContainsKey("DefaultTaxPct")) db.Settings.DefaultTaxPct = Dec(map["DefaultTaxPct"]);
                    if (map.ContainsKey("CurrencySymbol")) db.Settings.CurrencySymbol = map["CurrencySymbol"];
                    if (map.ContainsKey("LogoMonogram")) db.Settings.LogoMonogram = map["LogoMonogram"];
                    if (map.ContainsKey("LogoColor")) db.Settings.LogoColor = map["LogoColor"];
                    if (map.ContainsKey("LogoTagline")) db.Settings.LogoTagline = map["LogoTagline"];
                    if (map.ContainsKey("CompanyLogoDataUrl")) db.Settings.CompanyLogoDataUrl = map["CompanyLogoDataUrl"];
                    if (map.ContainsKey("SignatureDataUrl")) db.Settings.SignatureDataUrl = map["SignatureDataUrl"];
                    if (map.ContainsKey("SignatoryName")) db.Settings.SignatoryName = map["SignatoryName"];
                    if (map.ContainsKey("SignatoryTitle")) db.Settings.SignatoryTitle = map["SignatoryTitle"];
                    if (map.ContainsKey("BankName")) db.Settings.BankName = map["BankName"];
                    if (map.ContainsKey("BankAccountNo")) db.Settings.BankAccountNo = map["BankAccountNo"];
                    if (map.ContainsKey("BankIFSC")) db.Settings.BankIFSC = map["BankIFSC"];
                    if (map.ContainsKey("BankBranch")) db.Settings.BankBranch = map["BankBranch"];
                    if (map.ContainsKey("InvoiceTerms")) db.Settings.InvoiceTerms = map["InvoiceTerms"];
                    if (map.ContainsKey("DriveFolderId")) db.Settings.DriveFolderId = map["DriveFolderId"];
                    if (map.ContainsKey("DriveFolderUrl")) db.Settings.DriveFolderUrl = map["DriveFolderUrl"];
                    if (map.ContainsKey("DriveDbFileId")) db.Settings.DriveDbFileId = map["DriveDbFileId"];
                    if (map.ContainsKey("CloudApiUrl")) db.Settings.CloudApiUrl = map["CloudApiUrl"];
                    if (map.ContainsKey("RemoteServerUrl")) db.Settings.RemoteServerUrl = map["RemoteServerUrl"];
                }

                var userRows = ReadSheetRows(zip, sheetPaths, "Users", sharedStrings);
                if (userRows.Count > 1)
                {
                    foreach (var r in userRows.Skip(1))
                    {
                        var uid = GetCol(r, 0);
                        if (string.IsNullOrWhiteSpace(uid)) continue;
                        db.Users.Add(new UserAccount
                        {
                            UserId = uid,
                            Username = GetCol(r, 1),
                            Password = GetCol(r, 2),
                            FullName = GetCol(r, 3),
                            Role = GetCol(r, 4),
                            IsActive = !string.Equals(GetCol(r, 5), "false", StringComparison.OrdinalIgnoreCase) && GetCol(r, 5) != "0",
                            CreatedAt = GetCol(r, 6)
                        });
                    }
                }
                if (db.Users.Count == 0)
                    db.Users = SeedData.CreateDefaultUsers();

                foreach (var r in ReadSheetRows(zip, sheetPaths, "Clients", sharedStrings).Skip(1))
                {
                    var id = GetCol(r, 0);
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    db.Clients.Add(new Client
                    {
                        ClientId = id,
                        Name = GetCol(r, 1),
                        ContactPerson = GetCol(r, 2),
                        Phone = GetCol(r, 3),
                        Email = GetCol(r, 4),
                        GSTIN = GetCol(r, 5),
                        State = GetCol(r, 6),
                        BillToAddress = GetCol(r, 7),
                        ShipToAddress = GetCol(r, 8),
                        CreditDays = IntVal(GetCol(r, 9)),
                        Notes = GetCol(r, 10),
                        CreatedAt = GetCol(r, 11)
                    });
                }

                foreach (var r in ReadSheetRows(zip, sheetPaths, "Vendors", sharedStrings).Skip(1))
                {
                    var id = GetCol(r, 0);
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    db.Vendors.Add(new Vendor
                    {
                        VendorId = id,
                        Name = GetCol(r, 1),
                        Category = GetCol(r, 2),
                        ContactPerson = GetCol(r, 3),
                        Phone = GetCol(r, 4),
                        Email = GetCol(r, 5),
                        GSTIN = GetCol(r, 6),
                        State = GetCol(r, 7),
                        Address = GetCol(r, 8),
                        PaymentTerms = GetCol(r, 9),
                        Notes = GetCol(r, 10),
                        CreatedAt = GetCol(r, 11)
                    });
                }

                foreach (var r in ReadSheetRows(zip, sheetPaths, "Procurement", sharedStrings).Skip(1))
                {
                    var id = GetCol(r, 0);
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    var po = new ProcurementOrder
                    {
                        OrderId = id,
                        OrderDate = NormalizeDateStr(GetCol(r, 1)),
                        PONumber = GetCol(r, 2),
                        ClientId = GetCol(r, 3),
                        ClientName = GetCol(r, 4),
                        VendorId = GetCol(r, 5),
                        VendorName = GetCol(r, 6),
                        ItemCode = GetCol(r, 7),
                        MaterialName = GetCol(r, 8),
                        Category = GetCol(r, 9),
                        HSNCode = GetCol(r, 10),
                        Unit = GetCol(r, 11),
                        OrderedQty = Dec(GetCol(r, 12)),
                        DeliveredQty = Dec(GetCol(r, 13)),
                        VendorRate = Dec(GetCol(r, 14)),
                        ClientRate = Dec(GetCol(r, 15)),
                        DeliveryStatus = GetCol(r, 20),
                        ExpectedDeliveryDate = NormalizeDateStr(GetCol(r, 21)),
                        ActualDeliveryDate = NormalizeDateStr(GetCol(r, 22)),
                        State = GetCol(r, 23),
                        Notes = GetCol(r, 24),
                        GSTRate = string.IsNullOrWhiteSpace(GetCol(r, 25))
                            ? (db.Settings.DefaultTaxPct > 0 ? db.Settings.DefaultTaxPct : 18m)
                            : Dec(GetCol(r, 25))
                    };
                    po.RecalculateFinancials();
                    db.Procurement.Add(po);
                }

                var challanMap = new Dictionary<string, Challan>(StringComparer.OrdinalIgnoreCase);
                foreach (var r in ReadSheetRows(zip, sheetPaths, "Challans", sharedStrings).Skip(1))
                {
                    var id = GetCol(r, 0);
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    var ch = new Challan
                    {
                        ChallanId = id,
                        ChallanNo = GetCol(r, 1),
                        ChallanDate = NormalizeDateStr(GetCol(r, 2)),
                        ClientId = GetCol(r, 3),
                        ClientName = GetCol(r, 4),
                        State = GetCol(r, 5),
                        BillToName = GetCol(r, 6),
                        BillToAddress = GetCol(r, 7),
                        BillToGSTIN = GetCol(r, 8),
                        ShipToName = GetCol(r, 9),
                        ShipToAddress = GetCol(r, 10),
                        ShipToState = GetCol(r, 11),
                        ShipToContact = GetCol(r, 12),
                        VehicleNo = GetCol(r, 13),
                        Transporter = GetCol(r, 14),
                        LRNumber = GetCol(r, 15),
                        Status = GetCol(r, 16),
                        Notes = GetCol(r, 17)
                    };
                    challanMap[id] = ch;
                    db.Challans.Add(ch);
                }

                foreach (var r in ReadSheetRows(zip, sheetPaths, "ChallanItems", sharedStrings).Skip(1))
                {
                    var lineId = GetCol(r, 0);
                    var chId = GetCol(r, 1);
                    if (string.IsNullOrWhiteSpace(lineId) || string.IsNullOrWhiteSpace(chId)) continue;
                    Challan ch;
                    if (challanMap.TryGetValue(chId, out ch))
                    {
                        ch.Items.Add(new ChallanItem
                        {
                            LineId = lineId,
                            ChallanId = chId,
                            OrderId = GetCol(r, 2),
                            PONumber = GetCol(r, 3),
                            ItemCode = GetCol(r, 4),
                            MaterialName = GetCol(r, 5),
                            HSNCode = GetCol(r, 6),
                            Unit = GetCol(r, 7),
                            DispatchQty = Dec(GetCol(r, 8)),
                            Remarks = GetCol(r, 9)
                        });
                    }
                }

                var invMap = new Dictionary<string, Invoice>(StringComparer.OrdinalIgnoreCase);
                foreach (var r in ReadSheetRows(zip, sheetPaths, "Invoices", sharedStrings).Skip(1))
                {
                    var id = GetCol(r, 0);
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    var inv = new Invoice
                    {
                        InvoiceId = id,
                        InvoiceNo = GetCol(r, 1),
                        InvoiceDate = NormalizeDateStr(GetCol(r, 2)),
                        DueDate = NormalizeDateStr(GetCol(r, 3)),
                        ClientId = GetCol(r, 4),
                        ClientName = GetCol(r, 5),
                        State = GetCol(r, 6),
                        BillToName = GetCol(r, 7),
                        BillToAddress = GetCol(r, 8),
                        BillToGSTIN = GetCol(r, 9),
                        ShipToName = GetCol(r, 10),
                        ShipToAddress = GetCol(r, 11),
                        TaxType = GetCol(r, 12),
                        Subtotal = Dec(GetCol(r, 13)),
                        CGSTAmount = Dec(GetCol(r, 14)),
                        SGSTAmount = Dec(GetCol(r, 15)),
                        IGSTAmount = Dec(GetCol(r, 16)),
                        GrandTotal = Dec(GetCol(r, 17)),
                        PaidAmount = Dec(GetCol(r, 18)),
                        BalanceDue = Dec(GetCol(r, 19)),
                        InvoiceStatus = GetCol(r, 20),
                        Notes = GetCol(r, 21),
                        IRN = GetCol(r, 22),
                        AckNo = GetCol(r, 23),
                        AckDate = NormalizeDateStr(GetCol(r, 24)),
                        Remarks = GetCol(r, 25)
                    };
                    inv.EnsureIrnMetadata(db.Settings.CompanyGSTIN);
                    invMap[id] = inv;
                    db.Invoices.Add(inv);
                }

                foreach (var r in ReadSheetRows(zip, sheetPaths, "InvoiceItems", sharedStrings).Skip(1))
                {
                    var lineId = GetCol(r, 0);
                    var invId = GetCol(r, 1);
                    if (string.IsNullOrWhiteSpace(lineId) || string.IsNullOrWhiteSpace(invId)) continue;
                    Invoice inv;
                    if (invMap.TryGetValue(invId, out inv))
                    {
                        inv.Items.Add(new InvoiceItem
                        {
                            LineId = lineId,
                            InvoiceId = invId,
                            OrderId = GetCol(r, 2),
                            PONumber = GetCol(r, 3),
                            MaterialName = GetCol(r, 4),
                            HSNCode = GetCol(r, 5),
                            Unit = GetCol(r, 6),
                            Qty = Dec(GetCol(r, 7)),
                            SellingRate = Dec(GetCol(r, 8)),
                            TaxPct = Dec(GetCol(r, 9)),
                            TaxableValue = Dec(GetCol(r, 10)),
                            TaxAmount = Dec(GetCol(r, 11)),
                            LineTotal = Dec(GetCol(r, 12))
                        });
                    }
                }

                foreach (var inv in db.Invoices)
                {
                    if (inv.Items.Count > 0)
                        inv.RecalculateTotals(db.Settings.CompanyState);
                }
            }
            return db;
        }

        private static string NormalizeDateStr(string s)
        {
            if (string.IsNullOrWhiteSpace(s)) return "";
            double serial;
            if (double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out serial) && serial > 20000 && serial < 90000)
            {
                var dt = DateTime.FromOADate(serial);
                return dt.ToString("yyyy-MM-dd");
            }
            return s.Trim();
        }

        private static string GetCol(List<string> row, int idx)
        {
            return idx < row.Count ? (row[idx] ?? "") : "";
        }

        private List<string> ReadSharedStrings(ZipArchive zip)
        {
            var list = new List<string>();
            var entry = zip.GetEntry("xl/sharedStrings.xml");
            if (entry == null) return list;
            using (var s = entry.Open())
            {
                var doc = XDocument.Load(s);
                foreach (var si in doc.Root.Elements(MainNs + "si"))
                {
                    var sb = new StringBuilder();
                    foreach (var t in si.Descendants(MainNs + "t"))
                        sb.Append(t.Value);
                    list.Add(sb.ToString());
                }
            }
            return list;
        }

        private Dictionary<string, string> ReadSheetPaths(ZipArchive zip)
        {
            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var wbEntry = zip.GetEntry("xl/workbook.xml");
            var relsEntry = zip.GetEntry("xl/_rels/workbook.xml.rels");
            if (wbEntry == null || relsEntry == null) return map;

            var relTargets = new Dictionary<string, string>();
            using (var rs = relsEntry.Open())
            {
                var rdoc = XDocument.Load(rs);
                foreach (var rel in rdoc.Root.Elements())
                {
                    var id = (string)rel.Attribute("Id");
                    var target = (string)rel.Attribute("Target");
                    if (id != null && target != null)
                        relTargets[id] = target.TrimStart('/');
                }
            }

            using (var ws = wbEntry.Open())
            {
                var wdoc = XDocument.Load(ws);
                foreach (var sheet in wdoc.Descendants(MainNs + "sheet"))
                {
                    var name = (string)sheet.Attribute("name");
                    var rid = (string)sheet.Attribute(RelNs + "id");
                    string target;
                    if (name != null && rid != null && relTargets.TryGetValue(rid, out target))
                    {
                        if (!target.StartsWith("xl/", StringComparison.OrdinalIgnoreCase))
                            target = "xl/" + target;
                        map[name] = target;
                    }
                }
            }
            return map;
        }

        private List<List<string>> ReadSheetRows(ZipArchive zip, Dictionary<string, string> sheetPaths, string sheetName, List<string> sharedStrings)
        {
            var rows = new List<List<string>>();
            string path;
            if (!sheetPaths.TryGetValue(sheetName, out path)) return rows;
            var entry = zip.GetEntry(path);
            if (entry == null) return rows;

            using (var s = entry.Open())
            {
                var doc = XDocument.Load(s);
                foreach (var rowEl in doc.Descendants(MainNs + "row"))
                {
                    var rowVals = new List<string>();
                    foreach (var c in rowEl.Elements(MainNs + "c"))
                    {
                        var rAttr = (string)c.Attribute("r");
                        int colIdx = string.IsNullOrEmpty(rAttr) ? rowVals.Count : CellRefToColIndex(rAttr);
                        while (rowVals.Count <= colIdx) rowVals.Add("");

                        var tAttr = (string)c.Attribute("t");
                        string val = "";
                        if (tAttr == "s")
                        {
                            var vEl = c.Element(MainNs + "v");
                            int ssIdx;
                            if (vEl != null && int.TryParse(vEl.Value, out ssIdx) && ssIdx >= 0 && ssIdx < sharedStrings.Count)
                                val = sharedStrings[ssIdx];
                        }
                        else if (tAttr == "inlineStr")
                        {
                            var sb = new StringBuilder();
                            foreach (var t in c.Descendants(MainNs + "t"))
                                sb.Append(t.Value);
                            val = sb.ToString();
                        }
                        else
                        {
                            var vEl = c.Element(MainNs + "v");
                            if (vEl != null) val = vEl.Value;
                        }
                        rowVals[colIdx] = val;
                    }
                    rows.Add(rowVals);
                }
            }
            return rows;
        }

        private void SaveInternal(AppDatabase db)
        {
            var dir = Path.GetDirectoryName(_filePath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                Directory.CreateDirectory(dir);

            var tables = BuildTableSheets(db);
            string tempPath = _filePath + ".tmp";

            if (File.Exists(tempPath)) File.Delete(tempPath);

            using (var fs = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
            using (var zip = new ZipArchive(fs, ZipArchiveMode.Create))
            {
                WriteEntry(zip, "[Content_Types].xml", BuildContentTypesXml(tables.Count));
                WriteEntry(zip, "_rels/.rels", BuildRootRelsXml());
                WriteEntry(zip, "xl/styles.xml", BuildStylesXml());
                WriteEntry(zip, "xl/workbook.xml", BuildWorkbookXml(tables));
                WriteEntry(zip, "xl/_rels/workbook.xml.rels", BuildWorkbookRelsXml(tables.Count));

                for (int i = 0; i < tables.Count; i++)
                {
                    int sheetNum = i + 1;
                    var tbl = tables[i];
                    WriteEntry(zip, string.Format("xl/worksheets/sheet{0}.xml", sheetNum), BuildTableWorksheetXml(tbl, sheetNum));
                    WriteEntry(zip, string.Format("xl/worksheets/_rels/sheet{0}.xml.rels", sheetNum), BuildWorksheetRelsXml(tbl.TableId));
                    WriteEntry(zip, string.Format("xl/tables/table{0}.xml", tbl.TableId), BuildTableXml(tbl));
                }

                // Sheet 9: Live Excel Dashboard Sheet
                int dashSheetNum = tables.Count + 1;
                WriteEntry(zip, string.Format("xl/worksheets/sheet{0}.xml", dashSheetNum), BuildDashboardWorksheetXml(db));
            }

            try
            {
                if (File.Exists(_filePath))
                    File.Replace(tempPath, _filePath, null);
                else
                    File.Move(tempPath, _filePath);
            }
            catch (IOException ex)
            {
                try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                throw new IOException("Cannot update Excel file because it is currently open/locked in another program (e.g. Microsoft Excel). Close the workbook and retry. Details: " + ex.Message, ex);
            }
        }

        private List<ExcelTableSheetDef> BuildTableSheets(AppDatabase db)
        {
            var sheets = new List<ExcelTableSheetDef>();

            // 1. Clients
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Clients",
                TableName = "tblClients",
                TableId = 1,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "ClientId", Width = 12 },
                    new ExcelColumnDef { Name = "Name", Width = 28 },
                    new ExcelColumnDef { Name = "ContactPerson", Width = 20 },
                    new ExcelColumnDef { Name = "Phone", Width = 16 },
                    new ExcelColumnDef { Name = "Email", Width = 26 },
                    new ExcelColumnDef { Name = "GSTIN", Width = 18 },
                    new ExcelColumnDef { Name = "State", Width = 16 },
                    new ExcelColumnDef { Name = "BillToAddress", Width = 36 },
                    new ExcelColumnDef { Name = "ShipToAddress", Width = 36 },
                    new ExcelColumnDef { Name = "CreditDays", Width = 12 },
                    new ExcelColumnDef { Name = "Notes", Width = 28 },
                    new ExcelColumnDef { Name = "CreatedAt", Width = 14 }
                },
                Rows = db.Clients.Select(c => new List<ExcelCellVal>
                {
                    TextCell(c.ClientId), TextCell(c.Name), TextCell(c.ContactPerson),
                    TextCell(c.Phone), TextCell(c.Email), TextCell(c.GSTIN),
                    TextCell(c.State), TextCell(c.BillToAddress), TextCell(c.ShipToAddress),
                    NumCell(c.CreditDays, 4), TextCell(c.Notes), TextCell(c.CreatedAt)
                }).ToList()
            });

            // 2. Vendors
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Vendors",
                TableName = "tblVendors",
                TableId = 2,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "VendorId", Width = 12 },
                    new ExcelColumnDef { Name = "Name", Width = 28 },
                    new ExcelColumnDef { Name = "Category", Width = 18 },
                    new ExcelColumnDef { Name = "ContactPerson", Width = 20 },
                    new ExcelColumnDef { Name = "Phone", Width = 16 },
                    new ExcelColumnDef { Name = "Email", Width = 26 },
                    new ExcelColumnDef { Name = "GSTIN", Width = 18 },
                    new ExcelColumnDef { Name = "State", Width = 16 },
                    new ExcelColumnDef { Name = "Address", Width = 36 },
                    new ExcelColumnDef { Name = "PaymentTerms", Width = 18 },
                    new ExcelColumnDef { Name = "Notes", Width = 28 },
                    new ExcelColumnDef { Name = "CreatedAt", Width = 14 }
                },
                Rows = db.Vendors.Select(v => new List<ExcelCellVal>
                {
                    TextCell(v.VendorId), TextCell(v.Name), TextCell(v.Category),
                    TextCell(v.ContactPerson), TextCell(v.Phone), TextCell(v.Email),
                    TextCell(v.GSTIN), TextCell(v.State), TextCell(v.Address),
                    TextCell(v.PaymentTerms), TextCell(v.Notes), TextCell(v.CreatedAt)
                }).ToList()
            });

            // 3. Procurement (with Excel formulas on columns Q, R, S, T)
            var procRows = new List<List<ExcelCellVal>>();
            for (int idx = 0; idx < db.Procurement.Count; idx++)
            {
                var p = db.Procurement[idx];
                p.RecalculateFinancials();
                int r = idx + 2;
                decimal marginFrac = p.SalesTotal > 0 ? Math.Round(p.ProfitLoss / p.SalesTotal, 4) : 0m;
                int plStyle = p.ProfitLoss >= 0 ? 7 : 8;
                procRows.Add(new List<ExcelCellVal>
                {
                    TextCell(p.OrderId),
                    TextCell(p.OrderDate),
                    TextCell(p.PONumber),
                    TextCell(p.ClientId),
                    TextCell(p.ClientName),
                    TextCell(p.VendorId),
                    TextCell(p.VendorName),
                    TextCell(p.ItemCode),
                    TextCell(p.MaterialName),
                    TextCell(p.Category),
                    TextCell(p.HSNCode),
                    TextCell(p.Unit),
                    NumCell(p.OrderedQty, 4),
                    NumCell(p.DeliveredQty, 4),
                    NumCell(p.VendorRate, 2),
                    NumCell(p.ClientRate, 2),
                    NumCell(p.PurchaseTotal, 2, string.Format("M{0}*O{0}", r)),
                    NumCell(p.SalesTotal, 2, string.Format("M{0}*P{0}", r)),
                    NumCell(p.ProfitLoss, plStyle, string.Format("R{0}-Q{0}", r)),
                    NumCell(marginFrac, 3, string.Format("IF(R{0}=0,0,S{0}/R{0})", r)),
                    TextCell(p.DeliveryStatus),
                    TextCell(p.ExpectedDeliveryDate),
                    TextCell(p.ActualDeliveryDate),
                    TextCell(p.State),
                    TextCell(p.Notes),
                    NumCell(p.GSTRate, 2)
                });
            }

            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Procurement",
                TableName = "tblProcurement",
                TableId = 3,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "OrderId", Width = 12 },
                    new ExcelColumnDef { Name = "OrderDate", Width = 13 },
                    new ExcelColumnDef { Name = "PONumber", Width = 18 },
                    new ExcelColumnDef { Name = "ClientId", Width = 11 },
                    new ExcelColumnDef { Name = "ClientName", Width = 24 },
                    new ExcelColumnDef { Name = "VendorId", Width = 11 },
                    new ExcelColumnDef { Name = "VendorName", Width = 24 },
                    new ExcelColumnDef { Name = "ItemCode", Width = 12 },
                    new ExcelColumnDef { Name = "MaterialName", Width = 28 },
                    new ExcelColumnDef { Name = "Category", Width = 16 },
                    new ExcelColumnDef { Name = "HSNCode", Width = 11 },
                    new ExcelColumnDef { Name = "Unit", Width = 8 },
                    new ExcelColumnDef { Name = "OrderedQty", Width = 12 },
                    new ExcelColumnDef { Name = "DeliveredQty", Width = 13 },
                    new ExcelColumnDef { Name = "VendorRate", Width = 14 },
                    new ExcelColumnDef { Name = "ClientRate", Width = 14 },
                    new ExcelColumnDef { Name = "PurchaseTotal", Width = 15 },
                    new ExcelColumnDef { Name = "SalesTotal", Width = 15 },
                    new ExcelColumnDef { Name = "ProfitLoss", Width = 14 },
                    new ExcelColumnDef { Name = "MarginPct", Width = 12 },
                    new ExcelColumnDef { Name = "DeliveryStatus", Width = 20 },
                    new ExcelColumnDef { Name = "ExpectedDeliveryDate", Width = 18 },
                    new ExcelColumnDef { Name = "ActualDeliveryDate", Width = 18 },
                    new ExcelColumnDef { Name = "State", Width = 15 },
                    new ExcelColumnDef { Name = "Notes", Width = 28 },
                    new ExcelColumnDef { Name = "GSTRate", Width = 10 }
                },
                Rows = procRows
            });

            // 4. Challans (NO rates/amounts!)
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Challans",
                TableName = "tblChallans",
                TableId = 4,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "ChallanId", Width = 12 },
                    new ExcelColumnDef { Name = "ChallanNo", Width = 18 },
                    new ExcelColumnDef { Name = "ChallanDate", Width = 13 },
                    new ExcelColumnDef { Name = "ClientId", Width = 11 },
                    new ExcelColumnDef { Name = "ClientName", Width = 24 },
                    new ExcelColumnDef { Name = "State", Width = 16 },
                    new ExcelColumnDef { Name = "BillToName", Width = 24 },
                    new ExcelColumnDef { Name = "BillToAddress", Width = 34 },
                    new ExcelColumnDef { Name = "BillToGSTIN", Width = 18 },
                    new ExcelColumnDef { Name = "ShipToName", Width = 24 },
                    new ExcelColumnDef { Name = "ShipToAddress", Width = 34 },
                    new ExcelColumnDef { Name = "ShipToState", Width = 16 },
                    new ExcelColumnDef { Name = "ShipToContact", Width = 18 },
                    new ExcelColumnDef { Name = "VehicleNo", Width = 15 },
                    new ExcelColumnDef { Name = "Transporter", Width = 20 },
                    new ExcelColumnDef { Name = "LRNumber", Width = 15 },
                    new ExcelColumnDef { Name = "Status", Width = 14 },
                    new ExcelColumnDef { Name = "Notes", Width = 26 }
                },
                Rows = db.Challans.Select(c => new List<ExcelCellVal>
                {
                    TextCell(c.ChallanId), TextCell(c.ChallanNo), TextCell(c.ChallanDate),
                    TextCell(c.ClientId), TextCell(c.ClientName), TextCell(c.State),
                    TextCell(c.BillToName), TextCell(c.BillToAddress), TextCell(c.BillToGSTIN),
                    TextCell(c.ShipToName), TextCell(c.ShipToAddress), TextCell(c.ShipToState),
                    TextCell(c.ShipToContact), TextCell(c.VehicleNo), TextCell(c.Transporter),
                    TextCell(c.LRNumber), TextCell(c.Status), TextCell(c.Notes)
                }).ToList()
            });

            // 5. ChallanItems (NO rates/amounts!)
            var chItems = db.Challans.SelectMany(c => c.Items).ToList();
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "ChallanItems",
                TableName = "tblChallanItems",
                TableId = 5,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "LineId", Width = 12 },
                    new ExcelColumnDef { Name = "ChallanId", Width = 12 },
                    new ExcelColumnDef { Name = "OrderId", Width = 12 },
                    new ExcelColumnDef { Name = "PONumber", Width = 18 },
                    new ExcelColumnDef { Name = "ItemCode", Width = 12 },
                    new ExcelColumnDef { Name = "MaterialName", Width = 28 },
                    new ExcelColumnDef { Name = "HSNCode", Width = 11 },
                    new ExcelColumnDef { Name = "Unit", Width = 8 },
                    new ExcelColumnDef { Name = "DispatchQty", Width = 13 },
                    new ExcelColumnDef { Name = "Remarks", Width = 26 }
                },
                Rows = chItems.Select(ci => new List<ExcelCellVal>
                {
                    TextCell(ci.LineId), TextCell(ci.ChallanId), TextCell(ci.OrderId),
                    TextCell(ci.PONumber), TextCell(ci.ItemCode), TextCell(ci.MaterialName),
                    TextCell(ci.HSNCode), TextCell(ci.Unit), NumCell(ci.DispatchQty, 4),
                    TextCell(ci.Remarks)
                }).ToList()
            });

            // 6. Invoices
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Invoices",
                TableName = "tblInvoices",
                TableId = 6,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "InvoiceId", Width = 12 },
                    new ExcelColumnDef { Name = "InvoiceNo", Width = 18 },
                    new ExcelColumnDef { Name = "InvoiceDate", Width = 13 },
                    new ExcelColumnDef { Name = "DueDate", Width = 13 },
                    new ExcelColumnDef { Name = "ClientId", Width = 11 },
                    new ExcelColumnDef { Name = "ClientName", Width = 24 },
                    new ExcelColumnDef { Name = "State", Width = 16 },
                    new ExcelColumnDef { Name = "BillToName", Width = 24 },
                    new ExcelColumnDef { Name = "BillToAddress", Width = 34 },
                    new ExcelColumnDef { Name = "BillToGSTIN", Width = 18 },
                    new ExcelColumnDef { Name = "ShipToName", Width = 24 },
                    new ExcelColumnDef { Name = "ShipToAddress", Width = 34 },
                    new ExcelColumnDef { Name = "TaxType", Width = 12 },
                    new ExcelColumnDef { Name = "Subtotal", Width = 15 },
                    new ExcelColumnDef { Name = "CGSTAmount", Width = 14 },
                    new ExcelColumnDef { Name = "SGSTAmount", Width = 14 },
                    new ExcelColumnDef { Name = "IGSTAmount", Width = 14 },
                    new ExcelColumnDef { Name = "GrandTotal", Width = 16 },
                    new ExcelColumnDef { Name = "PaidAmount", Width = 15 },
                    new ExcelColumnDef { Name = "BalanceDue", Width = 15 },
                    new ExcelColumnDef { Name = "InvoiceStatus", Width = 14 },
                    new ExcelColumnDef { Name = "Notes", Width = 26 },
                    new ExcelColumnDef { Name = "IRN", Width = 36 },
                    new ExcelColumnDef { Name = "AckNo", Width = 18 },
                    new ExcelColumnDef { Name = "AckDate", Width = 13 },
                    new ExcelColumnDef { Name = "Remarks", Width = 28 }
                },
                Rows = db.Invoices.Select(inv =>
                {
                    inv.EnsureIrnMetadata(db.Settings.CompanyGSTIN);
                    return new List<ExcelCellVal>
                    {
                        TextCell(inv.InvoiceId), TextCell(inv.InvoiceNo), TextCell(inv.InvoiceDate),
                        TextCell(inv.DueDate), TextCell(inv.ClientId), TextCell(inv.ClientName),
                        TextCell(inv.State), TextCell(inv.BillToName), TextCell(inv.BillToAddress),
                        TextCell(inv.BillToGSTIN), TextCell(inv.ShipToName), TextCell(inv.ShipToAddress),
                        TextCell(inv.TaxType), NumCell(inv.Subtotal, 2), NumCell(inv.CGSTAmount, 2),
                        NumCell(inv.SGSTAmount, 2), NumCell(inv.IGSTAmount, 2), NumCell(inv.GrandTotal, 2),
                        NumCell(inv.PaidAmount, 2), NumCell(inv.BalanceDue, 2), TextCell(inv.InvoiceStatus),
                        TextCell(inv.Notes), TextCell(inv.IRN), TextCell(inv.AckNo), TextCell(inv.AckDate),
                        TextCell(inv.Remarks)
                    };
                }).ToList()
            });

            // 7. InvoiceItems
            var invItems = db.Invoices.SelectMany(i => i.Items).ToList();
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "InvoiceItems",
                TableName = "tblInvoiceItems",
                TableId = 7,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "LineId", Width = 12 },
                    new ExcelColumnDef { Name = "InvoiceId", Width = 12 },
                    new ExcelColumnDef { Name = "OrderId", Width = 12 },
                    new ExcelColumnDef { Name = "PONumber", Width = 18 },
                    new ExcelColumnDef { Name = "MaterialName", Width = 28 },
                    new ExcelColumnDef { Name = "HSNCode", Width = 11 },
                    new ExcelColumnDef { Name = "Unit", Width = 8 },
                    new ExcelColumnDef { Name = "Qty", Width = 10 },
                    new ExcelColumnDef { Name = "SellingRate", Width = 14 },
                    new ExcelColumnDef { Name = "TaxPct", Width = 10 },
                    new ExcelColumnDef { Name = "TaxableValue", Width = 15 },
                    new ExcelColumnDef { Name = "TaxAmount", Width = 14 },
                    new ExcelColumnDef { Name = "LineTotal", Width = 15 }
                },
                Rows = invItems.Select(ii => new List<ExcelCellVal>
                {
                    TextCell(ii.LineId), TextCell(ii.InvoiceId), TextCell(ii.OrderId),
                    TextCell(ii.PONumber), TextCell(ii.MaterialName), TextCell(ii.HSNCode),
                    TextCell(ii.Unit), NumCell(ii.Qty, 4), NumCell(ii.SellingRate, 2),
                    NumCell(ii.TaxPct, 2), NumCell(ii.TaxableValue, 2), NumCell(ii.TaxAmount, 2),
                    NumCell(ii.LineTotal, 2)
                }).ToList()
            });

            // 8. Settings
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Settings",
                TableName = "tblSettings",
                TableId = 8,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "Key", Width = 22 },
                    new ExcelColumnDef { Name = "Value", Width = 52 }
                },
                Rows = new List<List<ExcelCellVal>>
                {
                    new List<ExcelCellVal> { TextCell("CompanyName"), TextCell(db.Settings.CompanyName) },
                    new List<ExcelCellVal> { TextCell("CompanyAddress"), TextCell(db.Settings.CompanyAddress) },
                    new List<ExcelCellVal> { TextCell("CompanyGSTIN"), TextCell(db.Settings.CompanyGSTIN) },
                    new List<ExcelCellVal> { TextCell("CompanyState"), TextCell(db.Settings.CompanyState) },
                    new List<ExcelCellVal> { TextCell("CompanyPhone"), TextCell(db.Settings.CompanyPhone) },
                    new List<ExcelCellVal> { TextCell("CompanyEmail"), TextCell(db.Settings.CompanyEmail) },
                    new List<ExcelCellVal> { TextCell("DefaultTaxPct"), NumCell(db.Settings.DefaultTaxPct, 2) },
                    new List<ExcelCellVal> { TextCell("CurrencySymbol"), TextCell(db.Settings.CurrencySymbol) },
                    new List<ExcelCellVal> { TextCell("LogoMonogram"), TextCell(db.Settings.LogoMonogram) },
                    new List<ExcelCellVal> { TextCell("LogoColor"), TextCell(db.Settings.LogoColor) },
                    new List<ExcelCellVal> { TextCell("LogoTagline"), TextCell(db.Settings.LogoTagline) },
                    new List<ExcelCellVal> { TextCell("CompanyLogoDataUrl"), TextCell(db.Settings.CompanyLogoDataUrl) },
                    new List<ExcelCellVal> { TextCell("SignatureDataUrl"), TextCell(db.Settings.SignatureDataUrl) },
                    new List<ExcelCellVal> { TextCell("SignatoryName"), TextCell(db.Settings.SignatoryName) },
                    new List<ExcelCellVal> { TextCell("SignatoryTitle"), TextCell(db.Settings.SignatoryTitle) },
                    new List<ExcelCellVal> { TextCell("BankName"), TextCell(db.Settings.BankName) },
                    new List<ExcelCellVal> { TextCell("BankAccountNo"), TextCell(db.Settings.BankAccountNo) },
                    new List<ExcelCellVal> { TextCell("BankIFSC"), TextCell(db.Settings.BankIFSC) },
                    new List<ExcelCellVal> { TextCell("BankBranch"), TextCell(db.Settings.BankBranch) },
                    new List<ExcelCellVal> { TextCell("InvoiceTerms"), TextCell(db.Settings.InvoiceTerms) },
                    new List<ExcelCellVal> { TextCell("DriveFolderId"), TextCell(db.Settings.DriveFolderId) },
                    new List<ExcelCellVal> { TextCell("DriveFolderUrl"), TextCell(db.Settings.DriveFolderUrl) },
                    new List<ExcelCellVal> { TextCell("DriveDbFileId"), TextCell(db.Settings.DriveDbFileId) },
                    new List<ExcelCellVal> { TextCell("CloudApiUrl"), TextCell(db.Settings.CloudApiUrl) },
                    new List<ExcelCellVal> { TextCell("RemoteServerUrl"), TextCell(db.Settings.RemoteServerUrl) }
                }
            });

            // 9. Users
            sheets.Add(new ExcelTableSheetDef
            {
                SheetName = "Users",
                TableName = "tblUsers",
                TableId = 9,
                Columns = new List<ExcelColumnDef>
                {
                    new ExcelColumnDef { Name = "UserId", Width = 12 },
                    new ExcelColumnDef { Name = "Username", Width = 18 },
                    new ExcelColumnDef { Name = "Password", Width = 18 },
                    new ExcelColumnDef { Name = "FullName", Width = 26 },
                    new ExcelColumnDef { Name = "Role", Width = 16 },
                    new ExcelColumnDef { Name = "IsActive", Width = 10 },
                    new ExcelColumnDef { Name = "CreatedAt", Width = 14 }
                },
                Rows = (db.Users ?? new List<UserAccount>()).Select(u =>
                {
                    if (!string.IsNullOrEmpty(u.Password) && !SecurityCrypto.IsHashed(u.Password))
                        u.Password = SecurityCrypto.HashPassword(u.Password);
                    return new List<ExcelCellVal>
                    {
                        TextCell(u.UserId), TextCell(u.Username), TextCell(u.Password),
                        TextCell(u.FullName), TextCell(u.Role), TextCell(u.IsActive ? "true" : "false"),
                        TextCell(u.CreatedAt)
                    };
                }).ToList()
            });

            return sheets;
        }

        private string BuildContentTypesXml(int tableSheetCount)
        {
            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.Append("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
            sb.Append("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>");
            sb.Append("<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
            sb.Append("<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>");
            sb.Append("<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
            for (int i = 1; i <= tableSheetCount + 1; i++)
                sb.AppendFormat("<Override PartName=\"/xl/worksheets/sheet{0}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>", i);
            for (int i = 1; i <= tableSheetCount; i++)
                sb.AppendFormat("<Override PartName=\"/xl/tables/table{0}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml\"/>", i);
            sb.Append("</Types>");
            return sb.ToString();
        }

        private string BuildRootRelsXml()
        {
            return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                   "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                   "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>" +
                   "</Relationships>";
        }

        private string BuildWorkbookXml(List<ExcelTableSheetDef> tables)
        {
            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.Append("<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">");
            sb.Append("<sheets>");
            for (int i = 0; i < tables.Count; i++)
            {
                sb.AppendFormat("<sheet name=\"{0}\" sheetId=\"{1}\" r:id=\"rId{1}\"/>",
                    SecurityEscape(tables[i].SheetName), i + 1);
            }
            int dashId = tables.Count + 1;
            sb.AppendFormat("<sheet name=\"Dashboard\" sheetId=\"{0}\" r:id=\"rId{0}\"/>", dashId);
            sb.Append("</sheets>");
            sb.Append("<calcPr calcId=\"191029\" fullCalcOnLoad=\"1\"/>");
            sb.Append("</workbook>");
            return sb.ToString();
        }

        private string BuildWorkbookRelsXml(int tableSheetCount)
        {
            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.Append("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            for (int i = 1; i <= tableSheetCount + 1; i++)
            {
                sb.AppendFormat("<Relationship Id=\"rId{0}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{0}.xml\"/>", i);
            }
            sb.AppendFormat("<Relationship Id=\"rId{0}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>", tableSheetCount + 2);
            sb.Append("</Relationships>");
            return sb.ToString();
        }

        private string BuildWorksheetRelsXml(int tableId)
        {
            return string.Format(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/table\" Target=\"../tables/table{0}.xml\"/>" +
                "</Relationships>", tableId);
        }

        private string BuildStylesXml()
        {
            // Styles:
            // 0: Normal
            // 1: Table Header (white bold on slate-indigo #1E293B)
            // 2: Currency (#,##0.00)
            // 3: Percent (0.00%)
            // 4: Integer / Qty (#,##0.##)
            // 5: Section Title (bold 13pt dark slate)
            // 6: KPI Value (bold 12pt #,##0.00)
            // 7: Profit Green (#,##0.00, dark green)
            // 8: Loss Red (#,##0.00, dark red)
            return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">" +
                "<numFmts count=\"3\">" +
                "<numFmt numFmtId=\"164\" formatCode=\"#,##0.00\"/>" +
                "<numFmt numFmtId=\"165\" formatCode=\"0.00%\"/>" +
                "<numFmt numFmtId=\"166\" formatCode=\"#,##0.##\"/>" +
                "</numFmts>" +
                "<fonts count=\"5\">" +
                "<font><sz val=\"10\"/><name val=\"Calibri\"/></font>" +
                "<font><b/><sz val=\"10\"/><color rgb=\"FFFFFFFF\"/><name val=\"Calibri\"/></font>" +
                "<font><b/><sz val=\"13\"/><color rgb=\"FF0F172A\"/><name val=\"Calibri\"/></font>" +
                "<font><b/><sz val=\"10\"/><color rgb=\"FF15803D\"/><name val=\"Calibri\"/></font>" +
                "<font><b/><sz val=\"10\"/><color rgb=\"FFB91C1C\"/><name val=\"Calibri\"/></font>" +
                "</fonts>" +
                "<fills count=\"4\">" +
                "<fill><patternFill patternType=\"none\"/></fill>" +
                "<fill><patternFill patternType=\"gray125\"/></fill>" +
                "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF1E293B\"/></patternFill></fill>" +
                "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFF1F5F9\"/></patternFill></fill>" +
                "</fills>" +
                "<borders count=\"2\">" +
                "<border><left/><right/><top/><bottom/><diagonal/></border>" +
                "<border><left style=\"thin\"><color rgb=\"FFCBD5E1\"/></left><right style=\"thin\"><color rgb=\"FFCBD5E1\"/></right><top style=\"thin\"><color rgb=\"FFCBD5E1\"/></top><bottom style=\"thin\"><color rgb=\"FFCBD5E1\"/></bottom><diagonal/></border>" +
                "</borders>" +
                "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>" +
                "<cellXfs count=\"9\">" +
                "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>" +
                "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\"/>" +
                "<xf numFmtId=\"164\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>" +
                "<xf numFmtId=\"165\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>" +
                "<xf numFmtId=\"166\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>" +
                "<xf numFmtId=\"0\" fontId=\"2\" fillId=\"3\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\"/>" +
                "<xf numFmtId=\"164\" fontId=\"2\" fillId=\"0\" borderId=\"1\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyBorder=\"1\"/>" +
                "<xf numFmtId=\"164\" fontId=\"3\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\"/>" +
                "<xf numFmtId=\"164\" fontId=\"4\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\"/>" +
                "</cellXfs>" +
                "</styleSheet>";
        }

        private string BuildTableWorksheetXml(ExcelTableSheetDef tbl, int sheetNum)
        {
            int colCount = tbl.Columns.Count;
            int dataRowCount = tbl.Rows.Count;
            int totalRows = Math.Max(2, dataRowCount + 1);
            string lastCol = ColIndexToLetter(colCount - 1);

            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.Append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">");
            sb.AppendFormat("<dimension ref=\"A1:{0}{1}\"/>", lastCol, totalRows);
            sb.Append("<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>");
            sb.Append("<cols>");
            for (int c = 0; c < colCount; c++)
            {
                sb.AppendFormat("<col min=\"{0}\" max=\"{0}\" width=\"{1}\" customWidth=\"1\"/>",
                    c + 1, tbl.Columns[c].Width.ToString(CultureInfo.InvariantCulture));
            }
            sb.Append("</cols>");
            sb.Append("<sheetData>");

            // Header row
            sb.Append("<row r=\"1\" ht=\"22\" customHeight=\"1\">");
            for (int c = 0; c < colCount; c++)
            {
                string cellRef = ColIndexToLetter(c) + "1";
                sb.AppendFormat("<c r=\"{0}\" s=\"1\" t=\"inlineStr\"><is><t>{1}</t></is></c>",
                    cellRef, SecurityEscape(tbl.Columns[c].Name));
            }
            sb.Append("</row>");

            if (dataRowCount == 0)
            {
                sb.Append("<row r=\"2\">");
                for (int c = 0; c < colCount; c++)
                {
                    string cellRef = ColIndexToLetter(c) + "2";
                    sb.AppendFormat("<c r=\"{0}\" t=\"inlineStr\"><is><t></t></is></c>", cellRef);
                }
                sb.Append("</row>");
            }
            else
            {
                for (int r = 0; r < dataRowCount; r++)
                {
                    int excelRow = r + 2;
                    sb.AppendFormat("<row r=\"{0}\">", excelRow);
                    var rowCells = tbl.Rows[r];
                    for (int c = 0; c < colCount; c++)
                    {
                        string cellRef = ColIndexToLetter(c) + excelRow;
                        var cell = c < rowCells.Count ? rowCells[c] : TextCell("");
                        AppendCellXml(sb, cellRef, cell);
                    }
                    sb.Append("</row>");
                }
            }

            sb.Append("</sheetData>");
            sb.Append("<tableParts count=\"1\"><tablePart r:id=\"rId1\"/></tableParts>");
            sb.Append("</worksheet>");
            return sb.ToString();
        }

        private static void AppendCellXml(StringBuilder sb, string cellRef, ExcelCellVal cell)
        {
            string sAttr = cell.StyleIndex > 0 ? string.Format(" s=\"{0}\"", cell.StyleIndex) : "";
            if (!string.IsNullOrEmpty(cell.Formula))
            {
                sb.AppendFormat("<c r=\"{0}\"{1}><f>{2}</f><v>{3}</v></c>",
                    cellRef, sAttr, SecurityEscape(cell.Formula), SecurityEscape(cell.RawValue ?? "0"));
            }
            else if (cell.IsNumeric)
            {
                sb.AppendFormat("<c r=\"{0}\"{1}><v>{2}</v></c>",
                    cellRef, sAttr, SecurityEscape(cell.RawValue ?? "0"));
            }
            else
            {
                sb.AppendFormat("<c r=\"{0}\"{1} t=\"inlineStr\"><is><t xml:space=\"preserve\">{2}</t></is></c>",
                    cellRef, sAttr, SecurityEscape(cell.RawValue ?? ""));
            }
        }

        private string BuildTableXml(ExcelTableSheetDef tbl)
        {
            int colCount = tbl.Columns.Count;
            int totalRows = Math.Max(2, tbl.Rows.Count + 1);
            string refRange = string.Format("A1:{0}{1}", ColIndexToLetter(colCount - 1), totalRows);

            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.AppendFormat("<table xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" id=\"{0}\" name=\"{1}\" displayName=\"{1}\" ref=\"{2}\" totalsRowShown=\"0\">",
                tbl.TableId, SecurityEscape(tbl.TableName), refRange);
            sb.AppendFormat("<autoFilter ref=\"{0}\"/>", refRange);
            sb.AppendFormat("<tableColumns count=\"{0}\">", colCount);
            for (int c = 0; c < colCount; c++)
            {
                sb.AppendFormat("<tableColumn id=\"{0}\" name=\"{1}\"/>", c + 1, SecurityEscape(tbl.Columns[c].Name));
            }
            sb.Append("</tableColumns>");
            sb.Append("<tableStyleInfo name=\"TableStyleMedium2\" showFirstColumn=\"0\" showLastColumn=\"0\" showRowStripes=\"1\" showColumnStripes=\"0\"/>");
            sb.Append("</table>");
            return sb.ToString();
        }

        private string BuildDashboardWorksheetXml(AppDatabase db)
        {
            var activeOrders = db.Procurement.Where(p => !string.Equals(p.DeliveryStatus, "Cancelled", StringComparison.OrdinalIgnoreCase)).ToList();
            decimal totalPurchase = activeOrders.Sum(p => p.PurchaseTotal);
            decimal totalSales = activeOrders.Sum(p => p.SalesTotal);
            decimal totalProfit = totalSales - totalPurchase;
            decimal marginFrac = totalSales > 0 ? Math.Round(totalProfit / totalSales, 4) : 0m;
            int procLastRow = Math.Max(2, db.Procurement.Count + 1);
            int invLastRow = Math.Max(2, db.Invoices.Count + 1);

            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
            sb.Append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">");
            sb.Append("<cols><col min=\"1\" max=\"1\" width=\"30\" customWidth=\"1\"/><col min=\"2\" max=\"2\" width=\"20\" customWidth=\"1\"/><col min=\"3\" max=\"3\" width=\"20\" customWidth=\"1\"/><col min=\"4\" max=\"4\" width=\"22\" customWidth=\"1\"/></cols>");
            sb.Append("<sheetData>");

            // Title row
            sb.Append("<row r=\"1\" ht=\"26\" customHeight=\"1\">");
            AppendCellXml(sb, "A1", TextCell("Executive KPI Dashboard (Live Excel Formulas)", 5));
            AppendCellXml(sb, "B1", TextCell("", 5));
            AppendCellXml(sb, "C1", TextCell("", 5));
            AppendCellXml(sb, "D1", TextCell("", 5));
            sb.Append("</row>");

            // Core Financial KPIs
            sb.Append("<row r=\"3\">");
            AppendCellXml(sb, "A3", TextCell("KPI Metric", 1));
            AppendCellXml(sb, "B3", TextCell("Value", 1));
            AppendCellXml(sb, "C3", TextCell("Notes", 1));
            sb.Append("</row>");

            var kpis = new[]
            {
                new { Row = 4, Label = "Active Purchase Cost", Formula = string.Format("SUMIFS(Procurement!Q2:Q{0},Procurement!U2:U{0},\"<>Cancelled\")", procLastRow), Val = totalPurchase, Style = 6, Note = "Excludes Cancelled orders" },
                new { Row = 5, Label = "Active Sales Value", Formula = string.Format("SUMIFS(Procurement!R2:R{0},Procurement!U2:U{0},\"<>Cancelled\")", procLastRow), Val = totalSales, Style = 6, Note = "Excludes Cancelled orders" },
                new { Row = 6, Label = "Net Profit / Loss", Formula = "B5-B4", Val = totalProfit, Style = totalProfit >= 0 ? 7 : 8, Note = "Sales minus Purchase" },
                new { Row = 7, Label = "Overall Gross Margin %", Formula = "IF(B5=0,0,B6/B5)", Val = marginFrac, Style = 3, Note = "Net Profit / Active Sales" },
                new { Row = 8, Label = "Total Invoiced Amount", Formula = string.Format("SUM(Invoices!R2:R{0})", invLastRow), Val = db.Invoices.Sum(i => i.GrandTotal), Style = 6, Note = "Delivered items billed" },
                new { Row = 9, Label = "Total Collected (Paid)", Formula = string.Format("SUM(Invoices!S2:S{0})", invLastRow), Val = db.Invoices.Sum(i => i.PaidAmount), Style = 6, Note = "Payments received" },
                new { Row = 10, Label = "Outstanding Receivables", Formula = string.Format("SUM(Invoices!T2:T{0})", invLastRow), Val = db.Invoices.Sum(i => i.BalanceDue), Style = 6, Note = "Unpaid + Partial + Overdue" }
            };

            foreach (var k in kpis)
            {
                sb.AppendFormat("<row r=\"{0}\">", k.Row);
                AppendCellXml(sb, "A" + k.Row, TextCell(k.Label));
                AppendCellXml(sb, "B" + k.Row, NumCell(k.Val, k.Style, k.Formula));
                AppendCellXml(sb, "C" + k.Row, TextCell(k.Note));
                sb.Append("</row>");
            }

            // Delivery Status Breakdown
            sb.Append("<row r=\"12\">");
            AppendCellXml(sb, "A12", TextCell("Delivery Status", 1));
            AppendCellXml(sb, "B12", TextCell("Order Count", 1));
            AppendCellXml(sb, "C12", TextCell("Sales Value", 1));
            sb.Append("</row>");

            for (int i = 0; i < DomainConstants.DeliveryStatuses.Length; i++)
            {
                int r = 13 + i;
                string st = DomainConstants.DeliveryStatuses[i];
                int cnt = db.Procurement.Count(p => string.Equals(p.DeliveryStatus, st, StringComparison.OrdinalIgnoreCase));
                decimal val = db.Procurement.Where(p => string.Equals(p.DeliveryStatus, st, StringComparison.OrdinalIgnoreCase)).Sum(p => p.SalesTotal);
                sb.AppendFormat("<row r=\"{0}\">", r);
                AppendCellXml(sb, "A" + r, TextCell(st));
                AppendCellXml(sb, "B" + r, NumCell(cnt, 4, string.Format("COUNTIF(Procurement!U2:U{0},A{1})", procLastRow, r)));
                AppendCellXml(sb, "C" + r, NumCell(val, 2, string.Format("SUMIF(Procurement!U2:U{0},A{1},Procurement!R2:R{0})", procLastRow, r)));
                sb.Append("</row>");
            }

            sb.Append("</sheetData>");
            sb.Append("</worksheet>");
            return sb.ToString();
        }

        private static void WriteEntry(ZipArchive zip, string path, string content)
        {
            var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
            using (var sw = new StreamWriter(entry.Open(), new UTF8Encoding(false)))
            {
                sw.Write(content);
            }
        }

        private static string SecurityEscape(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length);
            foreach (char c in s)
            {
                // Strip invalid XML 1.0 chars
                if (c == 0x9 || c == 0xA || c == 0xD || (c >= 0x20 && c <= 0xD7FF) || (c >= 0xE000 && c <= 0xFFFD))
                {
                    switch (c)
                    {
                        case '&': sb.Append("&amp;"); break;
                        case '<': sb.Append("&lt;"); break;
                        case '>': sb.Append("&gt;"); break;
                        case '"': sb.Append("&quot;"); break;
                        case '\'': sb.Append("&apos;"); break;
                        default: sb.Append(c); break;
                    }
                }
            }
            return sb.ToString();
        }
    }
}
