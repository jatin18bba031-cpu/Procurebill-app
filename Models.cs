using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace ProcurementBilling
{
    public static class DomainConstants
    {
        public static readonly string[] DeliveryStatuses = new[]
        {
            "Pending PO",
            "Ordered",
            "Will Deliver Today",
            "Partially Delivered",
            "Delivered",
            "On Hold",
            "Cancelled"
        };

        public static readonly string[] InvoiceStatuses = new[]
        {
            "Unpaid",
            "Partial",
            "Paid",
            "Overdue"
        };

        public static readonly string[] IndianStates = new[]
        {
            "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
            "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
            "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
            "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
            "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
            "Uttarakhand", "West Bengal", "Chandigarh", "Puducherry"
        };

        public static bool IsValidDeliveryStatus(string status)
        {
            return DeliveryStatuses.Any(s => string.Equals(s, status, StringComparison.OrdinalIgnoreCase));
        }

        public static string NormalizeDeliveryStatus(string status)
        {
            var match = DeliveryStatuses.FirstOrDefault(s => string.Equals(s, status, StringComparison.OrdinalIgnoreCase));
            return match ?? "Pending PO";
        }

        public static readonly string[] UserRoles = new[] { "Admin", "Procurement", "Billing", "Dispatch" };

        public static string[] GetAllowedModules(string role)
        {
            switch ((role ?? "").Trim().ToLowerInvariant())
            {
                case "procurement":
                    return new[] { "dashboard", "procurement", "deliveries", "challans", "vendors", "reports" };
                case "billing":
                    return new[] { "dashboard", "invoices", "challans", "clients", "reports" };
                case "dispatch":
                    return new[] { "deliveries", "challans" };
                default:
                    return new[] { "dashboard", "procurement", "deliveries", "challans", "invoices", "clients", "vendors", "reports", "settings" };
            }
        }
    }

    public static class SecurityCrypto
    {
        public static string HashPassword(string password)
        {
            byte[] salt = new byte[16];
            using (var rng = new RNGCryptoServiceProvider())
                rng.GetBytes(salt);

            using (var pbkdf2 = new Rfc2898DeriveBytes(password ?? "", salt, 10000))
            {
                byte[] hash = pbkdf2.GetBytes(32);
                return string.Format("pbkdf2$10000${0}${1}",
                    Convert.ToBase64String(salt),
                    Convert.ToBase64String(hash));
            }
        }

        public static bool IsHashed(string stored)
        {
            return !string.IsNullOrEmpty(stored) &&
                   (stored.StartsWith("pbkdf2$", StringComparison.Ordinal) || stored.StartsWith("sha256$", StringComparison.Ordinal));
        }

        public static bool VerifyPassword(string stored, string provided)
        {
            if (string.IsNullOrEmpty(stored) || provided == null) return false;
            if (stored.StartsWith("pbkdf2$", StringComparison.Ordinal))
            {
                var parts = stored.Split('$');
                if (parts.Length != 4) return false;
                int iters;
                if (!int.TryParse(parts[1], out iters) || iters < 1000) return false;
                byte[] salt = Convert.FromBase64String(parts[2]);
                byte[] expected = Convert.FromBase64String(parts[3]);
                using (var pbkdf2 = new Rfc2898DeriveBytes(provided, salt, iters))
                {
                    byte[] actual = pbkdf2.GetBytes(expected.Length);
                    return ConstantTimeEquals(expected, actual);
                }
            }
            if (stored.StartsWith("sha256$", StringComparison.Ordinal))
            {
                var parts = stored.Split('$');
                if (parts.Length != 3) return false;
                using (var sha = SHA256.Create())
                {
                    byte[] actual = sha.ComputeHash(Encoding.UTF8.GetBytes(parts[1] + ":" + provided));
                    string actualHex = BitConverter.ToString(actual).Replace("-", "").ToLowerInvariant();
                    return string.Equals(actualHex, parts[2], StringComparison.OrdinalIgnoreCase);
                }
            }
            // Legacy unhashed fallback (migrated on login/save)
            return ConstantTimeEquals(Encoding.UTF8.GetBytes(stored), Encoding.UTF8.GetBytes(provided));
        }

        public static string CreateSessionToken(string userId, string username, string role, byte[] secret, int ttlMinutes = 720)
        {
            long exp = DateTimeOffset.UtcNow.AddMinutes(ttlMinutes).ToUnixTimeSeconds();
            string payload = string.Format("{0}|{1}|{2}|{3}", userId, username, role, exp);
            string payloadB64 = Base64UrlEncode(Encoding.UTF8.GetBytes(payload));
            string sigB64 = Base64UrlEncode(ComputeHmac(Encoding.UTF8.GetBytes(payloadB64), secret));
            return payloadB64 + "." + sigB64;
        }

        public static bool TryValidateToken(string token, byte[] secret, out string userId, out string username, out string role)
        {
            userId = null; username = null; role = null;
            if (string.IsNullOrWhiteSpace(token)) return false;
            int dot = token.IndexOf('.');
            if (dot <= 0) return false;
            string payloadB64 = token.Substring(0, dot);
            string sigB64 = token.Substring(dot + 1);

            byte[] expectedSig = ComputeHmac(Encoding.UTF8.GetBytes(payloadB64), secret);
            byte[] actualSig;
            try { actualSig = Base64UrlDecode(sigB64); } catch { return false; }
            if (!ConstantTimeEquals(expectedSig, actualSig)) return false;

            string payload;
            try { payload = Encoding.UTF8.GetString(Base64UrlDecode(payloadB64)); } catch { return false; }
            var parts = payload.Split('|');
            if (parts.Length != 4) return false;
            long exp;
            if (!long.TryParse(parts[3], out exp)) return false;
            if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > exp) return false;

            userId = parts[0];
            username = parts[1];
            role = parts[2];
            return true;
        }

        private static byte[] ComputeHmac(byte[] data, byte[] key)
        {
            using (var hmac = new HMACSHA256(key))
                return hmac.ComputeHash(data);
        }

        private static bool ConstantTimeEquals(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        private static string Base64UrlEncode(byte[] bytes)
        {
            return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        private static byte[] Base64UrlDecode(string s)
        {
            string b64 = s.Replace('-', '+').Replace('_', '/');
            switch (b64.Length % 4)
            {
                case 2: b64 += "=="; break;
                case 3: b64 += "="; break;
            }
            return Convert.FromBase64String(b64);
        }
    }

    public class UserAccount
    {
        public string UserId { get; set; }
        public string Username { get; set; }
        public string Password { get; set; }
        public string FullName { get; set; }
        public string Role { get; set; }
        public bool IsActive { get; set; }
        public string CreatedAt { get; set; }
    }

    public class Client
    {
        public string ClientId { get; set; }
        public string Name { get; set; }
        public string ContactPerson { get; set; }
        public string Phone { get; set; }
        public string Email { get; set; }
        public string GSTIN { get; set; }
        public string State { get; set; }
        public string BillToAddress { get; set; }
        public string ShipToAddress { get; set; }
        public int CreditDays { get; set; }
        public string Notes { get; set; }
        public string CreatedAt { get; set; }
    }

    public class Vendor
    {
        public string VendorId { get; set; }
        public string Name { get; set; }
        public string Category { get; set; }
        public string ContactPerson { get; set; }
        public string Phone { get; set; }
        public string Email { get; set; }
        public string GSTIN { get; set; }
        public string State { get; set; }
        public string Address { get; set; }
        public string PaymentTerms { get; set; }
        public string Notes { get; set; }
        public string CreatedAt { get; set; }
    }

    public class ProcurementOrder
    {
        public string OrderId { get; set; }
        public string OrderDate { get; set; }
        public string PONumber { get; set; }
        public string ClientId { get; set; }
        public string ClientName { get; set; }
        public string VendorId { get; set; }
        public string VendorName { get; set; }
        public string ItemCode { get; set; }
        public string MaterialName { get; set; }
        public string Category { get; set; }
        public string HSNCode { get; set; }
        public string Unit { get; set; }
        public decimal OrderedQty { get; set; }
        public decimal DeliveredQty { get; set; }
        public decimal VendorRate { get; set; }
        public decimal ClientRate { get; set; }
        public decimal PurchaseTotal { get; set; }
        public decimal SalesTotal { get; set; }
        public decimal ProfitLoss { get; set; }
        public decimal MarginPct { get; set; }
        public string DeliveryStatus { get; set; }
        public string ExpectedDeliveryDate { get; set; }
        public string ActualDeliveryDate { get; set; }
        public string State { get; set; }
        public string Notes { get; set; }
        public decimal GSTRate { get; set; }

        public ProcurementOrder()
        {
            GSTRate = 18m;
        }

        public void RecalculateFinancials()
        {
            if (OrderedQty < 0) OrderedQty = 0;
            if (DeliveredQty < 0) DeliveredQty = 0;
            if (DeliveredQty > OrderedQty) DeliveredQty = OrderedQty;

            DeliveryStatus = DomainConstants.NormalizeDeliveryStatus(DeliveryStatus);
            if (DeliveryStatus == "Delivered")
            {
                DeliveredQty = OrderedQty;
                if (string.IsNullOrWhiteSpace(ActualDeliveryDate))
                    ActualDeliveryDate = DateTime.Today.ToString("yyyy-MM-dd");
            }
            else if (DeliveryStatus == "Pending PO" || DeliveryStatus == "Ordered" || DeliveryStatus == "Cancelled")
            {
                if (DeliveryStatus != "Partially Delivered")
                    DeliveredQty = 0;
            }

            PurchaseTotal = Math.Round(OrderedQty * VendorRate, 2);
            SalesTotal = Math.Round(OrderedQty * ClientRate, 2);
            ProfitLoss = Math.Round(SalesTotal - PurchaseTotal, 2);
            MarginPct = SalesTotal > 0 ? Math.Round((ProfitLoss / SalesTotal) * 100m, 2) : 0m;
        }
    }

    // Delivery Challan intentionally contains ZERO rate, price, or monetary fields.
    public class Challan
    {
        public string ChallanId { get; set; }
        public string ChallanNo { get; set; }
        public string ChallanDate { get; set; }
        public string ClientId { get; set; }
        public string ClientName { get; set; }
        public string State { get; set; }
        public string BillToName { get; set; }
        public string BillToAddress { get; set; }
        public string BillToGSTIN { get; set; }
        public string ShipToName { get; set; }
        public string ShipToAddress { get; set; }
        public string ShipToState { get; set; }
        public string ShipToContact { get; set; }
        public string VehicleNo { get; set; }
        public string Transporter { get; set; }
        public string LRNumber { get; set; }
        public string Status { get; set; }
        public string Notes { get; set; }
        public List<ChallanItem> Items { get; set; }

        public Challan()
        {
            Items = new List<ChallanItem>();
        }
    }

    public class ChallanItem
    {
        public string LineId { get; set; }
        public string ChallanId { get; set; }
        public string OrderId { get; set; }
        public string PONumber { get; set; }
        public string ItemCode { get; set; }
        public string MaterialName { get; set; }
        public string HSNCode { get; set; }
        public string Unit { get; set; }
        public decimal DispatchQty { get; set; }
        public string Remarks { get; set; }
    }

    public class Invoice
    {
        public string InvoiceId { get; set; }
        public string InvoiceNo { get; set; }
        public string InvoiceDate { get; set; }
        public string DueDate { get; set; }
        public string ClientId { get; set; }
        public string ClientName { get; set; }
        public string State { get; set; }
        public string BillToName { get; set; }
        public string BillToAddress { get; set; }
        public string BillToGSTIN { get; set; }
        public string ShipToName { get; set; }
        public string ShipToAddress { get; set; }
        public string TaxType { get; set; }
        public decimal Subtotal { get; set; }
        public decimal CGSTAmount { get; set; }
        public decimal SGSTAmount { get; set; }
        public decimal IGSTAmount { get; set; }
        public decimal GrandTotal { get; set; }
        public decimal PaidAmount { get; set; }
        public decimal BalanceDue { get; set; }
        public string InvoiceStatus { get; set; }
        public string Notes { get; set; }
        public string Remarks { get; set; }
        public string IRN { get; set; }
        public string AckNo { get; set; }
        public string AckDate { get; set; }
        public List<InvoiceItem> Items { get; set; }

        public Invoice()
        {
            Items = new List<InvoiceItem>();
        }

        public void EnsureIrnMetadata(string sellerGstin)
        {
            if (string.IsNullOrWhiteSpace(IRN))
            {
                string seed = string.Format("{0}|INV|{1}|{2}",
                    (sellerGstin ?? "").Trim().ToUpperInvariant(),
                    (InvoiceNo ?? InvoiceId ?? "").Trim().ToUpperInvariant(),
                    (InvoiceDate ?? "").Trim());
                using (var sha = SHA256.Create())
                {
                    byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(seed));
                    var sb = new StringBuilder(64);
                    foreach (byte b in hash) sb.Append(b.ToString("x2"));
                    IRN = sb.ToString();
                }
            }
            if (string.IsNullOrWhiteSpace(AckNo))
            {
                string digits = new string((InvoiceId ?? "0001").Where(char.IsDigit).ToArray());
                AckNo = "1126100489" + digits.PadLeft(5, '0');
            }
            if (string.IsNullOrWhiteSpace(AckDate))
                AckDate = string.IsNullOrWhiteSpace(InvoiceDate) ? DateTime.Today.ToString("yyyy-MM-dd") : InvoiceDate;
        }

        public string BuildGstQrPayload(AppSettings settings)
        {
            EnsureIrnMetadata(settings != null ? settings.CompanyGSTIN : "");
            string sellerGstin = settings != null ? (settings.CompanyGSTIN ?? "") : "";
            string buyerGstin = string.IsNullOrWhiteSpace(BillToGSTIN) ? "URP" : BillToGSTIN.Trim();
            string mainHsn = Items.Select(i => i.HSNCode).FirstOrDefault(h => !string.IsNullOrWhiteSpace(h)) ?? "9999";
            return string.Format(CultureInfo.InvariantCulture,
                "{0}|{1}|{2}|{3}|{4:0.00}|{5}|{6}|{7}",
                sellerGstin.Trim(), buyerGstin, (InvoiceNo ?? InvoiceId ?? "").Trim(),
                (InvoiceDate ?? "").Trim(), GrandTotal, Items.Count, mainHsn.Trim(), IRN.Trim());
        }

        public void RecalculateTotals(string companyState)
        {
            Subtotal = 0m;
            decimal totalTax = 0m;
            bool isIntraState = !string.IsNullOrWhiteSpace(companyState) &&
                                string.Equals(companyState.Trim(), (State ?? "").Trim(), StringComparison.OrdinalIgnoreCase);

            TaxType = isIntraState ? "CGST+SGST" : "IGST";

            foreach (var item in Items)
            {
                item.TaxableValue = Math.Round(item.Qty * item.SellingRate, 2);
                item.TaxAmount = Math.Round(item.TaxableValue * (item.TaxPct / 100m), 2);
                item.LineTotal = Math.Round(item.TaxableValue + item.TaxAmount, 2);
                Subtotal += item.TaxableValue;
                totalTax += item.TaxAmount;
            }

            Subtotal = Math.Round(Subtotal, 2);
            if (isIntraState)
            {
                CGSTAmount = Math.Round(totalTax / 2m, 2);
                SGSTAmount = Math.Round(totalTax - CGSTAmount, 2);
                IGSTAmount = 0m;
            }
            else
            {
                CGSTAmount = 0m;
                SGSTAmount = 0m;
                IGSTAmount = Math.Round(totalTax, 2);
            }

            GrandTotal = Math.Round(Subtotal + CGSTAmount + SGSTAmount + IGSTAmount, 2);
            if (PaidAmount < 0) PaidAmount = 0;
            if (PaidAmount > GrandTotal) PaidAmount = GrandTotal;
            BalanceDue = Math.Round(GrandTotal - PaidAmount, 2);

            if (BalanceDue <= 0.01m && GrandTotal > 0)
            {
                BalanceDue = 0m;
                InvoiceStatus = "Paid";
            }
            else if (PaidAmount > 0)
            {
                InvoiceStatus = "Partial";
            }
            else
            {
                DateTime due;
                if (DateTime.TryParse(DueDate, out due) && due.Date < DateTime.Today)
                    InvoiceStatus = "Overdue";
                else
                    InvoiceStatus = "Unpaid";
            }
        }
    }

    public class InvoiceItem
    {
        public string LineId { get; set; }
        public string InvoiceId { get; set; }
        public string OrderId { get; set; }
        public string PONumber { get; set; }
        public string MaterialName { get; set; }
        public string HSNCode { get; set; }
        public string Unit { get; set; }
        public decimal Qty { get; set; }
        public decimal SellingRate { get; set; }
        public decimal TaxPct { get; set; }
        public decimal TaxableValue { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal LineTotal { get; set; }
    }

    public class AppSettings
    {
        public string CompanyName { get; set; }
        public string CompanyAddress { get; set; }
        public string CompanyGSTIN { get; set; }
        public string CompanyState { get; set; }
        public string CompanyPhone { get; set; }
        public string CompanyEmail { get; set; }
        public decimal DefaultTaxPct { get; set; }
        public string CurrencySymbol { get; set; }
        public string LogoMonogram { get; set; }
        public string LogoColor { get; set; }
        public string LogoTagline { get; set; }
        public string CompanyLogoDataUrl { get; set; }
        public string SignatureDataUrl { get; set; }
        public string SignatoryName { get; set; }
        public string SignatoryTitle { get; set; }
        public string BankName { get; set; }
        public string BankAccountNo { get; set; }
        public string BankIFSC { get; set; }
        public string BankBranch { get; set; }
        public string InvoiceTerms { get; set; }
        public string DriveFolderId { get; set; }
        public string DriveFolderUrl { get; set; }
        public string DriveDbFileId { get; set; }
        public string CloudApiUrl { get; set; }
        public string RemoteServerUrl { get; set; }
    }

    public class AppDatabase
    {
        public AppSettings Settings { get; set; }
        public List<UserAccount> Users { get; set; }
        public List<Client> Clients { get; set; }
        public List<Vendor> Vendors { get; set; }
        public List<ProcurementOrder> Procurement { get; set; }
        public List<Challan> Challans { get; set; }
        public List<Invoice> Invoices { get; set; }

        public AppDatabase()
        {
            Settings = new AppSettings
            {
                CompanyName = "Apex Industrial Supply & Logistics Pvt. Ltd.",
                CompanyAddress = "Plot 42, MIDC Industrial Area, Andheri East, Mumbai - 400093",
                CompanyGSTIN = "27AABCA9081K1Z5",
                CompanyState = "Maharashtra",
                CompanyPhone = "+91 22 4890 3210",
                CompanyEmail = "billing@apexsupply.in",
                DefaultTaxPct = 18m,
                CurrencySymbol = "INR",
                LogoMonogram = "PB",
                LogoColor = "#2563eb",
                LogoTagline = "Procurement & Billing",
                CompanyLogoDataUrl = "",
                SignatureDataUrl = "",
                SignatoryName = "Authorized Signatory",
                SignatoryTitle = "Procurement & Finance Head",
                BankName = "HDFC Bank Ltd.",
                BankAccountNo = "50200048192034",
                BankIFSC = "HDFC0000142",
                BankBranch = "Andheri East, Mumbai",
                InvoiceTerms = "1. Goods once sold will not be taken back. 2. Payment due as per credit terms. 3. Subject to home state jurisdiction.",
                DriveFolderId = "1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp",
                DriveFolderUrl = "https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp",
                DriveDbFileId = "12EwNKP4UwiwRMQXMeXjMaj9BhM_eJQKT",
                CloudApiUrl = "",
                RemoteServerUrl = ""
            };
            Users = new List<UserAccount>();
            Clients = new List<Client>();
            Vendors = new List<Vendor>();
            Procurement = new List<ProcurementOrder>();
            Challans = new List<Challan>();
            Invoices = new List<Invoice>();
        }
    }
}
