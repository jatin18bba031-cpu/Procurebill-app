using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace ProcurementBilling
{
    public class StatusUpdateReq
    {
        public string OrderId { get; set; }
        public string DeliveryStatus { get; set; }
        public decimal? DeliveredQty { get; set; }
        public string ActualDeliveryDate { get; set; }
        public string Notes { get; set; }
    }

    public class ChallanStatusReq
    {
        public string ChallanId { get; set; }
        public string Status { get; set; }
    }

    public class InvoicePaymentReq
    {
        public string InvoiceId { get; set; }
        public decimal PaidAmount { get; set; }
        public string Notes { get; set; }
    }

    public class CreateInvoiceReq
    {
        public string InvoiceId { get; set; }
        public string InvoiceNo { get; set; }
        public string InvoiceDate { get; set; }
        public string DueDate { get; set; }
        public string ClientId { get; set; }
        public string State { get; set; }
        public string BillToName { get; set; }
        public string BillToAddress { get; set; }
        public string BillToGSTIN { get; set; }
        public string ShipToName { get; set; }
        public string ShipToAddress { get; set; }
        public decimal PaidAmount { get; set; }
        public string Notes { get; set; }
        public string IRN { get; set; }
        public string AckNo { get; set; }
        public string AckDate { get; set; }
        public string Remarks { get; set; }
        public List<CreateInvoiceLineReq> Items { get; set; }
    }

    public class ChangePasswordReq
    {
        public string CurrentPassword { get; set; }
        public string NewPassword { get; set; }
    }

    public class CreateInvoiceLineReq
    {
        public string OrderId { get; set; }
        public decimal? TaxPct { get; set; }
        public decimal? SellingRate { get; set; }
    }

    public class LoginReq
    {
        public string Username { get; set; }
        public string Password { get; set; }
    }

    public class UserUpsertReq
    {
        public string UserId { get; set; }
        public string Username { get; set; }
        public string Password { get; set; }
        public string FullName { get; set; }
        public string Role { get; set; }
        public bool IsActive { get; set; }
    }

    public class ReportPdfReq
    {
        public string clientId { get; set; }
        public string vendorId { get; set; }
        public string status { get; set; }
        public string state { get; set; }
        public string from { get; set; }
        public string to { get; set; }
        public string q { get; set; }
        public string remarks { get; set; }
        public string signatureDataUrl { get; set; }
        public string signatoryName { get; set; }
        public string signatoryTitle { get; set; }
    }

    public class SimpleHttpServer
    {
        private readonly int _port;
        private readonly bool _lanMode;
        private readonly string _webRoot;
        private readonly ExcelWorkbookStore _store;
        private readonly JavaScriptSerializer _json;
        private readonly byte[] _authSecret;
        private AppDatabase _db;
        private readonly object _dbLock = new object();
        private TcpListener _listener;
        private volatile bool _running;
        [ThreadStatic]
        private static string _currentCorsOrigin;

        public SimpleHttpServer(int port, string webRoot, ExcelWorkbookStore store, bool lanMode = false)
        {
            _port = port;
            _lanMode = lanMode;
            _webRoot = webRoot;
            _store = store;
            _json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            _authSecret = LoadOrCreateSecret(Path.GetDirectoryName(store.FilePath));
            _db = _store.LoadOrInitialize(SeedData.CreateInitialDatabase);
            // Upgrade any legacy plaintext passwords in tblUsers to salted PBKDF2 hashes on startup
            bool upgraded = false;
            foreach (var u in _db.Users ?? new List<UserAccount>())
            {
                if (!string.IsNullOrEmpty(u.Password) && !SecurityCrypto.IsHashed(u.Password))
                {
                    u.Password = SecurityCrypto.HashPassword(u.Password);
                    upgraded = true;
                }
            }
            if (upgraded) _store.Save(_db);
        }

        private static byte[] LoadOrCreateSecret(string dataDir)
        {
            try
            {
                if (!Directory.Exists(dataDir)) Directory.CreateDirectory(dataDir);
                string secretPath = Path.Combine(dataDir, ".auth_secret");
                if (File.Exists(secretPath))
                {
                    byte[] existing = File.ReadAllBytes(secretPath);
                    if (existing.Length >= 32) return existing;
                }
                byte[] fresh = new byte[32];
                using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(fresh);
                File.WriteAllBytes(secretPath, fresh);
                return fresh;
            }
            catch
            {
                byte[] fallback = new byte[32];
                using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(fallback);
                return fallback;
            }
        }

        public void Start()
        {
            IPAddress bindAddr = _lanMode ? IPAddress.Any : IPAddress.Loopback;
            _listener = new TcpListener(bindAddr, _port);
            _listener.Start();
            _running = true;
            Console.WriteLine("Procurement & Billing Server listening on http://127.0.0.1:{0}/", _port);
            if (_lanMode)
            {
                foreach (var ip in GetLanAddresses())
                    Console.WriteLine("Mobile Phone LAN URL: http://{0}:{1}/", ip, _port);
            }
            Console.WriteLine("Excel Database: {0}", _store.FilePath);

            while (_running)
            {
                try
                {
                    var client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                }
                catch (SocketException)
                {
                    if (!_running) break;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("Accept error: " + ex.Message);
                }
            }
        }

        public void Stop()
        {
            _running = false;
            try { if (_listener != null) _listener.Stop(); } catch { }
        }

        private void HandleClient(TcpClient tcp)
        {
            try
            {
                tcp.ReceiveTimeout = 15000;
                tcp.SendTimeout = 15000;
                using (tcp)
                using (var stream = tcp.GetStream())
                {
                    var req = ReadHttpRequest(stream);
                    if (req == null) return;
                    RouteRequest(req, stream);
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Client handler error: " + ex.Message);
            }
        }

        private class HttpReq
        {
            public string Method;
            public string Path;
            public Dictionary<string, string> Query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public string Body;
        }

        private static HttpReq ReadHttpRequest(NetworkStream stream)
        {
            var headerBytes = new MemoryStream();
            var buf = new byte[4096];
            int headerEnd = -1;
            int totalRead = 0;

            while (headerEnd < 0)
            {
                int n = stream.Read(buf, 0, buf.Length);
                if (n <= 0) return null;
                headerBytes.Write(buf, 0, n);
                totalRead += n;
                var raw = headerBytes.ToArray();
                headerEnd = FindHeaderEnd(raw);
                if (totalRead > 1024 * 1024) return null;
            }

            byte[] allSoFar = headerBytes.ToArray();
            string headerText = Encoding.UTF8.GetString(allSoFar, 0, headerEnd);
            var lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return null;

            var firstParts = lines[0].Split(' ');
            if (firstParts.Length < 2) return null;

            var req = new HttpReq { Method = firstParts[0].ToUpperInvariant() };
            string rawUrl = firstParts[1];
            int qIdx = rawUrl.IndexOf('?');
            if (qIdx >= 0)
            {
                req.Path = Uri.UnescapeDataString(rawUrl.Substring(0, qIdx));
                string qs = rawUrl.Substring(qIdx + 1);
                foreach (var pair in qs.Split(new[] { '&' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    int eq = pair.IndexOf('=');
                    if (eq >= 0)
                    {
                        string k = Uri.UnescapeDataString(pair.Substring(0, eq).Replace('+', ' '));
                        string v = Uri.UnescapeDataString(pair.Substring(eq + 1).Replace('+', ' '));
                        req.Query[k] = v;
                    }
                    else
                    {
                        req.Query[Uri.UnescapeDataString(pair)] = "";
                    }
                }
            }
            else
            {
                req.Path = Uri.UnescapeDataString(rawUrl);
            }

            for (int i = 1; i < lines.Length; i++)
            {
                int colon = lines[i].IndexOf(':');
                if (colon > 0)
                {
                    string k = lines[i].Substring(0, colon).Trim();
                    string v = lines[i].Substring(colon + 1).Trim();
                    req.Headers[k] = v;
                }
            }

            int contentLen = 0;
            string clStr;
            if (req.Headers.TryGetValue("Content-Length", out clStr))
                int.TryParse(clStr, out contentLen);

            if (contentLen > 0)
            {
                int bodyStart = headerEnd + 4;
                int alreadyHave = allSoFar.Length - bodyStart;
                var bodyMs = new MemoryStream();
                if (alreadyHave > 0)
                    bodyMs.Write(allSoFar, bodyStart, Math.Min(alreadyHave, contentLen));
                while (bodyMs.Length < contentLen)
                {
                    int toRead = (int)Math.Min(buf.Length, contentLen - bodyMs.Length);
                    int n = stream.Read(buf, 0, toRead);
                    if (n <= 0) break;
                    bodyMs.Write(buf, 0, n);
                }
                req.Body = Encoding.UTF8.GetString(bodyMs.ToArray());
            }

            return req;
        }

        private static int FindHeaderEnd(byte[] bytes)
        {
            for (int i = 0; i <= bytes.Length - 4; i++)
            {
                if (bytes[i] == 13 && bytes[i + 1] == 10 && bytes[i + 2] == 13 && bytes[i + 3] == 10)
                    return i;
            }
            return -1;
        }

        private void RouteRequest(HttpReq req, NetworkStream stream)
        {
            _currentCorsOrigin = null;
            string reqOrigin;
            if (req != null && req.Headers.TryGetValue("Origin", out reqOrigin) && IsAllowedAppOrigin(reqOrigin))
                _currentCorsOrigin = reqOrigin.Trim();
            try
            {
                if (req.Method == "OPTIONS")
                {
                    WriteResponse(stream, 204, "text/plain", new byte[0]);
                    return;
                }

                if (!req.Path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
                {
                    ServeStaticFile(req.Path, stream);
                    return;
                }

                string path = req.Path.ToLowerInvariant();

                // 1. Public unauthenticated endpoints (branding for login screen + login POST)
                if (req.Method == "GET" && path == "/api/public-branding")
                {
                    lock (_dbLock)
                    {
                        SendJson(stream, 200, new
                        {
                            CompanyName = _db.Settings.CompanyName,
                            LogoMonogram = _db.Settings.LogoMonogram,
                            LogoColor = _db.Settings.LogoColor,
                            LogoTagline = _db.Settings.LogoTagline,
                            CompanyLogoDataUrl = _db.Settings.CompanyLogoDataUrl,
                            DriveFolderId = _db.Settings.DriveFolderId,
                            DriveFolderUrl = _db.Settings.DriveFolderUrl,
                            DriveDbFileId = _db.Settings.DriveDbFileId,
                            CloudApiUrl = _db.Settings.CloudApiUrl,
                            RemoteServerUrl = _db.Settings.RemoteServerUrl
                        });
                    }
                    return;
                }

                if (req.Method == "POST" && path == "/api/auth/login")
                {
                    var login = _json.Deserialize<LoginReq>(req.Body);
                    lock (_dbLock)
                    {
                        var usr = (_db.Users ?? new List<UserAccount>()).FirstOrDefault(u =>
                            string.Equals(u.Username, (login.Username ?? "").Trim(), StringComparison.OrdinalIgnoreCase) &&
                            SecurityCrypto.VerifyPassword(u.Password, login.Password ?? ""));
                        if (usr == null) { SendError(stream, 401, "Invalid username or password."); return; }
                        if (!usr.IsActive) { SendError(stream, 403, "This user account is disabled."); return; }
                        if (!SecurityCrypto.IsHashed(usr.Password))
                        {
                            usr.Password = SecurityCrypto.HashPassword(login.Password ?? "");
                            _store.Save(_db);
                        }
                        string token = SecurityCrypto.CreateSessionToken(usr.UserId, usr.Username, usr.Role, _authSecret);
                        SendJson(stream, 200, new
                        {
                            UserId = usr.UserId,
                            Username = usr.Username,
                            FullName = usr.FullName,
                            Role = usr.Role,
                            AllowedModules = DomainConstants.GetAllowedModules(usr.Role),
                            Token = token
                        });
                    }
                    return;
                }

                // 2. All other /api/* endpoints require a valid signed Bearer session token
                UserAccount authUser = AuthenticateRequest(req);
                if (authUser == null)
                {
                    SendError(stream, 401, "Authentication required. Please sign in.");
                    return;
                }
                string authRole = authUser.Role ?? "Dispatch";

                if (req.Method == "POST" && path == "/api/auth/change-password")
                {
                    var cp = _json.Deserialize<ChangePasswordReq>(req.Body);
                    if (string.IsNullOrWhiteSpace(cp.NewPassword) || cp.NewPassword.Length < 6)
                    {
                        SendError(stream, 400, "New password must be at least 6 characters.");
                        return;
                    }
                    lock (_dbLock)
                    {
                        var usr = _db.Users.FirstOrDefault(u => u.UserId == authUser.UserId);
                        if (usr == null || !SecurityCrypto.VerifyPassword(usr.Password, cp.CurrentPassword ?? ""))
                        {
                            SendError(stream, 400, "Current password is incorrect.");
                            return;
                        }
                        usr.Password = SecurityCrypto.HashPassword(cp.NewPassword);
                        _store.Save(_db);
                        SendJson(stream, 200, new { Ok = true });
                    }
                    return;
                }

                if (req.Method == "POST" && path == "/api/users")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    var uReq = _json.Deserialize<UserUpsertReq>(req.Body);
                    if (string.IsNullOrWhiteSpace(uReq.Username) || string.IsNullOrWhiteSpace(uReq.FullName))
                    {
                        SendError(stream, 400, "Username and Full Name are required.");
                        return;
                    }
                    lock (_dbLock)
                    {
                        var existing = _db.Users.FirstOrDefault(x => x.UserId == uReq.UserId);
                        if (existing == null)
                        {
                            if (_db.Users.Any(x => string.Equals(x.Username, uReq.Username.Trim(), StringComparison.OrdinalIgnoreCase)))
                            {
                                SendError(stream, 400, "Username already exists.");
                                return;
                            }
                            if (string.IsNullOrWhiteSpace(uReq.Password) || uReq.Password.Length < 6)
                            {
                                SendError(stream, 400, "Password (min 6 characters) is required for a new user.");
                                return;
                            }
                            _db.Users.Add(new UserAccount
                            {
                                UserId = NextId(_db.Users.Select(x => x.UserId), "USR-", 3),
                                Username = uReq.Username.Trim(),
                                Password = SecurityCrypto.HashPassword(uReq.Password),
                                FullName = uReq.FullName.Trim(),
                                Role = string.IsNullOrWhiteSpace(uReq.Role) ? "Dispatch" : uReq.Role,
                                IsActive = uReq.IsActive,
                                CreatedAt = DateTime.Today.ToString("yyyy-MM-dd")
                            });
                        }
                        else
                        {
                            existing.Username = uReq.Username.Trim();
                            if (!string.IsNullOrWhiteSpace(uReq.Password))
                                existing.Password = SecurityCrypto.HashPassword(uReq.Password);
                            existing.FullName = uReq.FullName.Trim();
                            existing.Role = string.IsNullOrWhiteSpace(uReq.Role) ? existing.Role : uReq.Role;
                            existing.IsActive = uReq.IsActive;
                        }
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/users")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        var target = _db.Users.FirstOrDefault(x => x.UserId == id);
                        if (target != null && string.Equals(target.Username, "admin", StringComparison.OrdinalIgnoreCase))
                        {
                            SendError(stream, 400, "Default admin user cannot be deleted.");
                            return;
                        }
                        _db.Users.RemoveAll(x => x.UserId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "GET" && path == "/api/state")
                {
                    lock (_dbLock) { SendJson(stream, 200, BuildStatePayload(authRole)); }
                    return;
                }
                if (req.Method == "GET" && path == "/api/network-info")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required for network info."); return; }
                    var ips = GetLanAddresses();
                    SendJson(stream, 200, new
                    {
                        LanMode = _lanMode,
                        Port = _port,
                        LocalUrl = string.Format("http://127.0.0.1:{0}/", _port),
                        LanUrls = ips.Select(ip => string.Format("http://{0}:{1}/", ip, _port)).ToArray()
                    });
                    return;
                }
                if (req.Method == "POST" && path == "/api/reload")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    lock (_dbLock)
                    {
                        _db = _store.Load();
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/settings")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    var s = _json.Deserialize<AppSettings>(req.Body);
                    lock (_dbLock)
                    {
                        _db.Settings = s;
                        foreach (var inv in _db.Invoices) inv.RecalculateTotals(_db.Settings.CompanyState);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/settings/logo")
                {
                    if (!HasRole(authRole, "Admin", "Billing", "Procurement")) { SendError(stream, 403, "Unauthorized to update company branding."); return; }
                    var bReq = _json.Deserialize<AppSettings>(req.Body);
                    lock (_dbLock)
                    {
                        if (bReq.CompanyLogoDataUrl != null) _db.Settings.CompanyLogoDataUrl = bReq.CompanyLogoDataUrl;
                        if (!string.IsNullOrWhiteSpace(bReq.LogoMonogram)) _db.Settings.LogoMonogram = bReq.LogoMonogram.Trim();
                        if (!string.IsNullOrWhiteSpace(bReq.LogoColor)) _db.Settings.LogoColor = bReq.LogoColor.Trim();
                        if (!string.IsNullOrWhiteSpace(bReq.LogoTagline)) _db.Settings.LogoTagline = bReq.LogoTagline.Trim();
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/settings/server")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    var sReq = _json.Deserialize<AppSettings>(req.Body);
                    lock (_dbLock)
                    {
                        if (!string.IsNullOrWhiteSpace(sReq.DriveFolderId)) _db.Settings.DriveFolderId = sReq.DriveFolderId.Trim();
                        if (!string.IsNullOrWhiteSpace(sReq.DriveFolderUrl)) _db.Settings.DriveFolderUrl = sReq.DriveFolderUrl.Trim();
                        if (!string.IsNullOrWhiteSpace(sReq.DriveDbFileId)) _db.Settings.DriveDbFileId = sReq.DriveDbFileId.Trim();
                        if (sReq.CloudApiUrl != null) _db.Settings.CloudApiUrl = sReq.CloudApiUrl.Trim();
                        if (sReq.RemoteServerUrl != null) _db.Settings.RemoteServerUrl = sReq.RemoteServerUrl.Trim();
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "GET" && path == "/api/drive/info")
                {
                    lock (_dbLock)
                    {
                        SendJson(stream, 200, new
                        {
                            DriveFolderId = _db.Settings.DriveFolderId,
                            DriveFolderUrl = _db.Settings.DriveFolderUrl,
                            DriveDbFileId = _db.Settings.DriveDbFileId,
                            CloudApiUrl = _db.Settings.CloudApiUrl,
                            RemoteServerUrl = _db.Settings.RemoteServerUrl
                        });
                    }
                    return;
                }
                if (req.Method == "GET" && path == "/api/sync/export")
                {
                    if (!HasRole(authRole, "Admin")) { SendError(stream, 403, "Admin role required."); return; }
                    lock (_dbLock) { SendJson(stream, 200, _db); }
                    return;
                }
                if (req.Method == "POST" && path == "/api/clients")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    var c = _json.Deserialize<Client>(req.Body);
                    if (string.IsNullOrWhiteSpace(c.Name)) { SendError(stream, 400, "Client Name is required."); return; }
                    lock (_dbLock)
                    {
                        var existing = _db.Clients.FirstOrDefault(x => x.ClientId == c.ClientId);
                        if (existing == null)
                        {
                            c.ClientId = NextId(_db.Clients.Select(x => x.ClientId), "CL-", 3);
                            c.CreatedAt = DateTime.Today.ToString("yyyy-MM-dd");
                            _db.Clients.Add(c);
                        }
                        else
                        {
                            existing.Name = c.Name;
                            existing.ContactPerson = c.ContactPerson;
                            existing.Phone = c.Phone;
                            existing.Email = c.Email;
                            existing.GSTIN = c.GSTIN;
                            existing.State = c.State;
                            existing.BillToAddress = c.BillToAddress;
                            existing.ShipToAddress = c.ShipToAddress;
                            existing.CreditDays = c.CreditDays;
                            existing.Notes = c.Notes;
                            foreach (var po in _db.Procurement.Where(p => p.ClientId == existing.ClientId))
                                po.ClientName = existing.Name;
                        }
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/clients")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        if (_db.Procurement.Any(p => p.ClientId == id) || _db.Challans.Any(c => c.ClientId == id) || _db.Invoices.Any(i => i.ClientId == id))
                        {
                            SendError(stream, 400, "Cannot delete client because procurement orders, challans, or invoices reference this client.");
                            return;
                        }
                        _db.Clients.RemoveAll(x => x.ClientId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/vendors")
                {
                    if (!HasRole(authRole, "Admin", "Procurement")) { SendError(stream, 403, "Admin or Procurement role required."); return; }
                    var v = _json.Deserialize<Vendor>(req.Body);
                    if (string.IsNullOrWhiteSpace(v.Name)) { SendError(stream, 400, "Vendor Name is required."); return; }
                    lock (_dbLock)
                    {
                        var existing = _db.Vendors.FirstOrDefault(x => x.VendorId == v.VendorId);
                        if (existing == null)
                        {
                            v.VendorId = NextId(_db.Vendors.Select(x => x.VendorId), "VN-", 3);
                            v.CreatedAt = DateTime.Today.ToString("yyyy-MM-dd");
                            _db.Vendors.Add(v);
                        }
                        else
                        {
                            existing.Name = v.Name;
                            existing.Category = v.Category;
                            existing.ContactPerson = v.ContactPerson;
                            existing.Phone = v.Phone;
                            existing.Email = v.Email;
                            existing.GSTIN = v.GSTIN;
                            existing.State = v.State;
                            existing.Address = v.Address;
                            existing.PaymentTerms = v.PaymentTerms;
                            existing.Notes = v.Notes;
                            foreach (var po in _db.Procurement.Where(p => p.VendorId == existing.VendorId))
                                po.VendorName = existing.Name;
                        }
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/vendors")
                {
                    if (!HasRole(authRole, "Admin", "Procurement")) { SendError(stream, 403, "Admin or Procurement role required."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        if (_db.Procurement.Any(p => p.VendorId == id))
                        {
                            SendError(stream, 400, "Cannot delete vendor because procurement orders reference this vendor.");
                            return;
                        }
                        _db.Vendors.RemoveAll(x => x.VendorId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/procurement")
                {
                    if (!HasRole(authRole, "Admin", "Procurement")) { SendError(stream, 403, "Admin or Procurement role required."); return; }
                    var po = _json.Deserialize<ProcurementOrder>(req.Body);
                    if (string.IsNullOrWhiteSpace(po.MaterialName)) { SendError(stream, 400, "Material Name is required."); return; }
                    if (po.OrderedQty <= 0) { SendError(stream, 400, "Ordered Quantity must be greater than 0."); return; }
                    if (!DomainConstants.IsValidDeliveryStatus(po.DeliveryStatus ?? "Pending PO"))
                    {
                        SendError(stream, 400, "Invalid Delivery Status.");
                        return;
                    }
                    lock (_dbLock)
                    {
                        var client = _db.Clients.FirstOrDefault(c => c.ClientId == po.ClientId);
                        var vendor = _db.Vendors.FirstOrDefault(v => v.VendorId == po.VendorId);
                        if (client == null || vendor == null) { SendError(stream, 400, "Valid Client and Vendor must be selected."); return; }

                        po.ClientName = client.Name;
                        po.VendorName = vendor.Name;
                        if (string.IsNullOrWhiteSpace(po.State)) po.State = client.State;
                        if (string.IsNullOrWhiteSpace(po.OrderDate)) po.OrderDate = DateTime.Today.ToString("yyyy-MM-dd");

                        var existing = _db.Procurement.FirstOrDefault(x => x.OrderId == po.OrderId);
                        if (existing == null)
                        {
                            po.OrderId = NextId(_db.Procurement.Select(x => x.OrderId), "PO-", 4);
                            if (string.IsNullOrWhiteSpace(po.PONumber))
                                po.PONumber = "PO/26-27/" + po.OrderId.Replace("PO-", "");
                            po.RecalculateFinancials();
                            _db.Procurement.Add(po);
                        }
                        else
                        {
                            existing.OrderDate = po.OrderDate;
                            existing.PONumber = string.IsNullOrWhiteSpace(po.PONumber) ? existing.PONumber : po.PONumber;
                            existing.ClientId = po.ClientId;
                            existing.ClientName = po.ClientName;
                            existing.VendorId = po.VendorId;
                            existing.VendorName = po.VendorName;
                            existing.ItemCode = po.ItemCode;
                            existing.MaterialName = po.MaterialName;
                            existing.Category = po.Category;
                            existing.HSNCode = po.HSNCode;
                            existing.Unit = po.Unit;
                            existing.OrderedQty = po.OrderedQty;
                            existing.DeliveredQty = po.DeliveredQty;
                            existing.VendorRate = po.VendorRate;
                            existing.ClientRate = po.ClientRate;
                            existing.GSTRate = po.GSTRate;
                            existing.DeliveryStatus = po.DeliveryStatus;
                            existing.ExpectedDeliveryDate = po.ExpectedDeliveryDate;
                            existing.ActualDeliveryDate = po.ActualDeliveryDate;
                            existing.State = po.State;
                            existing.Notes = po.Notes;
                            existing.RecalculateFinancials();
                        }
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/procurement/status")
                {
                    if (!HasRole(authRole, "Admin", "Procurement", "Dispatch")) { SendError(stream, 403, "Unauthorized to update delivery status."); return; }
                    var st = _json.Deserialize<StatusUpdateReq>(req.Body);
                    if (!DomainConstants.IsValidDeliveryStatus(st.DeliveryStatus))
                    {
                        SendError(stream, 400, "Delivery Status must be one of the 7 allowed statuses.");
                        return;
                    }
                    lock (_dbLock)
                    {
                        var po = _db.Procurement.FirstOrDefault(p => p.OrderId == st.OrderId);
                        if (po == null) { SendError(stream, 404, "Procurement order not found."); return; }
                        po.DeliveryStatus = DomainConstants.NormalizeDeliveryStatus(st.DeliveryStatus);
                        if (st.DeliveredQty.HasValue) po.DeliveredQty = st.DeliveredQty.Value;
                        if (st.ActualDeliveryDate != null) po.ActualDeliveryDate = st.ActualDeliveryDate;
                        if (!string.IsNullOrWhiteSpace(st.Notes)) po.Notes = st.Notes;
                        po.RecalculateFinancials();
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/procurement")
                {
                    if (!HasRole(authRole, "Admin", "Procurement")) { SendError(stream, 403, "Admin or Procurement role required."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        if (_db.Invoices.Any(i => i.Items.Any(ii => ii.OrderId == id)))
                        {
                            SendError(stream, 400, "Cannot delete an order that has already been invoiced.");
                            return;
                        }
                        _db.Procurement.RemoveAll(x => x.OrderId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/challans")
                {
                    if (!HasRole(authRole, "Admin", "Procurement", "Billing", "Dispatch")) { SendError(stream, 403, "Unauthorized role."); return; }
                    var ch = _json.Deserialize<Challan>(req.Body);
                    if (string.IsNullOrWhiteSpace(ch.ClientId)) { SendError(stream, 400, "Client must be selected."); return; }
                    if (string.IsNullOrWhiteSpace(ch.State)) { SendError(stream, 400, "State is required for Delivery Challan."); return; }
                    if (string.IsNullOrWhiteSpace(ch.BillToName) || string.IsNullOrWhiteSpace(ch.BillToAddress))
                    {
                        SendError(stream, 400, "Bill-To Name and Address are required.");
                        return;
                    }
                    if (string.IsNullOrWhiteSpace(ch.ShipToName) || string.IsNullOrWhiteSpace(ch.ShipToAddress))
                    {
                        SendError(stream, 400, "Ship-To Name and Address are required.");
                        return;
                    }
                    if (ch.Items == null || ch.Items.Count == 0)
                    {
                        SendError(stream, 400, "At least one material item must be selected for the Delivery Challan.");
                        return;
                    }
                    lock (_dbLock)
                    {
                        var client = _db.Clients.FirstOrDefault(c => c.ClientId == ch.ClientId);
                        if (client == null) { SendError(stream, 400, "Client not found."); return; }

                        ch.ChallanId = NextId(_db.Challans.Select(x => x.ChallanId), "DC-", 4);
                        if (string.IsNullOrWhiteSpace(ch.ChallanNo))
                            ch.ChallanNo = "DC/26-27/" + ch.ChallanId.Replace("DC-", "");
                        if (string.IsNullOrWhiteSpace(ch.ChallanDate))
                            ch.ChallanDate = DateTime.Today.ToString("yyyy-MM-dd");
                        ch.ClientName = client.Name;
                        if (string.IsNullOrWhiteSpace(ch.ShipToState)) ch.ShipToState = ch.State;
                        if (string.IsNullOrWhiteSpace(ch.Status)) ch.Status = "Dispatched";

                        int lineSeq = _db.Challans.SelectMany(x => x.Items).Count() + 1;
                        foreach (var item in ch.Items)
                        {
                            var po = _db.Procurement.FirstOrDefault(p => p.OrderId == item.OrderId);
                            if (po != null)
                            {
                                if (string.Equals(po.DeliveryStatus, "Cancelled", StringComparison.OrdinalIgnoreCase))
                                {
                                    SendError(stream, 400, string.Format("Cannot dispatch cancelled order {0}.", po.OrderId));
                                    return;
                                }
                                item.PONumber = po.PONumber;
                                item.ItemCode = po.ItemCode;
                                item.MaterialName = po.MaterialName;
                                item.HSNCode = po.HSNCode;
                                item.Unit = po.Unit;
                            }
                            if (item.DispatchQty <= 0)
                            {
                                SendError(stream, 400, "Dispatch quantity must be greater than 0.");
                                return;
                            }
                            item.LineId = string.Format("DCL-{0:D3}", lineSeq++);
                            item.ChallanId = ch.ChallanId;
                        }

                        _db.Challans.Add(ch);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/challans/status")
                {
                    if (!HasRole(authRole, "Admin", "Procurement", "Billing", "Dispatch")) { SendError(stream, 403, "Unauthorized role."); return; }
                    var st = _json.Deserialize<ChallanStatusReq>(req.Body);
                    lock (_dbLock)
                    {
                        var ch = _db.Challans.FirstOrDefault(x => x.ChallanId == st.ChallanId);
                        if (ch == null) { SendError(stream, 404, "Challan not found."); return; }
                        ch.Status = st.Status;
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/challans")
                {
                    if (!HasRole(authRole, "Admin", "Dispatch", "Billing")) { SendError(stream, 403, "Unauthorized role."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        _db.Challans.RemoveAll(x => x.ChallanId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/invoices")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    var invReq = _json.Deserialize<CreateInvoiceReq>(req.Body);
                    if (string.IsNullOrWhiteSpace(invReq.ClientId)) { SendError(stream, 400, "Client must be selected."); return; }
                    if (invReq.Items == null || invReq.Items.Count == 0)
                    {
                        SendError(stream, 400, "At least one Delivered item must be selected for the Invoice.");
                        return;
                    }

                    lock (_dbLock)
                    {
                        var client = _db.Clients.FirstOrDefault(c => c.ClientId == invReq.ClientId);
                        if (client == null) { SendError(stream, 400, "Client not found."); return; }

                        var alreadyInvoicedOrderIds = new HashSet<string>(
                            _db.Invoices.SelectMany(i => i.Items).Select(ii => ii.OrderId),
                            StringComparer.OrdinalIgnoreCase);

                        var inv = new Invoice
                        {
                            InvoiceId = NextId(_db.Invoices.Select(x => x.InvoiceId), "INV-", 4),
                            InvoiceDate = string.IsNullOrWhiteSpace(invReq.InvoiceDate) ? DateTime.Today.ToString("yyyy-MM-dd") : invReq.InvoiceDate,
                            DueDate = string.IsNullOrWhiteSpace(invReq.DueDate) ? DateTime.Today.AddDays(Math.Max(1, client.CreditDays)).ToString("yyyy-MM-dd") : invReq.DueDate,
                            ClientId = client.ClientId,
                            ClientName = client.Name,
                            State = string.IsNullOrWhiteSpace(invReq.State) ? client.State : invReq.State,
                            BillToName = string.IsNullOrWhiteSpace(invReq.BillToName) ? client.Name : invReq.BillToName,
                            BillToAddress = string.IsNullOrWhiteSpace(invReq.BillToAddress) ? client.BillToAddress : invReq.BillToAddress,
                            BillToGSTIN = string.IsNullOrWhiteSpace(invReq.BillToGSTIN) ? client.GSTIN : invReq.BillToGSTIN,
                            ShipToName = string.IsNullOrWhiteSpace(invReq.ShipToName) ? client.Name : invReq.ShipToName,
                            ShipToAddress = string.IsNullOrWhiteSpace(invReq.ShipToAddress) ? client.ShipToAddress : invReq.ShipToAddress,
                            PaidAmount = invReq.PaidAmount,
                            Notes = invReq.Notes,
                            Remarks = invReq.Remarks,
                            IRN = invReq.IRN,
                            AckNo = invReq.AckNo,
                            AckDate = invReq.AckDate
                        };
                        inv.InvoiceNo = string.IsNullOrWhiteSpace(invReq.InvoiceNo)
                            ? "INV/26-27/" + inv.InvoiceId.Replace("INV-", "")
                            : invReq.InvoiceNo;

                        int lineSeq = _db.Invoices.SelectMany(x => x.Items).Count() + 1;
                        foreach (var line in invReq.Items)
                        {
                            var po = _db.Procurement.FirstOrDefault(p => p.OrderId == line.OrderId);
                            if (po == null)
                            {
                                SendError(stream, 400, string.Format("Procurement order {0} not found.", line.OrderId));
                                return;
                            }
                            // STRICT BUSINESS RULE: Invoices ONLY for Delivered items!
                            if (!string.Equals(po.DeliveryStatus, "Delivered", StringComparison.OrdinalIgnoreCase))
                            {
                                SendError(stream, 400, string.Format(
                                    "Order {0} ({1}) has status '{2}'. Invoices can ONLY be created for items with status 'Delivered'.",
                                    po.OrderId, po.MaterialName, po.DeliveryStatus));
                                return;
                            }
                            if (alreadyInvoicedOrderIds.Contains(po.OrderId))
                            {
                                SendError(stream, 400, string.Format("Order {0} ({1}) has already been invoiced.", po.OrderId, po.MaterialName));
                                return;
                            }
                            if (!string.Equals(po.ClientId, client.ClientId, StringComparison.OrdinalIgnoreCase))
                            {
                                SendError(stream, 400, string.Format("Order {0} belongs to {1}, not {2}.", po.OrderId, po.ClientName, client.Name));
                                return;
                            }

                            inv.Items.Add(new InvoiceItem
                            {
                                LineId = string.Format("INL-{0:D3}", lineSeq++),
                                InvoiceId = inv.InvoiceId,
                                OrderId = po.OrderId,
                                PONumber = po.PONumber,
                                MaterialName = po.MaterialName,
                                HSNCode = po.HSNCode,
                                Unit = po.Unit,
                                Qty = po.DeliveredQty > 0 ? po.DeliveredQty : po.OrderedQty,
                                SellingRate = line.SellingRate.HasValue ? line.SellingRate.Value : po.ClientRate,
                                TaxPct = line.TaxPct.HasValue ? line.TaxPct.Value : (po.GSTRate >= 0 ? po.GSTRate : _db.Settings.DefaultTaxPct)
                            });
                        }

                        inv.RecalculateTotals(_db.Settings.CompanyState);
                        inv.EnsureIrnMetadata(_db.Settings.CompanyGSTIN);
                        _db.Invoices.Add(inv);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "POST" && path == "/api/invoices/payment")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    var pay = _json.Deserialize<InvoicePaymentReq>(req.Body);
                    lock (_dbLock)
                    {
                        var inv = _db.Invoices.FirstOrDefault(i => i.InvoiceId == pay.InvoiceId);
                        if (inv == null) { SendError(stream, 404, "Invoice not found."); return; }
                        inv.PaidAmount = pay.PaidAmount;
                        if (!string.IsNullOrWhiteSpace(pay.Notes)) inv.Notes = pay.Notes;
                        inv.RecalculateTotals(_db.Settings.CompanyState);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "DELETE" && path == "/api/invoices")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    string id = GetQ(req, "id");
                    lock (_dbLock)
                    {
                        _db.Invoices.RemoveAll(x => x.InvoiceId == id);
                        _store.Save(_db);
                        SendJson(stream, 200, BuildStatePayload(authRole));
                    }
                    return;
                }
                if (req.Method == "GET" && path == "/api/excel/download")
                {
                    if (!HasRole(authRole, "Admin", "Procurement", "Billing")) { SendError(stream, 403, "Unauthorized to export full Excel database."); return; }
                    byte[] bytes;
                    lock (_dbLock)
                    {
                        _store.Save(_db);
                        bytes = File.ReadAllBytes(_store.FilePath);
                    }
                    WriteResponse(stream, 200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes,
                        "attachment; filename=\"Procurement_Billing_DB.xlsx\"");
                    return;
                }
                if (req.Method == "GET" && path == "/api/pdf/challan")
                {
                    string id = GetQ(req, "id");
                    byte[] pdfBytes;
                    lock (_dbLock)
                    {
                        var ch = _db.Challans.FirstOrDefault(x => x.ChallanId == id);
                        if (ch == null) { SendError(stream, 404, "Challan not found."); return; }
                        pdfBytes = PdfExporter.GenerateChallanPdf(ch, _db.Settings);
                    }
                    WriteResponse(stream, 200, "application/pdf", pdfBytes,
                        string.Format("attachment; filename=\"Challan_{0}.pdf\"", id));
                    return;
                }
                if (req.Method == "GET" && path == "/api/pdf/invoice")
                {
                    if (!HasRole(authRole, "Admin", "Billing")) { SendError(stream, 403, "Admin or Billing role required."); return; }
                    string id = GetQ(req, "id");
                    byte[] pdfBytes;
                    lock (_dbLock)
                    {
                        var inv = _db.Invoices.FirstOrDefault(x => x.InvoiceId == id);
                        if (inv == null) { SendError(stream, 404, "Invoice not found."); return; }
                        pdfBytes = PdfExporter.GenerateInvoicePdf(inv, _db.Settings);
                    }
                    WriteResponse(stream, 200, "application/pdf", pdfBytes,
                        string.Format("attachment; filename=\"Invoice_{0}.pdf\"", id));
                    return;
                }
                if ((req.Method == "GET" || req.Method == "POST") && path == "/api/pdf/report")
                {
                    if (!HasRole(authRole, "Admin", "Procurement", "Billing")) { SendError(stream, 403, "Unauthorized to generate financial profitability reports."); return; }
                    byte[] pdfBytes;
                    ReportPdfReq rReq = null;
                    if (req.Method == "POST" && !string.IsNullOrWhiteSpace(req.Body))
                        rReq = _json.Deserialize<ReportPdfReq>(req.Body);
                    if (rReq == null) rReq = new ReportPdfReq();

                    string clientId = !string.IsNullOrWhiteSpace(rReq.clientId) ? rReq.clientId : GetQ(req, "clientId");
                    string vendorId = !string.IsNullOrWhiteSpace(rReq.vendorId) ? rReq.vendorId : GetQ(req, "vendorId");
                    string status = !string.IsNullOrWhiteSpace(rReq.status) ? rReq.status : GetQ(req, "status");
                    string state = !string.IsNullOrWhiteSpace(rReq.state) ? rReq.state : GetQ(req, "state");
                    string fromDate = !string.IsNullOrWhiteSpace(rReq.from) ? rReq.from : GetQ(req, "from");
                    string toDate = !string.IsNullOrWhiteSpace(rReq.to) ? rReq.to : GetQ(req, "to");
                    string q = !string.IsNullOrWhiteSpace(rReq.q) ? rReq.q : GetQ(req, "q");

                    lock (_dbLock)
                    {
                        var filtered = _db.Procurement.Where(p =>
                        {
                            if (!string.IsNullOrWhiteSpace(clientId) && p.ClientId != clientId) return false;
                            if (!string.IsNullOrWhiteSpace(vendorId) && p.VendorId != vendorId) return false;
                            if (!string.IsNullOrWhiteSpace(status) && !string.Equals(p.DeliveryStatus, status, StringComparison.OrdinalIgnoreCase)) return false;
                            if (!string.IsNullOrWhiteSpace(state) && !string.Equals(p.State, state, StringComparison.OrdinalIgnoreCase)) return false;
                            if (!string.IsNullOrWhiteSpace(fromDate) && string.CompareOrdinal(p.OrderDate, fromDate) < 0) return false;
                            if (!string.IsNullOrWhiteSpace(toDate) && string.CompareOrdinal(p.OrderDate, toDate) > 0) return false;
                            if (!string.IsNullOrWhiteSpace(q))
                            {
                                string ql = q.ToLowerInvariant();
                                bool hit = (p.OrderId ?? "").ToLowerInvariant().Contains(ql) ||
                                           (p.PONumber ?? "").ToLowerInvariant().Contains(ql) ||
                                           (p.MaterialName ?? "").ToLowerInvariant().Contains(ql) ||
                                           (p.ClientName ?? "").ToLowerInvariant().Contains(ql) ||
                                           (p.VendorName ?? "").ToLowerInvariant().Contains(ql);
                                if (!hit) return false;
                            }
                            return true;
                        }).ToList();

                        var parts = new List<string>();
                        if (!string.IsNullOrWhiteSpace(clientId)) parts.Add("Client=" + clientId);
                        if (!string.IsNullOrWhiteSpace(vendorId)) parts.Add("Vendor=" + vendorId);
                        if (!string.IsNullOrWhiteSpace(status)) parts.Add("Status=" + status);
                        if (!string.IsNullOrWhiteSpace(state)) parts.Add("State=" + state);
                        if (!string.IsNullOrWhiteSpace(fromDate) || !string.IsNullOrWhiteSpace(toDate))
                            parts.Add(string.Format("Dates={0}..{1}", fromDate, toDate));
                        if (!string.IsNullOrWhiteSpace(q)) parts.Add("Search='" + q + "'");

                        pdfBytes = PdfExporter.GenerateProfitabilityReportPdf(
                            _db,
                            string.Join(" | ", parts),
                            filtered,
                            rReq.remarks,
                            rReq.signatureDataUrl,
                            rReq.signatoryName,
                            rReq.signatoryTitle);
                    }
                    WriteResponse(stream, 200, "application/pdf", pdfBytes, "attachment; filename=\"Profitability_Report.pdf\"");
                    return;
                }

                SendError(stream, 404, "Endpoint not found.");
            }
            catch (IOException ioEx)
            {
                SendError(stream, 409, ioEx.Message);
            }
            catch (Exception ex)
            {
                SendError(stream, 500, "Server error: " + ex.Message);
            }
            finally
            {
                _currentCorsOrigin = null;
            }
        }

        private static bool HasRole(string userRole, params string[] allowed)
        {
            if (string.IsNullOrWhiteSpace(userRole) || allowed == null) return false;
            return allowed.Any(a => string.Equals(a, userRole.Trim(), StringComparison.OrdinalIgnoreCase));
        }

        private UserAccount AuthenticateRequest(HttpReq req)
        {
            string token = null;
            string authHeader;
            if (req.Headers.TryGetValue("Authorization", out authHeader) &&
                !string.IsNullOrEmpty(authHeader) &&
                authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                token = authHeader.Substring(7).Trim();
            }
            if (string.IsNullOrEmpty(token))
            {
                token = GetQ(req, "token");
            }
            if (string.IsNullOrWhiteSpace(token)) return null;

            string userId, username, role;
            if (!SecurityCrypto.TryValidateToken(token, _authSecret, out userId, out username, out role))
                return null;

            lock (_dbLock)
            {
                var usr = (_db.Users ?? new List<UserAccount>()).FirstOrDefault(u => u.UserId == userId && u.IsActive);
                return usr;
            }
        }

        public object BuildStatePayload(string role = "Admin")
        {
            bool isAdmin = string.Equals(role, "Admin", StringComparison.OrdinalIgnoreCase);
            bool hideFinancials = string.Equals(role, "Dispatch", StringComparison.OrdinalIgnoreCase);

            var invoicedOrderIds = hideFinancials
                ? new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                : new HashSet<string>(_db.Invoices.SelectMany(i => i.Items).Select(ii => ii.OrderId), StringComparer.OrdinalIgnoreCase);

            var active = _db.Procurement.Where(p => !string.Equals(p.DeliveryStatus, "Cancelled", StringComparison.OrdinalIgnoreCase)).ToList();
            decimal totalPurchase = hideFinancials ? 0m : active.Sum(p => p.PurchaseTotal);
            decimal totalSales = hideFinancials ? 0m : active.Sum(p => p.SalesTotal);
            decimal netProfit = hideFinancials ? 0m : totalSales - totalPurchase;
            decimal marginPct = (!hideFinancials && totalSales > 0) ? Math.Round((netProfit / totalSales) * 100m, 2) : 0m;

            var deliveryCounts = new Dictionary<string, int>();
            var deliveryValues = new Dictionary<string, decimal>();
            foreach (var st in DomainConstants.DeliveryStatuses)
            {
                var matches = _db.Procurement.Where(p => string.Equals(p.DeliveryStatus, st, StringComparison.OrdinalIgnoreCase)).ToList();
                deliveryCounts[st] = matches.Count;
                deliveryValues[st] = hideFinancials ? 0m : matches.Sum(m => m.SalesTotal);
            }

            var invCounts = new Dictionary<string, int>();
            var invValues = new Dictionary<string, decimal>();
            foreach (var st in DomainConstants.InvoiceStatuses)
            {
                var matches = hideFinancials
                    ? new List<Invoice>()
                    : _db.Invoices.Where(i => string.Equals(i.InvoiceStatus, st, StringComparison.OrdinalIgnoreCase)).ToList();
                invCounts[st] = matches.Count;
                invValues[st] = matches.Sum(m => m.GrandTotal);
            }

            var readyToInvoice = hideFinancials
                ? new List<ProcurementOrder>()
                : _db.Procurement
                    .Where(p => string.Equals(p.DeliveryStatus, "Delivered", StringComparison.OrdinalIgnoreCase) && !invoicedOrderIds.Contains(p.OrderId))
                    .ToList();

            var procurementPayload = hideFinancials
                ? _db.Procurement.Select(p => new ProcurementOrder
                {
                    OrderId = p.OrderId,
                    OrderDate = p.OrderDate,
                    PONumber = p.PONumber,
                    ClientId = p.ClientId,
                    ClientName = p.ClientName,
                    VendorId = p.VendorId,
                    VendorName = p.VendorName,
                    ItemCode = p.ItemCode,
                    MaterialName = p.MaterialName,
                    Category = p.Category,
                    HSNCode = p.HSNCode,
                    Unit = p.Unit,
                    OrderedQty = p.OrderedQty,
                    DeliveredQty = p.DeliveredQty,
                    DeliveryStatus = p.DeliveryStatus,
                    ExpectedDeliveryDate = p.ExpectedDeliveryDate,
                    ActualDeliveryDate = p.ActualDeliveryDate,
                    State = p.State,
                    Notes = p.Notes
                }).ToList()
                : _db.Procurement;

            return new
            {
                ExcelPath = isAdmin ? _store.FilePath : "",
                DeliveryStatuses = DomainConstants.DeliveryStatuses,
                InvoiceStatuses = DomainConstants.InvoiceStatuses,
                UserRoles = DomainConstants.UserRoles,
                IndianStates = DomainConstants.IndianStates,
                InvoicedOrderIds = invoicedOrderIds.ToArray(),
                Settings = _db.Settings,
                Users = isAdmin
                    ? (_db.Users ?? new List<UserAccount>()).Select(u => new
                    {
                        UserId = u.UserId,
                        Username = u.Username,
                        FullName = u.FullName,
                        Role = u.Role,
                        IsActive = u.IsActive,
                        CreatedAt = u.CreatedAt,
                        AllowedModules = DomainConstants.GetAllowedModules(u.Role)
                    }).ToList()
                    : new object[0].Select(x => new
                    {
                        UserId = "",
                        Username = "",
                        FullName = "",
                        Role = "",
                        IsActive = false,
                        CreatedAt = "",
                        AllowedModules = new string[0]
                    }).ToList(),
                Clients = _db.Clients,
                Vendors = hideFinancials ? new List<Vendor>() : _db.Vendors,
                Procurement = procurementPayload,
                Challans = _db.Challans,
                Invoices = hideFinancials ? new List<Invoice>() : _db.Invoices,
                KPIs = new
                {
                    TotalPurchase = totalPurchase,
                    TotalSales = totalSales,
                    NetProfit = netProfit,
                    MarginPct = marginPct,
                    ActiveOrders = active.Count,
                    CancelledOrders = _db.Procurement.Count - active.Count,
                    LossOrdersCount = hideFinancials ? 0 : active.Count(p => p.ProfitLoss < 0),
                    DeliveryCounts = deliveryCounts,
                    DeliveryValues = deliveryValues,
                    TotalInvoiced = hideFinancials ? 0m : _db.Invoices.Sum(i => i.GrandTotal),
                    TotalPaid = hideFinancials ? 0m : _db.Invoices.Sum(i => i.PaidAmount),
                    TotalBalanceDue = hideFinancials ? 0m : _db.Invoices.Sum(i => i.BalanceDue),
                    ReadyToInvoiceCount = readyToInvoice.Count,
                    ReadyToInvoiceValue = hideFinancials ? 0m : readyToInvoice.Sum(r => r.SalesTotal),
                    InvoiceCounts = invCounts,
                    InvoiceValues = invValues,
                    TotalChallans = _db.Challans.Count
                }
            };
        }

        private static List<string> GetLanAddresses()
        {
            var list = new List<string>();
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                        {
                            string ip = ua.Address.ToString();
                            if (!ip.StartsWith("169.254.") && !ip.StartsWith("127."))
                                list.Add(ip);
                        }
                    }
                }
            }
            catch { }
            return list.Distinct().ToList();
        }

        private static string NextId(IEnumerable<string> existingIds, string prefix, int digits)
        {
            int max = 0;
            foreach (var id in existingIds)
            {
                if (id != null && id.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    int n;
                    if (int.TryParse(id.Substring(prefix.Length), out n) && n > max)
                        max = n;
                }
            }
            return prefix + (max + 1).ToString("D" + digits);
        }

        private static string GetQ(HttpReq req, string key)
        {
            string val;
            return req.Query.TryGetValue(key, out val) ? val : "";
        }

        private void ServeStaticFile(string reqPath, NetworkStream stream)
        {
            string rel = (reqPath == "/" || string.IsNullOrEmpty(reqPath)) ? "index.html" : reqPath.TrimStart('/');
            rel = rel.Replace('/', Path.DirectorySeparatorChar);
            string full = Path.GetFullPath(Path.Combine(_webRoot, rel));
            string rootFull = Path.GetFullPath(_webRoot);
            if (!full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
            {
                SendError(stream, 404, "File not found.");
                return;
            }
            string ext = Path.GetExtension(full).ToLowerInvariant();
            string mime = "application/octet-stream";
            if (ext == ".html") mime = "text/html; charset=utf-8";
            else if (ext == ".css") mime = "text/css; charset=utf-8";
            else if (ext == ".js") mime = "application/javascript; charset=utf-8";
            else if (ext == ".svg") mime = "image/svg+xml";
            else if (ext == ".png") mime = "image/png";
            else if (ext == ".json" || ext == ".webmanifest") mime = "application/manifest+json; charset=utf-8";

            WriteResponse(stream, 200, mime, File.ReadAllBytes(full));
        }

        private void SendJson(NetworkStream stream, int code, object obj)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(_json.Serialize(obj));
            WriteResponse(stream, code, "application/json; charset=utf-8", bytes);
        }

        private void SendError(NetworkStream stream, int code, string message)
        {
            SendJson(stream, code, new { Error = message });
        }

        private static bool IsAllowedAppOrigin(string origin)
        {
            if (string.IsNullOrWhiteSpace(origin)) return false;
            string o = origin.Trim().ToLowerInvariant();
            return o.StartsWith("http://localhost") || o.StartsWith("https://localhost") ||
                   o.StartsWith("capacitor://localhost") || o.StartsWith("http://127.0.0.1");
        }

        private static void WriteResponse(NetworkStream stream, int statusCode, string contentType, byte[] body, string contentDisposition = null)
        {
            string statusText = statusCode == 200 ? "OK" :
                                statusCode == 204 ? "No Content" :
                                statusCode == 400 ? "Bad Request" :
                                statusCode == 401 ? "Unauthorized" :
                                statusCode == 403 ? "Forbidden" :
                                statusCode == 404 ? "Not Found" :
                                statusCode == 409 ? "Conflict" : "Internal Server Error";

            var sb = new StringBuilder();
            sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", statusCode, statusText);
            sb.AppendFormat("Content-Type: {0}\r\n", contentType);
            sb.AppendFormat("Content-Length: {0}\r\n", body.Length);
            sb.Append("Cache-Control: no-store\r\n");
            if (!string.IsNullOrEmpty(_currentCorsOrigin))
            {
                sb.AppendFormat("Access-Control-Allow-Origin: {0}\r\n", _currentCorsOrigin);
                sb.Append("Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n");
                sb.Append("Access-Control-Allow-Headers: Content-Type, Authorization\r\n");
            }
            sb.Append("X-Content-Type-Options: nosniff\r\n");
            sb.Append("X-Frame-Options: DENY\r\n");
            sb.Append("Referrer-Policy: no-referrer\r\n");
            if (!string.IsNullOrEmpty(contentDisposition))
                sb.AppendFormat("Content-Disposition: {0}\r\n", contentDisposition);
            sb.Append("Connection: close\r\n\r\n");

            byte[] hdr = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(hdr, 0, hdr.Length);
            if (body.Length > 0)
                stream.Write(body, 0, body.Length);
        }
    }
}
