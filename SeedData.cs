using System;
using System.Collections.Generic;

namespace ProcurementBilling
{
    public static class SeedData
    {
        public static List<UserAccount> CreateDefaultUsers()
        {
            return new List<UserAccount>
            {
                new UserAccount { UserId = "USR-001", Username = "admin", Password = SecurityCrypto.HashPassword("admin123"), FullName = "System Administrator", Role = "Admin", IsActive = true, CreatedAt = "2026-11-01" },
                new UserAccount { UserId = "USR-002", Username = "procure", Password = SecurityCrypto.HashPassword("procure123"), FullName = "Procurement Manager", Role = "Procurement", IsActive = true, CreatedAt = "2026-11-01" },
                new UserAccount { UserId = "USR-003", Username = "billing", Password = SecurityCrypto.HashPassword("billing123"), FullName = "Billing & Accounts", Role = "Billing", IsActive = true, CreatedAt = "2026-11-01" },
                new UserAccount { UserId = "USR-004", Username = "dispatch", Password = SecurityCrypto.HashPassword("dispatch123"), FullName = "Dispatch & Delivery Staff", Role = "Dispatch", IsActive = true, CreatedAt = "2026-11-01" }
            };
        }

        public static AppDatabase CreateInitialDatabase()
        {
            var db = new AppDatabase();
            db.Users = CreateDefaultUsers();

            db.Clients = new List<Client>
            {
                new Client
                {
                    ClientId = "CL-001",
                    Name = "Sahyadri Heavy Engineering Ltd.",
                    ContactPerson = "Rajesh Kulkarni",
                    Phone = "+91 98201 44512",
                    Email = "procurement@sahyadrieng.in",
                    GSTIN = "27AAACS4421M1Z8",
                    State = "Maharashtra",
                    BillToAddress = "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083",
                    ShipToAddress = "Gate 3, Chakan MIDC Phase II, Pune - 410501",
                    CreditDays = 30,
                    Notes = "Priority manufacturing client; intra-state Maharashtra billing.",
                    CreatedAt = "2026-11-01"
                },
                new Client
                {
                    ClientId = "CL-002",
                    Name = "Narmada Petrochem & Infra Pvt. Ltd.",
                    ContactPerson = "Meera Patel",
                    Phone = "+91 98795 22108",
                    Email = "accounts@narmadapetro.com",
                    GSTIN = "24AABCN8890D1Z2",
                    State = "Gujarat",
                    BillToAddress = "402 Titanium Square, S.G. Highway, Ahmedabad - 380054",
                    ShipToAddress = "Dahej SEZ Plot 18, Bharuch, Gujarat - 392130",
                    CreditDays = 45,
                    Notes = "Requires E-Way bill & Challan without rates at Dahej gate.",
                    CreatedAt = "2026-11-04"
                },
                new Client
                {
                    ClientId = "CL-003",
                    Name = "Deccan Precision Systems",
                    ContactPerson = "Karthik Rao",
                    Phone = "+91 99001 77340",
                    Email = "ops@deccanprecision.co.in",
                    GSTIN = "29AABCD3319R1Z6",
                    State = "Karnataka",
                    BillToAddress = "88 Indiranagar 100ft Road, Bengaluru - 560038",
                    ShipToAddress = "Peenya Industrial Area Stage III, Bengaluru - 560058",
                    CreditDays = 30,
                    Notes = "Automated assembly line spares & sensors.",
                    CreatedAt = "2026-11-10"
                },
                new Client
                {
                    ClientId = "CL-004",
                    Name = "Indraprastha Metro Contractors",
                    ContactPerson = "Vikram Malhotra",
                    Phone = "+91 98112 60981",
                    Email = "billing@indrametro.in",
                    GSTIN = "07AAACI5120L1Z4",
                    State = "Delhi",
                    BillToAddress = "21 Barakhamba Road, Connaught Place, New Delhi - 110001",
                    ShipToAddress = "Depot Yard 4, Mundka Industrial Corridor, New Delhi - 110041",
                    CreditDays = 15,
                    Notes = "Strict inspection prior to invoice release.",
                    CreatedAt = "2026-11-14"
                }
            };

            db.Vendors = new List<Vendor>
            {
                new Vendor
                {
                    VendorId = "VN-001",
                    Name = "Bharat Switchgear & Cables Co.",
                    Category = "Electricals",
                    ContactPerson = "Suresh Nair",
                    Phone = "+91 98220 31900",
                    Email = "sales@bharatswitchgear.in",
                    GSTIN = "27AAACB7712H1Z1",
                    State = "Maharashtra",
                    Address = "Unit 14, Rabale MIDC, Navi Mumbai - 400701",
                    PaymentTerms = "Net 15 Days",
                    Notes = "Authorized switchgear & armoured cable supplier.",
                    CreatedAt = "2026-10-20"
                },
                new Vendor
                {
                    VendorId = "VN-002",
                    Name = "Kalyani Steel & Alloy Tubes",
                    Category = "Steel & Pipes",
                    ContactPerson = "Amitabh Deshmukh",
                    Phone = "+91 97650 88214",
                    Email = "dispatch@kalyanitubes.com",
                    GSTIN = "27AAACK9941B1Z7",
                    State = "Maharashtra",
                    Address = "Plot 9, Bhosari Industrial Estate, Pune - 411026",
                    PaymentTerms = "50% Advance / 50% Delivery",
                    Notes = "Seamless SS & MS pipes with mill test certificates.",
                    CreatedAt = "2026-10-24"
                },
                new Vendor
                {
                    VendorId = "VN-003",
                    Name = "Zenith Industrial Automation",
                    Category = "Automation & Valves",
                    ContactPerson = "Priya Iyer",
                    Phone = "+91 98450 55419",
                    Email = "orders@zenithauto.in",
                    GSTIN = "29AAACZ1087P1Z3",
                    State = "Karnataka",
                    Address = "Electronic City Phase 1, Hosur Road, Bengaluru - 560100",
                    PaymentTerms = "Net 30 Days",
                    Notes = "PLC modules, pneumatic valves, and pressure transmitters.",
                    CreatedAt = "2026-10-28"
                },
                new Vendor
                {
                    VendorId = "VN-004",
                    Name = "ShieldPro Packaging & Safety",
                    Category = "Packaging & PPE",
                    ContactPerson = "Harpreet Singh",
                    Phone = "+91 98104 33710",
                    Email = "info@shieldpro.co.in",
                    GSTIN = "06AAACS6602E1Z9",
                    State = "Haryana",
                    Address = "Sector 37 Pace City II, Gurugram - 122001",
                    PaymentTerms = "Net 20 Days",
                    Notes = "Heavy-duty pallets, strapping, and industrial PPE kits.",
                    CreatedAt = "2026-11-02"
                }
            };

            db.Procurement = new List<ProcurementOrder>
            {
                new ProcurementOrder
                {
                    OrderId = "PO-0001",
                    OrderDate = "2026-11-18",
                    PONumber = "PO/26-27/101",
                    ClientId = "CL-001", ClientName = "Sahyadri Heavy Engineering Ltd.",
                    VendorId = "VN-001", VendorName = "Bharat Switchgear & Cables Co.",
                    ItemCode = "EL-440", MaterialName = "4-Core Armoured Copper Cable 95 sqmm",
                    Category = "Electricals", HSNCode = "8544", Unit = "Mtr",
                    OrderedQty = 500, DeliveredQty = 500,
                    VendorRate = 680m, ClientRate = 845m,
                    DeliveryStatus = "Delivered",
                    ExpectedDeliveryDate = "2026-11-25", ActualDeliveryDate = "2026-11-24",
                    State = "Maharashtra", Notes = "Delivered to Chakan plant & billed."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0002",
                    OrderDate = "2026-11-20",
                    PONumber = "PO/26-27/102",
                    ClientId = "CL-001", ClientName = "Sahyadri Heavy Engineering Ltd.",
                    VendorId = "VN-002", VendorName = "Kalyani Steel & Alloy Tubes",
                    ItemCode = "ST-304", MaterialName = "SS 304 Seamless Pipe 2 Inch Sch 40",
                    Category = "Steel & Pipes", HSNCode = "7304", Unit = "Mtr",
                    OrderedQty = 200, DeliveredQty = 200,
                    VendorRate = 1420m, ClientRate = 1790m,
                    DeliveryStatus = "Delivered",
                    ExpectedDeliveryDate = "2026-11-28", ActualDeliveryDate = "2026-11-27",
                    State = "Maharashtra", Notes = "Mill cert verified."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0003",
                    OrderDate = "2026-11-26",
                    PONumber = "PO/26-27/103",
                    ClientId = "CL-002", ClientName = "Narmada Petrochem & Infra Pvt. Ltd.",
                    VendorId = "VN-003", VendorName = "Zenith Industrial Automation",
                    ItemCode = "AV-910", MaterialName = "Flameproof Pressure Transmitter 0-40 Bar",
                    Category = "Automation & Valves", HSNCode = "9026", Unit = "Nos",
                    OrderedQty = 24, DeliveredQty = 24,
                    VendorRate = 8200m, ClientRate = 10400m,
                    DeliveryStatus = "Delivered",
                    ExpectedDeliveryDate = "2026-12-03", ActualDeliveryDate = "2026-12-02",
                    State = "Gujarat", Notes = "Dispatched to Dahej SEZ."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0004",
                    OrderDate = "2026-12-01",
                    PONumber = "PO/26-27/104",
                    ClientId = "CL-003", ClientName = "Deccan Precision Systems",
                    VendorId = "VN-003", VendorName = "Zenith Industrial Automation",
                    ItemCode = "AV-205", MaterialName = "Siemens S7-1200 PLC Expansion Module",
                    Category = "Automation & Valves", HSNCode = "8537", Unit = "Nos",
                    OrderedQty = 18, DeliveredQty = 18,
                    VendorRate = 11500m, ClientRate = 14200m, GSTRate = 18m,
                    DeliveryStatus = "Delivered",
                    ExpectedDeliveryDate = "2026-12-09", ActualDeliveryDate = "2026-12-08",
                    State = "Karnataka", Notes = "Delivered, ready to invoice."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0005",
                    OrderDate = "2026-12-05",
                    PONumber = "PO/26-27/105",
                    ClientId = "CL-002", ClientName = "Narmada Petrochem & Infra Pvt. Ltd.",
                    VendorId = "VN-002", VendorName = "Kalyani Steel & Alloy Tubes",
                    ItemCode = "ST-316", MaterialName = "SS 316L Flanged Gate Valve 4 Inch",
                    Category = "Steel & Pipes", HSNCode = "8481", Unit = "Nos",
                    OrderedQty = 16, DeliveredQty = 10,
                    VendorRate = 12800m, ClientRate = 15600m, GSTRate = 12m,
                    DeliveryStatus = "Partially Delivered",
                    ExpectedDeliveryDate = "2026-12-18", ActualDeliveryDate = "",
                    State = "Gujarat", Notes = "10 Nos delivered via DC-0002; 6 Nos balance."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0006",
                    OrderDate = "2026-12-09",
                    PONumber = "PO/26-27/106",
                    ClientId = "CL-001", ClientName = "Sahyadri Heavy Engineering Ltd.",
                    VendorId = "VN-001", VendorName = "Bharat Switchgear & Cables Co.",
                    ItemCode = "EL-115", MaterialName = "400A MCCB 3-Pole Motorized Breaker",
                    Category = "Electricals", HSNCode = "8536", Unit = "Nos",
                    OrderedQty = 12, DeliveredQty = 0,
                    VendorRate = 16500m, ClientRate = 19950m, GSTRate = 28m,
                    DeliveryStatus = "Will Deliver Today",
                    ExpectedDeliveryDate = "2026-12-15", ActualDeliveryDate = "",
                    State = "Maharashtra", Notes = "Out for delivery to Chakan."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0007",
                    OrderDate = "2026-12-10",
                    PONumber = "PO/26-27/107",
                    ClientId = "CL-004", ClientName = "Indraprastha Metro Contractors",
                    VendorId = "VN-004", VendorName = "ShieldPro Packaging & Safety",
                    ItemCode = "PK-088", MaterialName = "Fire-Retardant Safety Harness & Helmet Kit",
                    Category = "Packaging & PPE", HSNCode = "6506", Unit = "Set",
                    OrderedQty = 150, DeliveredQty = 0,
                    VendorRate = 1120m, ClientRate = 1480m,
                    DeliveryStatus = "Ordered",
                    ExpectedDeliveryDate = "2026-12-20", ActualDeliveryDate = "",
                    State = "Delhi", Notes = "In production at Gurugram facility."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0008",
                    OrderDate = "2026-12-12",
                    PONumber = "PO/26-27/108",
                    ClientId = "CL-003", ClientName = "Deccan Precision Systems",
                    VendorId = "VN-001", VendorName = "Bharat Switchgear & Cables Co.",
                    ItemCode = "EL-710", MaterialName = "24V DC Industrial SMPS 20A DIN-Rail",
                    Category = "Electricals", HSNCode = "8504", Unit = "Nos",
                    OrderedQty = 40, DeliveredQty = 0,
                    VendorRate = 3400m, ClientRate = 3150m,
                    DeliveryStatus = "On Hold",
                    ExpectedDeliveryDate = "2026-12-22", ActualDeliveryDate = "",
                    State = "Karnataka", Notes = "Rate revision requested — vendor price hike caused negative margin."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0009",
                    OrderDate = "2026-12-13",
                    PONumber = "PO/26-27/109",
                    ClientId = "CL-004", ClientName = "Indraprastha Metro Contractors",
                    VendorId = "VN-002", VendorName = "Kalyani Steel & Alloy Tubes",
                    ItemCode = "ST-110", MaterialName = "Heavy Galvanized Cable Tray 300mm",
                    Category = "Steel & Pipes", HSNCode = "7308", Unit = "Mtr",
                    OrderedQty = 320, DeliveredQty = 0,
                    VendorRate = 540m, ClientRate = 710m,
                    DeliveryStatus = "Pending PO",
                    ExpectedDeliveryDate = "2026-12-26", ActualDeliveryDate = "",
                    State = "Delhi", Notes = "Awaiting signed vendor PO confirmation."
                },
                new ProcurementOrder
                {
                    OrderId = "PO-0010",
                    OrderDate = "2026-11-29",
                    PONumber = "PO/26-27/110",
                    ClientId = "CL-004", ClientName = "Indraprastha Metro Contractors",
                    VendorId = "VN-004", VendorName = "ShieldPro Packaging & Safety",
                    ItemCode = "PK-021", MaterialName = "Shrink Wrap Stretch Film 500mm Roll",
                    Category = "Packaging & PPE", HSNCode = "3920", Unit = "Box",
                    OrderedQty = 60, DeliveredQty = 0,
                    VendorRate = 1850m, ClientRate = 2250m,
                    DeliveryStatus = "Cancelled",
                    ExpectedDeliveryDate = "2026-12-05", ActualDeliveryDate = "",
                    State = "Delhi", Notes = "Cancelled by client due to spec change."
                }
            };

            foreach (var p in db.Procurement)
                p.RecalculateFinancials();

            db.Challans = new List<Challan>
            {
                new Challan
                {
                    ChallanId = "DC-0001",
                    ChallanNo = "DC/26-27/001",
                    ChallanDate = "2026-11-24",
                    ClientId = "CL-001", ClientName = "Sahyadri Heavy Engineering Ltd.",
                    State = "Maharashtra",
                    BillToName = "Sahyadri Heavy Engineering Ltd.",
                    BillToAddress = "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083",
                    BillToGSTIN = "27AAACS4421M1Z8",
                    ShipToName = "Sahyadri Chakan Works - Gate 3",
                    ShipToAddress = "Gate 3, Chakan MIDC Phase II, Pune - 410501",
                    ShipToState = "Maharashtra",
                    ShipToContact = "Rajesh Kulkarni (+91 98201 44512)",
                    VehicleNo = "MH-14-HG-4821",
                    Transporter = "Shree Sai Roadlines",
                    LRNumber = "LR-88412",
                    Status = "Delivered",
                    Notes = "Material delivered without commercial rates as requested.",
                    Items = new List<ChallanItem>
                    {
                        new ChallanItem
                        {
                            LineId = "DCL-001", ChallanId = "DC-0001", OrderId = "PO-0001",
                            PONumber = "PO/26-27/101", ItemCode = "EL-440",
                            MaterialName = "4-Core Armoured Copper Cable 95 sqmm",
                            HSNCode = "8544", Unit = "Mtr", DispatchQty = 500,
                            Remarks = "2 Drums sealed"
                        },
                        new ChallanItem
                        {
                            LineId = "DCL-002", ChallanId = "DC-0001", OrderId = "PO-0002",
                            PONumber = "PO/26-27/102", ItemCode = "ST-304",
                            MaterialName = "SS 304 Seamless Pipe 2 Inch Sch 40",
                            HSNCode = "7304", Unit = "Mtr", DispatchQty = 200,
                            Remarks = "Bundled with MTC"
                        }
                    }
                },
                new Challan
                {
                    ChallanId = "DC-0002",
                    ChallanNo = "DC/26-27/002",
                    ChallanDate = "2026-12-02",
                    ClientId = "CL-002", ClientName = "Narmada Petrochem & Infra Pvt. Ltd.",
                    State = "Gujarat",
                    BillToName = "Narmada Petrochem & Infra Pvt. Ltd.",
                    BillToAddress = "402 Titanium Square, S.G. Highway, Ahmedabad - 380054",
                    BillToGSTIN = "24AABCN8890D1Z2",
                    ShipToName = "Narmada Dahej SEZ Terminal",
                    ShipToAddress = "Dahej SEZ Plot 18, Bharuch, Gujarat - 392130",
                    ShipToState = "Gujarat",
                    ShipToContact = "Meera Patel (+91 98795 22108)",
                    VehicleNo = "GJ-16-AV-7720",
                    Transporter = "BlueDart Surface Freight",
                    LRNumber = "BD-99301",
                    Status = "Delivered",
                    Notes = "Lot 1 partial valves + transmitters.",
                    Items = new List<ChallanItem>
                    {
                        new ChallanItem
                        {
                            LineId = "DCL-003", ChallanId = "DC-0002", OrderId = "PO-0003",
                            PONumber = "PO/26-27/103", ItemCode = "AV-910",
                            MaterialName = "Flameproof Pressure Transmitter 0-40 Bar",
                            HSNCode = "9026", Unit = "Nos", DispatchQty = 24,
                            Remarks = "Calibration certs enclosed"
                        },
                        new ChallanItem
                        {
                            LineId = "DCL-004", ChallanId = "DC-0002", OrderId = "PO-0005",
                            PONumber = "PO/26-27/105", ItemCode = "ST-316",
                            MaterialName = "SS 316L Flanged Gate Valve 4 Inch",
                            HSNCode = "8481", Unit = "Nos", DispatchQty = 10,
                            Remarks = "Partial lot 1 of 16"
                        }
                    }
                }
            };

            var inv1 = new Invoice
            {
                InvoiceId = "INV-0001",
                InvoiceNo = "INV/26-27/001",
                InvoiceDate = "2026-11-28",
                DueDate = "2026-12-28",
                ClientId = "CL-001",
                ClientName = "Sahyadri Heavy Engineering Ltd.",
                State = "Maharashtra",
                BillToName = "Sahyadri Heavy Engineering Ltd.",
                BillToAddress = "Tower B, 6th Floor, Corporate Park, Vikhroli West, Mumbai - 400083",
                BillToGSTIN = "27AAACS4421M1Z8",
                ShipToName = "Sahyadri Chakan Works - Gate 3",
                ShipToAddress = "Gate 3, Chakan MIDC Phase II, Pune - 410501",
                PaidAmount = 921108m,
                Notes = "Full payment received via NEFT Ref #893201.",
                Items = new List<InvoiceItem>
                {
                    new InvoiceItem
                    {
                        LineId = "INL-001", InvoiceId = "INV-0001", OrderId = "PO-0001",
                        PONumber = "PO/26-27/101", MaterialName = "4-Core Armoured Copper Cable 95 sqmm",
                        HSNCode = "8544", Unit = "Mtr", Qty = 500, SellingRate = 845m, TaxPct = 18m
                    },
                    new InvoiceItem
                    {
                        LineId = "INL-002", InvoiceId = "INV-0001", OrderId = "PO-0002",
                        PONumber = "PO/26-27/102", MaterialName = "SS 304 Seamless Pipe 2 Inch Sch 40",
                        HSNCode = "7304", Unit = "Mtr", Qty = 200, SellingRate = 1790m, TaxPct = 18m
                    }
                }
            };
            inv1.RecalculateTotals(db.Settings.CompanyState);

            var inv2 = new Invoice
            {
                InvoiceId = "INV-0002",
                InvoiceNo = "INV/26-27/002",
                InvoiceDate = "2026-12-03",
                DueDate = "2027-01-17",
                ClientId = "CL-002",
                ClientName = "Narmada Petrochem & Infra Pvt. Ltd.",
                State = "Gujarat",
                BillToName = "Narmada Petrochem & Infra Pvt. Ltd.",
                BillToAddress = "402 Titanium Square, S.G. Highway, Ahmedabad - 380054",
                BillToGSTIN = "24AABCN8890D1Z2",
                ShipToName = "Narmada Dahej SEZ Terminal",
                ShipToAddress = "Dahej SEZ Plot 18, Bharuch, Gujarat - 392130",
                PaidAmount = 150000m,
                Notes = "Part advance adjusted; balance due Net 45.",
                Items = new List<InvoiceItem>
                {
                    new InvoiceItem
                    {
                        LineId = "INL-003", InvoiceId = "INV-0002", OrderId = "PO-0003",
                        PONumber = "PO/26-27/103", MaterialName = "Flameproof Pressure Transmitter 0-40 Bar",
                        HSNCode = "9026", Unit = "Nos", Qty = 24, SellingRate = 10400m, TaxPct = 18m
                    }
                }
            };
            inv2.RecalculateTotals(db.Settings.CompanyState);

            db.Invoices = new List<Invoice> { inv1, inv2 };
            return db;
        }
    }
}
