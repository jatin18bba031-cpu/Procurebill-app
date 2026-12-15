using System;
using System.IO;

namespace ProcurementBilling
{
    public static class Program
    {
        public static void Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            // If running from bin/, step up to project root
            string projectRoot = baseDir;
            if (Directory.Exists(Path.Combine(baseDir, "..", "web")))
                projectRoot = Path.GetFullPath(Path.Combine(baseDir, ".."));

            int port = 8765;
            bool initOnly = false;
            bool lanMode = false;
            foreach (var arg in args)
            {
                if (arg == "--init-only") initOnly = true;
                else if (arg == "--lan") lanMode = true;
                else if (arg.StartsWith("--port=")) int.TryParse(arg.Substring(7), out port);
                else if (arg.StartsWith("--root=")) projectRoot = arg.Substring(7);
            }

            string dataDir = Path.Combine(projectRoot, "data");
            string webDir = Path.Combine(projectRoot, "web");
            string excelPath = Path.Combine(dataDir, "Procurement_Billing_DB.xlsx");

            var store = new ExcelWorkbookStore(excelPath);
            if (initOnly)
            {
                var db = store.LoadOrInitialize(SeedData.CreateInitialDatabase);
                Console.WriteLine("Initialized Excel DB: {0} (Clients={1}, Vendors={2}, Orders={3}, Challans={4}, Invoices={5})",
                    excelPath, db.Clients.Count, db.Vendors.Count, db.Procurement.Count, db.Challans.Count, db.Invoices.Count);
                return;
            }

            var server = new SimpleHttpServer(port, webDir, store, lanMode);
            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                server.Stop();
            };
            server.Start();
        }
    }
}
