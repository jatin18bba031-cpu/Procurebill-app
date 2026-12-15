using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace ProcurementBilling
{
    public static class PdfExporter
    {
        private class PdfPageCanvas
        {
            public StringBuilder Stream = new StringBuilder();
        }

        private class PdfImageObj
        {
            public string Name;
            public int Width;
            public int Height;
            public byte[] RgbBytes;
            public float Aspect { get { return Height > 0 ? (float)Width / Height : 1f; } }
        }

        private class PdfBuilder
        {
            public readonly List<PdfPageCanvas> Pages = new List<PdfPageCanvas>();
            public readonly List<PdfImageObj> Images = new List<PdfImageObj>();
            public PdfPageCanvas Current;
            public float Y;
            public const float PageW = 595f;
            public const float PageH = 842f;
            public const float MarginL = 34f;
            public const float MarginR = 34f;
            public const float ContentW = PageW - MarginL - MarginR;

            public PdfBuilder()
            {
                NewPage();
            }

            public void NewPage()
            {
                Current = new PdfPageCanvas();
                Pages.Add(Current);
                Y = PageH - 36f;
            }

            public void EnsureSpace(float needed, Action onNewPage = null)
            {
                if (Y - needed < 46f)
                {
                    NewPage();
                    if (onNewPage != null) onNewPage();
                }
            }

            public void SetFillColor(float r, float g, float b)
            {
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "{0:0.###} {1:0.###} {2:0.###} rg\n", r, g, b);
            }

            public void SetStrokeColor(float r, float g, float b)
            {
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "{0:0.###} {1:0.###} {2:0.###} RG\n", r, g, b);
            }

            public void DrawRect(float x, float yBottom, float w, float h, bool fill, bool stroke, float lineWidth = 0.6f)
            {
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "{0:0.##} w\n{1:0.##} {2:0.##} {3:0.##} {4:0.##} re ",
                    lineWidth, x, yBottom, w, h);
                if (fill && stroke) Current.Stream.Append("B\n");
                else if (fill) Current.Stream.Append("f\n");
                else if (stroke) Current.Stream.Append("S\n");
                else Current.Stream.Append("n\n");
            }

            public void DrawLine(float x1, float y1, float x2, float y2, float lineWidth = 0.6f)
            {
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "{0:0.##} w {1:0.##} {2:0.##} m {3:0.##} {4:0.##} l S\n",
                    lineWidth, x1, y1, x2, y2);
            }

            public void DrawText(string text, float x, float y, float size, bool bold = false, string align = "left", float maxWidth = 0f)
            {
                string safe = SanitizeAscii(text);
                if (maxWidth > 0f)
                    safe = TruncateToWidth(safe, size, maxWidth);
                float tx = x;
                if (align == "right")
                    tx = x - EstimateWidth(safe, size);
                else if (align == "center")
                    tx = x - EstimateWidth(safe, size) / 2f;

                Current.Stream.Append("BT\n");
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "/{0} {1:0.##} Tf\n", bold ? "F2" : "F1", size);
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture, "1 0 0 1 {0:0.##} {1:0.##} Tm\n", tx, y);
                Current.Stream.Append("(").Append(EscapePdfStr(safe)).Append(") Tj\n");
                Current.Stream.Append("ET\n");
            }

            public List<string> WrapText(string text, float size, float maxWidth)
            {
                var lines = new List<string>();
                string safe = SanitizeAscii(text);
                if (string.IsNullOrWhiteSpace(safe))
                {
                    lines.Add("");
                    return lines;
                }
                foreach (var para in safe.Split('\n'))
                {
                    var words = para.Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
                    if (words.Length == 0) { lines.Add(""); continue; }
                    var cur = new StringBuilder();
                    foreach (var w in words)
                    {
                        string candidate = cur.Length == 0 ? w : cur.ToString() + " " + w;
                        if (EstimateWidth(candidate, size) <= maxWidth)
                        {
                            cur.Clear();
                            cur.Append(candidate);
                        }
                        else
                        {
                            if (cur.Length > 0) lines.Add(cur.ToString());
                            cur.Clear();
                            cur.Append(w);
                        }
                    }
                    if (cur.Length > 0) lines.Add(cur.ToString());
                }
                return lines;
            }

            public static float EstimateWidth(string s, float size)
            {
                if (string.IsNullOrEmpty(s)) return 0f;
                return s.Length * size * 0.52f;
            }

            public static string TruncateToWidth(string s, float size, float maxWidth)
            {
                if (EstimateWidth(s, size) <= maxWidth) return s;
                int maxChars = Math.Max(3, (int)(maxWidth / (size * 0.52f)) - 2);
                if (s.Length <= maxChars) return s;
                return s.Substring(0, maxChars) + "..";
            }

            private static string SanitizeAscii(string s)
            {
                if (string.IsNullOrEmpty(s)) return "";
                s = s.Replace("\r\n", "\n").Replace("\r", "\n").Replace("₹", "INR ").Replace("–", "-").Replace("—", "-");
                var sb = new StringBuilder(s.Length);
                foreach (char c in s)
                {
                    if (c == '\n' || (c >= 32 && c <= 126))
                        sb.Append(c);
                    else
                        sb.Append(' ');
                }
                return sb.ToString();
            }

            private static string EscapePdfStr(string s)
            {
                return s.Replace("\\", "\\\\").Replace("(", "\\(").Replace(")", "\\)");
            }

            public PdfImageObj AddImageFromDataUrl(string dataUrl, int maxPxW = 240, int maxPxH = 120)
            {
                if (string.IsNullOrWhiteSpace(dataUrl)) return null;
                int comma = dataUrl.IndexOf(',');
                string b64 = (comma >= 0 ? dataUrl.Substring(comma + 1) : dataUrl).Trim().Replace("\r", "").Replace("\n", "").Replace(" ", "+");
                byte[] raw;
                try { raw = Convert.FromBase64String(b64); } catch { return null; }
                try
                {
                    using (var ms = new MemoryStream(raw))
                    using (var src = Image.FromStream(ms))
                    {
                        float scale = Math.Min((float)maxPxW / src.Width, (float)maxPxH / src.Height);
                        if (scale > 1f) scale = 1f;
                        int tw = Math.Max(1, (int)Math.Round(src.Width * scale));
                        int th = Math.Max(1, (int)Math.Round(src.Height * scale));
                        using (var bmp = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
                        using (var g = Graphics.FromImage(bmp))
                        {
                            g.Clear(Color.White);
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.DrawImage(src, 0, 0, tw, th);

                            byte[] rgb = new byte[tw * th * 3];
                            int idx = 0;
                            for (int y = 0; y < th; y++)
                            {
                                for (int x = 0; x < tw; x++)
                                {
                                    var c = bmp.GetPixel(x, y);
                                    rgb[idx++] = c.R;
                                    rgb[idx++] = c.G;
                                    rgb[idx++] = c.B;
                                }
                            }
                            var obj = new PdfImageObj
                            {
                                Name = "Im" + (Images.Count + 1),
                                Width = tw,
                                Height = th,
                                RgbBytes = rgb
                            };
                            Images.Add(obj);
                            return obj;
                        }
                    }
                }
                catch { return null; }
            }

            public void DrawImageFit(PdfImageObj img, float x, float yBottom, float boxW, float boxH)
            {
                if (img == null) return;
                float scale = Math.Min(boxW / img.Width, boxH / img.Height);
                float dw = img.Width * scale;
                float dh = img.Height * scale;
                float dx = x + (boxW - dw) / 2f;
                float dy = yBottom + (boxH - dh) / 2f;
                Current.Stream.AppendFormat(CultureInfo.InvariantCulture,
                    "q {0:0.##} 0 0 {1:0.##} {2:0.##} {3:0.##} cm /{4} Do Q\n",
                    dw, dh, dx, dy, img.Name);
            }

            public byte[] BuildBytes()
            {
                // Add page footers before serializing
                for (int i = 0; i < Pages.Count; i++)
                {
                    var p = Pages[i];
                    p.Stream.Append("0.45 0.5 0.58 rg\n");
                    p.Stream.AppendFormat(CultureInfo.InvariantCulture,
                        "BT /F1 7.5 Tf 1 0 0 1 {0:0.##} 22 Tm (Generated on {1} | Vendor Procurement & Client Billing System) Tj ET\n",
                        MarginL, DateTime.Now.ToString("yyyy-MM-dd HH:mm"));
                    string pageLbl = string.Format("Page {0} of {1}", i + 1, Pages.Count);
                    float px = PageW - MarginR - EstimateWidth(pageLbl, 7.5f);
                    p.Stream.AppendFormat(CultureInfo.InvariantCulture,
                        "BT /F1 7.5 Tf 1 0 0 1 {0:0.##} 22 Tm ({1}) Tj ET\n", px, pageLbl);
                }

                // PDF objects:
                // 1: Catalog
                // 2: Pages
                // 3: Font F1 (Helvetica)
                // 4: Font F2 (Helvetica-Bold)
                // 5..5+Images.Count-1: Image XObjects
                // Page + Content pairs start at firstPageObjId
                int firstImgObjId = 5;
                int firstPageObjId = firstImgObjId + Images.Count;
                var ms = new MemoryStream();
                var offsets = new List<long>();
                Action<string> writeStr = s =>
                {
                    var b = Encoding.ASCII.GetBytes(s);
                    ms.Write(b, 0, b.Length);
                };

                writeStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

                Func<int, long> beginObj = id =>
                {
                    long off = ms.Position;
                    offsets.Add(off);
                    writeStr(string.Format("{0} 0 obj\n", id));
                    return off;
                };

                // 1: Catalog
                beginObj(1);
                writeStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

                // 2: Pages
                var kids = new StringBuilder();
                for (int i = 0; i < Pages.Count; i++)
                    kids.AppendFormat("{0} 0 R ", firstPageObjId + i * 2);
                beginObj(2);
                writeStr(string.Format("<< /Type /Pages /Kids [{0}] /Count {1} >>\nendobj\n", kids, Pages.Count));

                // 3: F1
                beginObj(3);
                writeStr("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n");

                // 4: F2
                beginObj(4);
                writeStr("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n");

                var xobjDict = new StringBuilder();
                for (int i = 0; i < Images.Count; i++)
                {
                    int imgId = firstImgObjId + i;
                    var im = Images[i];
                    xobjDict.AppendFormat("/{0} {1} 0 R ", im.Name, imgId);
                    beginObj(imgId);
                    writeStr(string.Format(
                        "<< /Type /XObject /Subtype /Image /Width {0} /Height {1} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length {2} >>\nstream\n",
                        im.Width, im.Height, im.RgbBytes.Length));
                    ms.Write(im.RgbBytes, 0, im.RgbBytes.Length);
                    writeStr("\nendstream\nendobj\n");
                }

                string xobjStr = Images.Count > 0 ? string.Format(" /XObject << {0}>>", xobjDict) : "";
                for (int i = 0; i < Pages.Count; i++)
                {
                    int pageObjId = firstPageObjId + i * 2;
                    int contentObjId = pageObjId + 1;
                    byte[] contentBytes = Encoding.ASCII.GetBytes(Pages[i].Stream.ToString());

                    beginObj(pageObjId);
                    writeStr(string.Format(CultureInfo.InvariantCulture,
                        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {0:0.##} {1:0.##}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>{3} >> /Contents {2} 0 R >>\nendobj\n",
                        PageW, PageH, contentObjId, xobjStr));

                    beginObj(contentObjId);
                    writeStr(string.Format("<< /Length {0} >>\nstream\n", contentBytes.Length));
                    ms.Write(contentBytes, 0, contentBytes.Length);
                    writeStr("\nendstream\nendobj\n");
                }

                long xrefPos = ms.Position;
                writeStr(string.Format("xref\n0 {0}\n", offsets.Count + 1));
                writeStr("0000000000 65535 f \n");
                foreach (long off in offsets)
                    writeStr(string.Format("{0:D10} 00000 n \n", off));
                writeStr(string.Format("trailer\n<< /Size {0} /Root 1 0 R >>\nstartxref\n{1}\n%%EOF", offsets.Count + 1, xrefPos));
                return ms.ToArray();
            }
        }

        private static string FmtMoney(decimal d)
        {
            return "INR " + d.ToString("#,##0.00", CultureInfo.InvariantCulture);
        }

        private static string FmtNum(decimal d)
        {
            return d.ToString("#,##0.00", CultureInfo.InvariantCulture);
        }

        private static void DrawHeaderBanner(PdfBuilder pdf, AppSettings settings, string docTitle, string docBadge)
        {
            float top = pdf.Y;
            pdf.SetFillColor(0.09f, 0.14f, 0.24f);
            pdf.DrawRect(PdfBuilder.MarginL, top - 56f, PdfBuilder.ContentW, 56f, true, false);

            var logoImg = pdf.AddImageFromDataUrl(settings.CompanyLogoDataUrl, 120, 120);
            float textX = PdfBuilder.MarginL + 58f;
            float maxTextW = 280f;
            if (logoImg != null)
            {
                pdf.SetFillColor(1f, 1f, 1f);
                pdf.DrawRect(PdfBuilder.MarginL + 10f, top - 48f, 40f, 40f, true, false);
                pdf.DrawImageFit(logoImg, PdfBuilder.MarginL + 12f, top - 46f, 36f, 36f);
            }
            else
            {
                pdf.SetFillColor(0.145f, 0.388f, 0.922f);
                pdf.DrawRect(PdfBuilder.MarginL + 10f, top - 48f, 40f, 40f, true, false);
                pdf.SetFillColor(1f, 1f, 1f);
                string mono = string.IsNullOrWhiteSpace(settings.LogoMonogram) ? "PB" : settings.LogoMonogram.Trim().ToUpperInvariant();
                if (mono.Length > 3) mono = mono.Substring(0, 3);
                pdf.DrawText(mono, PdfBuilder.MarginL + 30f, top - 32f, 12.5f, true, "center");
            }

            pdf.SetFillColor(1f, 1f, 1f);
            pdf.DrawText(settings.CompanyName, textX, top - 20f, 12.5f, true, "left", maxTextW);
            pdf.SetFillColor(0.8f, 0.86f, 0.94f);
            pdf.DrawText(settings.CompanyAddress, textX, top - 34f, 8f, false, "left", maxTextW);
            pdf.DrawText(string.Format("GSTIN: {0} | State: {1} | Ph: {2}", settings.CompanyGSTIN, settings.CompanyState, settings.CompanyPhone),
                textX, top - 46f, 7.8f, false, "left", maxTextW);

            pdf.SetFillColor(0.22f, 0.51f, 0.96f);
            pdf.DrawRect(PdfBuilder.PageW - PdfBuilder.MarginR - 178f, top - 48f, 166f, 40f, true, false);
            pdf.SetFillColor(1f, 1f, 1f);
            pdf.DrawText(docTitle, PdfBuilder.PageW - PdfBuilder.MarginR - 95f, top - 26f, 11.5f, true, "center");
            pdf.DrawText(docBadge, PdfBuilder.PageW - PdfBuilder.MarginR - 95f, top - 39f, 7.8f, false, "center");

            pdf.Y = top - 68f;
        }

        private static string StateCodeLabel(string gstin, string stateName)
        {
            string code = "";
            if (!string.IsNullOrWhiteSpace(gstin) && gstin.Trim().Length >= 2 && char.IsDigit(gstin.Trim()[0]) && char.IsDigit(gstin.Trim()[1]))
                code = gstin.Trim().Substring(0, 2);
            else
            {
                switch ((stateName ?? "").Trim().ToLowerInvariant())
                {
                    case "delhi": code = "07"; break;
                    case "haryana": code = "06"; break;
                    case "uttar pradesh": code = "09"; break;
                    case "rajasthan": code = "08"; break;
                    case "gujarat": code = "24"; break;
                    case "maharashtra": code = "27"; break;
                    case "karnataka": code = "29"; break;
                    case "tamil nadu": code = "33"; break;
                    case "telangana": code = "36"; break;
                    case "andhra pradesh": code = "37"; break;
                    case "west bengal": code = "19"; break;
                    case "kerala": code = "32"; break;
                    case "madhya pradesh": code = "23"; break;
                    case "punjab": code = "03"; break;
                    case "odisha": code = "21"; break;
                }
            }
            if (string.IsNullOrWhiteSpace(stateName)) return string.IsNullOrEmpty(code) ? "N/A" : "Code " + code;
            return string.IsNullOrEmpty(code) ? stateName : string.Format("{0} (Code: {1})", stateName, code);
        }

        private static string NumToWordsInt(long n)
        {
            if (n == 0) return "Zero";
            string[] ones = { "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
                "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen" };
            string[] tens = { "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety" };

            Func<long, string> twoDigits = v =>
            {
                if (v < 20) return ones[v];
                return tens[v / 10] + (v % 10 > 0 ? " " + ones[v % 10] : "");
            };

            var parts = new List<string>();
            if (n >= 10000000) { parts.Add(NumToWordsInt(n / 10000000) + " Crore"); n %= 10000000; }
            if (n >= 100000) { parts.Add(twoDigits(n / 100000) + " Lakh"); n %= 100000; }
            if (n >= 1000) { parts.Add(twoDigits(n / 1000) + " Thousand"); n %= 1000; }
            if (n >= 100) { parts.Add(ones[n / 100] + " Hundred"); n %= 100; }
            if (n > 0) parts.Add(twoDigits(n));
            return string.Join(" ", parts);
        }

        private static string AmountInWordsINR(decimal amount)
        {
            if (amount < 0) amount = Math.Abs(amount);
            long rupees = (long)Math.Floor(amount);
            int paise = (int)Math.Round((amount - rupees) * 100m);
            if (paise == 100) { rupees += 1; paise = 0; }
            string res = "INR " + NumToWordsInt(rupees);
            if (paise > 0) res += " and " + NumToWordsInt(paise) + " Paise";
            return res + " Only";
        }

        private static void DrawVerticalCols(PdfBuilder pdf, float yTop, float yBottom, float[] cols)
        {
            pdf.SetStrokeColor(0.65f, 0.7f, 0.78f);
            float cx = PdfBuilder.MarginL;
            pdf.DrawLine(cx, yTop, cx, yBottom, 0.55f);
            for (int i = 0; i < cols.Length; i++)
            {
                cx += cols[i];
                pdf.DrawLine(cx, yTop, cx, yBottom, 0.55f);
            }
        }

        private static void DrawCorporateDocHeader(
            PdfBuilder pdf,
            AppSettings settings,
            string docTitle,
            string copyLabel,
            string[] metaPairs)
        {
            // Top bar with Document Title & Copy Label
            float titleH = 22f;
            float titleB = pdf.Y - titleH;
            pdf.SetFillColor(0.09f, 0.14f, 0.24f);
            pdf.DrawRect(PdfBuilder.MarginL, titleB, PdfBuilder.ContentW, titleH, true, false);
            pdf.SetFillColor(1f, 1f, 1f);
            pdf.DrawText(docTitle, PdfBuilder.MarginL + 10f, titleB + 7f, 11f, true);
            pdf.SetFillColor(0.8f, 0.88f, 0.98f);
            pdf.DrawText(copyLabel, PdfBuilder.PageW - PdfBuilder.MarginR - 10f, titleB + 7.5f, 8f, true, "right");
            pdf.Y = titleB;

            // Main Split Box: Left = Supplier Company Details (+ Logo), Right = Document Metadata Grid
            float boxH = 82f;
            float boxB = pdf.Y - boxH;
            float leftW = 295f;
            float rightW = PdfBuilder.ContentW - leftW;

            pdf.SetFillColor(1f, 1f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, boxB, PdfBuilder.ContentW, boxH, true, true, 0.7f);
            pdf.DrawLine(PdfBuilder.MarginL + leftW, pdf.Y, PdfBuilder.MarginL + leftW, boxB, 0.7f);

            var logoImg = pdf.AddImageFromDataUrl(settings.CompanyLogoDataUrl, 160, 160);
            float compX = PdfBuilder.MarginL + 62f;
            float compMaxW = leftW - 70f;
            if (logoImg != null)
            {
                pdf.SetFillColor(1f, 1f, 1f);
                pdf.SetStrokeColor(0.8f, 0.84f, 0.9f);
                pdf.DrawRect(PdfBuilder.MarginL + 8f, pdf.Y - 54f, 46f, 46f, true, true, 0.6f);
                pdf.DrawImageFit(logoImg, PdfBuilder.MarginL + 10f, pdf.Y - 52f, 42f, 42f);
            }
            else
            {
                float r = 0.14f, g = 0.39f, b = 0.92f;
                try
                {
                    var hex = (settings.LogoColor ?? "").Trim().TrimStart('#');
                    if (hex.Length == 6)
                    {
                        r = Convert.ToInt32(hex.Substring(0, 2), 16) / 255f;
                        g = Convert.ToInt32(hex.Substring(2, 2), 16) / 255f;
                        b = Convert.ToInt32(hex.Substring(4, 2), 16) / 255f;
                    }
                }
                catch { }
                pdf.SetFillColor(r, g, b);
                pdf.DrawRect(PdfBuilder.MarginL + 8f, pdf.Y - 54f, 46f, 46f, true, false);
                pdf.SetFillColor(1f, 1f, 1f);
                string mono = string.IsNullOrWhiteSpace(settings.LogoMonogram) ? "PB" : settings.LogoMonogram.Trim().ToUpperInvariant();
                if (mono.Length > 3) mono = mono.Substring(0, 3);
                pdf.DrawText(mono, PdfBuilder.MarginL + 31f, pdf.Y - 36f, 14f, true, "center");
            }

            pdf.SetFillColor(0.06f, 0.1f, 0.18f);
            pdf.DrawText(settings.CompanyName, compX, pdf.Y - 15f, 10.5f, true, "left", compMaxW);
            pdf.SetFillColor(0.25f, 0.3f, 0.38f);
            var addrLines = pdf.WrapText(settings.CompanyAddress, 7.6f, compMaxW);
            float ay = pdf.Y - 27f;
            for (int i = 0; i < Math.Min(2, addrLines.Count); i++)
            {
                pdf.DrawText(addrLines[i], compX, ay, 7.6f);
                ay -= 9.5f;
            }
            pdf.SetFillColor(0.12f, 0.16f, 0.24f);
            pdf.DrawText("GSTIN/UIN: " + (settings.CompanyGSTIN ?? "-"), PdfBuilder.MarginL + 8f, boxB + 27f, 7.8f, true, "left", leftW - 14f);
            pdf.DrawText("State: " + StateCodeLabel(settings.CompanyGSTIN, settings.CompanyState), PdfBuilder.MarginL + 8f, boxB + 16.5f, 7.6f, false, "left", leftW - 14f);
            pdf.SetFillColor(0.3f, 0.35f, 0.44f);
            pdf.DrawText(string.Format("Ph: {0} | Email: {1}", settings.CompanyPhone, settings.CompanyEmail),
                PdfBuilder.MarginL + 8f, boxB + 6.5f, 7.3f, false, "left", leftW - 14f);

            // Right Metadata 2x2 / 3x2 grid (up to 6 pairs)
            float rx = PdfBuilder.MarginL + leftW;
            float colW = rightW / 2f;
            int rows = (metaPairs.Length + 3) / 4;
            rows = Math.Max(2, rows);
            float rowH = boxH / rows;
            pdf.SetStrokeColor(0.7f, 0.75f, 0.82f);
            pdf.DrawLine(rx + colW, pdf.Y, rx + colW, boxB, 0.55f);
            for (int r = 1; r < rows; r++)
                pdf.DrawLine(rx, pdf.Y - r * rowH, rx + rightW, pdf.Y - r * rowH, 0.55f);

            for (int idx = 0; idx < metaPairs.Length / 2; idx++)
            {
                int r = idx / 2;
                int c = idx % 2;
                float cx = rx + c * colW + 6f;
                float cyTop = pdf.Y - r * rowH;
                pdf.SetFillColor(0.4f, 0.46f, 0.54f);
                pdf.DrawText(metaPairs[idx * 2], cx, cyTop - 9.5f, 6.8f, true, "left", colW - 10f);
                pdf.SetFillColor(0.06f, 0.1f, 0.18f);
                pdf.DrawText(metaPairs[idx * 2 + 1], cx, cyTop - 20f, 8f, true, "left", colW - 10f);
            }

            pdf.Y = boxB;
        }

        private static void DrawCorporatePartiesGrid(
            PdfBuilder pdf,
            string billTitle, string billName, string billAddr, string billGstin, string billState,
            string shipTitle, string shipName, string shipAddr, string shipState, string shipContact)
        {
            float halfW = PdfBuilder.ContentW / 2f;
            float boxH = 74f;
            float bottom = pdf.Y - boxH;

            pdf.SetFillColor(0.98f, 0.99f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, bottom, PdfBuilder.ContentW, boxH, true, true, 0.7f);
            pdf.DrawLine(PdfBuilder.MarginL + halfW, pdf.Y, PdfBuilder.MarginL + halfW, bottom, 0.7f);

            // Bill To
            pdf.SetFillColor(0.35f, 0.42f, 0.52f);
            pdf.DrawText(billTitle, PdfBuilder.MarginL + 8f, pdf.Y - 11f, 7.2f, true);
            pdf.SetFillColor(0.05f, 0.08f, 0.14f);
            pdf.DrawText(billName, PdfBuilder.MarginL + 8f, pdf.Y - 23f, 8.8f, true, "left", halfW - 16f);
            pdf.SetFillColor(0.22f, 0.28f, 0.36f);
            var bLines = pdf.WrapText(billAddr, 7.6f, halfW - 16f);
            float ly = pdf.Y - 34f;
            for (int i = 0; i < Math.Min(2, bLines.Count); i++) { pdf.DrawText(bLines[i], PdfBuilder.MarginL + 8f, ly, 7.6f); ly -= 9.5f; }
            pdf.SetFillColor(0.1f, 0.15f, 0.24f);
            pdf.DrawText("GSTIN/UIN: " + (string.IsNullOrWhiteSpace(billGstin) ? "Unregistered / N/A" : billGstin), PdfBuilder.MarginL + 8f, bottom + 15f, 7.6f, true);
            pdf.DrawText("State: " + StateCodeLabel(billGstin, billState), PdfBuilder.MarginL + 8f, bottom + 5.5f, 7.5f);

            // Ship To
            float sx = PdfBuilder.MarginL + halfW;
            pdf.SetFillColor(0.35f, 0.42f, 0.52f);
            pdf.DrawText(shipTitle, sx + 8f, pdf.Y - 11f, 7.2f, true);
            pdf.SetFillColor(0.05f, 0.08f, 0.14f);
            pdf.DrawText(shipName, sx + 8f, pdf.Y - 23f, 8.8f, true, "left", halfW - 16f);
            pdf.SetFillColor(0.22f, 0.28f, 0.36f);
            var sLines = pdf.WrapText(shipAddr, 7.6f, halfW - 16f);
            ly = pdf.Y - 34f;
            for (int i = 0; i < Math.Min(2, sLines.Count); i++) { pdf.DrawText(sLines[i], sx + 8f, ly, 7.6f); ly -= 9.5f; }
            pdf.SetFillColor(0.1f, 0.15f, 0.24f);
            pdf.DrawText("Destination State: " + StateCodeLabel("", shipState), sx + 8f, bottom + 15f, 7.6f, true, "left", halfW - 16f);
            pdf.DrawText("Contact: " + (string.IsNullOrWhiteSpace(shipContact) ? "-" : shipContact), sx + 8f, bottom + 5.5f, 7.5f, false, "left", halfW - 16f);

            pdf.Y = bottom;
        }

        private static void DrawQrCode(PdfBuilder pdf, string payload, float x, float yBottom, float boxSize)
        {
            bool[,] m = QrEncoder.Encode(payload);
            int n = m.GetLength(0);
            float pad = 4f;
            float modSize = (boxSize - pad * 2f) / n;

            pdf.SetFillColor(1f, 1f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(x, yBottom, boxSize, boxSize, true, true, 0.55f);

            pdf.SetFillColor(0.05f, 0.07f, 0.12f);
            for (int r = 0; r < n; r++)
            {
                for (int c = 0; c < n; c++)
                {
                    if (!m[r, c]) continue;
                    float mx = x + pad + c * modSize;
                    float my = yBottom + boxSize - pad - (r + 1) * modSize;
                    pdf.DrawRect(mx, my, modSize + 0.05f, modSize + 0.05f, true, false);
                }
            }
        }

        // 1. STANDARD COMPANY DELIVERY CHALLAN PDF (STRICTLY WITHOUT RATES / AMOUNTS)
        public static byte[] GenerateChallanPdf(Challan ch, AppSettings settings)
        {
            var pdf = new PdfBuilder();
            string poRefs = string.Join(", ", (ch.Items ?? new List<ChallanItem>()).Select(i => i.PONumber).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct());
            if (string.IsNullOrWhiteSpace(poRefs)) poRefs = "-";

            DrawCorporateDocHeader(pdf, settings, "DELIVERY CHALLAN", "ORIGINAL FOR CONSIGNEE | NON-COMMERCIAL (NO RATES)", new[]
            {
                "Challan No.", ch.ChallanNo ?? ch.ChallanId,
                "Dated", ch.ChallanDate ?? "-",
                "Buyer PO Ref.", poRefs,
                "Place of Supply", StateCodeLabel("", ch.State),
                "Vehicle No.", string.IsNullOrWhiteSpace(ch.VehicleNo) ? "-" : ch.VehicleNo,
                "Transporter / LR", string.Format("{0} ({1})", string.IsNullOrWhiteSpace(ch.Transporter) ? "-" : ch.Transporter, string.IsNullOrWhiteSpace(ch.LRNumber) ? "-" : ch.LRNumber)
            });

            DrawCorporatePartiesGrid(pdf,
                "CONSIGNEE / BILL-TO PARTY", ch.BillToName, ch.BillToAddress, ch.BillToGSTIN, ch.State,
                "DELIVERY ADDRESS / SHIP-TO SITE", ch.ShipToName, ch.ShipToAddress, ch.ShipToState ?? ch.State, ch.ShipToContact);

            // Dispatch Reason Strip
            float stripH = 18f;
            float stripB = pdf.Y - stripH;
            pdf.SetFillColor(0.95f, 0.96f, 0.98f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, stripB, PdfBuilder.ContentW, stripH, true, true, 0.6f);
            pdf.SetFillColor(0.15f, 0.22f, 0.34f);
            pdf.DrawText("Dispatch Purpose: Material Supply Against PO (Non-Commercial - Rates & Values Omitted)",
                PdfBuilder.MarginL + 8f, stripB + 6f, 7.5f, true);
            pdf.DrawText("Status: " + (ch.Status ?? "Dispatched"), PdfBuilder.PageW - PdfBuilder.MarginR - 8f, stripB + 6f, 7.5f, true, "right");
            pdf.Y = stripB - 6f;

            // Bordered Item Table (NO RATES!)
            float[] cols = { 24f, 72f, 52f, 184f, 46f, 36f, 54f, 59f };
            string[] hdrs = { "S.No", "PO Ref", "Code", "Description of Goods", "HSN/SAC", "Unit", "Disp. Qty", "Remarks" };

            Action drawTblHeader = () =>
            {
                float hb = pdf.Y - 20f;
                pdf.SetFillColor(0.91f, 0.94f, 0.97f);
                pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
                pdf.DrawRect(PdfBuilder.MarginL, hb, PdfBuilder.ContentW, 20f, true, true, 0.65f);
                DrawVerticalCols(pdf, pdf.Y, hb, cols);
                pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                float cx = PdfBuilder.MarginL;
                for (int c = 0; c < cols.Length; c++)
                {
                    bool right = c == 6;
                    float tx = right ? cx + cols[c] - 4f : cx + 4f;
                    pdf.DrawText(hdrs[c], tx, hb + 6.5f, 7.6f, true, right ? "right" : "left");
                    cx += cols[c];
                }
                pdf.Y = hb;
            };

            drawTblHeader();
            decimal totalQty = 0m;
            for (int i = 0; i < ch.Items.Count; i++)
            {
                var item = ch.Items[i];
                totalQty += item.DispatchQty;
                var descLines = pdf.WrapText(item.MaterialName, 7.8f, cols[3] - 8f);
                int lineCnt = Math.Max(1, Math.Min(3, descLines.Count));
                float rowH = 11f + lineCnt * 10f;
                pdf.EnsureSpace(rowH + 30f, drawTblHeader);
                float rowTop = pdf.Y;
                float rowB = rowTop - rowH;

                if (i % 2 == 1)
                {
                    pdf.SetFillColor(0.985f, 0.99f, 1f);
                    pdf.DrawRect(PdfBuilder.MarginL, rowB, PdfBuilder.ContentW, rowH, true, false);
                }
                pdf.SetStrokeColor(0.72f, 0.77f, 0.84f);
                pdf.DrawLine(PdfBuilder.MarginL, rowB, PdfBuilder.MarginL + PdfBuilder.ContentW, rowB, 0.45f);
                DrawVerticalCols(pdf, rowTop, rowB, cols);

                pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                float cy = rowTop - 12f;
                pdf.DrawText((i + 1).ToString(), PdfBuilder.MarginL + 4f, cy, 7.8f);
                pdf.DrawText(item.PONumber ?? item.OrderId, PdfBuilder.MarginL + cols[0] + 4f, cy, 7.6f, false, "left", cols[1] - 6f);
                pdf.DrawText(item.ItemCode ?? "-", PdfBuilder.MarginL + cols[0] + cols[1] + 4f, cy, 7.6f, false, "left", cols[2] - 6f);

                float descX = PdfBuilder.MarginL + cols[0] + cols[1] + cols[2] + 4f;
                for (int l = 0; l < lineCnt; l++)
                    pdf.DrawText(descLines[l], descX, cy - l * 10f, 7.8f, l == 0);

                float xHsn = descX + cols[3];
                pdf.DrawText(item.HSNCode ?? "-", xHsn, cy, 7.6f, false, "left", cols[4] - 6f);
                pdf.DrawText(item.Unit ?? "Nos", xHsn + cols[4], cy, 7.6f, false, "left", cols[5] - 6f);
                pdf.DrawText(item.DispatchQty.ToString("#,##0.##", CultureInfo.InvariantCulture),
                    xHsn + cols[4] + cols[5] + cols[6] - 8f, cy, 8f, true, "right");
                pdf.DrawText(item.Remarks ?? "", xHsn + cols[4] + cols[5] + cols[6], cy, 7.4f, false, "left", cols[7] - 6f);

                pdf.Y = rowB;
            }

            // Totals Row (No monetary totals!)
            float totB = pdf.Y - 22f;
            pdf.SetFillColor(0.93f, 0.95f, 0.98f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, totB, PdfBuilder.ContentW, 22f, true, true, 0.65f);
            pdf.SetFillColor(0.08f, 0.12f, 0.2f);
            pdf.DrawText(string.Format("Total Line Items: {0} | Commercial Value: NOT APPLICABLE (RATE-FREE CHALLAN)", ch.Items.Count),
                PdfBuilder.MarginL + 8f, totB + 7.5f, 7.8f, true);
            float qtyRightX = PdfBuilder.MarginL + cols[0] + cols[1] + cols[2] + cols[3] + cols[4] + cols[5] + cols[6] - 4f;
            pdf.DrawText("Total Qty: " + totalQty.ToString("#,##0.##", CultureInfo.InvariantCulture), qtyRightX, totB + 7.5f, 8.2f, true, "right");
            pdf.Y = totB - 8f;

            // Notes & Dual Sign-off Box
            pdf.EnsureSpace(112f);
            float noteH = 28f;
            float noteB = pdf.Y - noteH;
            pdf.SetFillColor(0.98f, 0.99f, 1f);
            pdf.SetStrokeColor(0.65f, 0.7f, 0.78f);
            pdf.DrawRect(PdfBuilder.MarginL, noteB, PdfBuilder.ContentW, noteH, true, true, 0.55f);
            pdf.SetFillColor(0.18f, 0.24f, 0.34f);
            pdf.DrawText("Dispatch Instructions / Notes:", PdfBuilder.MarginL + 8f, pdf.Y - 10f, 7.5f, true);
            pdf.DrawText(string.IsNullOrWhiteSpace(ch.Notes) ? "Goods dispatched in good order against client purchase order. Commercial Tax Invoice follows separately." : ch.Notes,
                PdfBuilder.MarginL + 8f, pdf.Y - 21f, 7.5f, false, "left", PdfBuilder.ContentW - 16f);
            pdf.Y = noteB;

            float sigBoxH = 78f;
            float sigBoxB = pdf.Y - sigBoxH;
            float halfW = PdfBuilder.ContentW / 2f;
            pdf.SetFillColor(1f, 1f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, sigBoxB, PdfBuilder.ContentW, sigBoxH, true, true, 0.7f);
            pdf.DrawLine(PdfBuilder.MarginL + halfW, pdf.Y, PdfBuilder.MarginL + halfW, sigBoxB, 0.7f);

            // Left: Receiver Acknowledgement
            pdf.SetFillColor(0.15f, 0.22f, 0.34f);
            pdf.DrawText("RECEIVER'S ACKNOWLEDGEMENT", PdfBuilder.MarginL + 8f, pdf.Y - 12f, 7.6f, true);
            pdf.SetFillColor(0.32f, 0.38f, 0.46f);
            pdf.DrawText("Received the above materials in good condition.", PdfBuilder.MarginL + 8f, pdf.Y - 23f, 7.4f);
            pdf.DrawText("Name & Mobile: _____________________________", PdfBuilder.MarginL + 8f, sigBoxB + 22f, 7.5f);
            pdf.DrawText("Receiver Signature & Stamp         Date: _________", PdfBuilder.MarginL + 8f, sigBoxB + 8f, 7.5f, true);

            // Right: Company Signatory + Optional Digital Signature
            float rx = PdfBuilder.MarginL + halfW;
            pdf.SetFillColor(0.1f, 0.14f, 0.22f);
            pdf.DrawText("For " + settings.CompanyName, rx + halfW - 8f, pdf.Y - 12f, 7.8f, true, "right", halfW - 16f);
            var chSig = pdf.AddImageFromDataUrl(settings.SignatureDataUrl, 180, 70);
            if (chSig != null)
                pdf.DrawImageFit(chSig, rx + halfW - 130f, sigBoxB + 26f, 118f, 34f);
            pdf.DrawText(string.IsNullOrWhiteSpace(settings.SignatoryName) ? "Authorized Signatory" : settings.SignatoryName,
                rx + halfW - 8f, sigBoxB + 15f, 7.8f, true, "right", halfW - 16f);
            pdf.SetFillColor(0.38f, 0.44f, 0.52f);
            pdf.DrawText(string.IsNullOrWhiteSpace(settings.SignatoryTitle) ? "Authorized Signatory" : settings.SignatoryTitle,
                rx + halfW - 8f, sigBoxB + 5.5f, 6.8f, false, "right", halfW - 16f);

            return pdf.BuildBytes();
        }

        // 2. STANDARD COMPANY GST TAX INVOICE PDF (ONLY DELIVERED ITEMS, e-INVOICE IRN + QR, NO PAID/DUE)
        public static byte[] GenerateInvoicePdf(Invoice inv, AppSettings settings)
        {
            var pdf = new PdfBuilder();
            inv.EnsureIrnMetadata(settings.CompanyGSTIN);
            bool isIntra = inv.TaxType == "CGST+SGST";
            string poRefs = string.Join(", ", (inv.Items ?? new List<InvoiceItem>()).Select(i => i.PONumber).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct());
            if (string.IsNullOrWhiteSpace(poRefs)) poRefs = "-";

            DrawCorporateDocHeader(pdf, settings, "TAX INVOICE", "ORIGINAL FOR RECIPIENT | GST e-INVOICE", new[]
            {
                "Invoice No.", inv.InvoiceNo ?? inv.InvoiceId,
                "Invoice Date", inv.InvoiceDate ?? "-",
                "Due Date", inv.DueDate ?? "-",
                "Buyer PO Ref.", poRefs,
                "Place of Supply", StateCodeLabel("", inv.State),
                "Tax Regime", inv.TaxType + " (Delivered Only)"
            });

            // Official GST e-Invoice Strip: IRN, Ack No, Ack Date + Scannable QR Code
            float irnH = 68f;
            float irnB = pdf.Y - irnH;
            float qrSize = 62f;
            float qrX = PdfBuilder.PageW - PdfBuilder.MarginR - qrSize - 4f;
            float irnTextW = qrX - PdfBuilder.MarginL - 12f;

            pdf.SetFillColor(0.975f, 0.985f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, irnB, PdfBuilder.ContentW, irnH, true, true, 0.7f);

            pdf.SetFillColor(0.15f, 0.23f, 0.36f);
            pdf.DrawText("e-INVOICE DETAILS (GOVT. IRP COMPLIANCE)", PdfBuilder.MarginL + 8f, pdf.Y - 12f, 7.2f, true);
            pdf.SetFillColor(0.06f, 0.1f, 0.18f);
            pdf.DrawText("IRN:", PdfBuilder.MarginL + 8f, pdf.Y - 25f, 7.8f, true);
            pdf.DrawText(inv.IRN ?? "-", PdfBuilder.MarginL + 32f, pdf.Y - 25f, 7.4f, true, "left", irnTextW - 26f);
            pdf.DrawText("Ack No.: " + (inv.AckNo ?? "-"), PdfBuilder.MarginL + 8f, pdf.Y - 39f, 7.8f, true);
            pdf.DrawText("Ack Date: " + (inv.AckDate ?? inv.InvoiceDate ?? "-"), PdfBuilder.MarginL + 190f, pdf.Y - 39f, 7.8f, true);
            pdf.SetFillColor(0.32f, 0.38f, 0.48f);
            pdf.DrawText("QR Payload: Seller GSTIN | Buyer GSTIN | Doc No | Date | Total Value | HSN | IRN",
                PdfBuilder.MarginL + 8f, irnB + 8f, 6.9f, false, "left", irnTextW);

            string qrPayload = inv.BuildGstQrPayload(settings);
            DrawQrCode(pdf, qrPayload, qrX, irnB + 3f, qrSize);
            pdf.Y = irnB;

            DrawCorporatePartiesGrid(pdf,
                "BUYER / BILL-TO PARTY", inv.BillToName, inv.BillToAddress, inv.BillToGSTIN, inv.State,
                "CONSIGNEE / SHIP-TO SITE", inv.ShipToName, inv.ShipToAddress, inv.State, "");
            pdf.Y -= 6f;

            // Bordered 9-Col GST Item Table (1-to-1 matched with Preview)
            float[] cols = { 20f, 158f, 40f, 56f, 54f, 58f, 32f, 50f, 59f };
            string[] hdrs = { "#", "Description & PO Ref", "HSN/SAC", "Qty", "Rate", "Taxable", "GST%", "Tax Amt", "Total" };

            Action drawTblHeader = () =>
            {
                float hb = pdf.Y - 20f;
                pdf.SetFillColor(0.91f, 0.94f, 0.97f);
                pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
                pdf.DrawRect(PdfBuilder.MarginL, hb, PdfBuilder.ContentW, 20f, true, true, 0.65f);
                DrawVerticalCols(pdf, pdf.Y, hb, cols);
                pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                float cx = PdfBuilder.MarginL;
                for (int c = 0; c < cols.Length; c++)
                {
                    bool right = c >= 3;
                    float tx = right ? cx + cols[c] - 3f : cx + 3f;
                    pdf.DrawText(hdrs[c], tx, hb + 6.5f, 7.2f, true, right ? "right" : "left");
                    cx += cols[c];
                }
                pdf.Y = hb;
            };

            drawTblHeader();
            for (int i = 0; i < inv.Items.Count; i++)
            {
                var item = inv.Items[i];
                var descLines = pdf.WrapText(item.MaterialName, 7.6f, cols[1] - 8f);
                int lineCnt = Math.Max(1, Math.Min(2, descLines.Count));
                float rowH = 19f + lineCnt * 9.5f;
                pdf.EnsureSpace(rowH + 30f, drawTblHeader);
                float rowTop = pdf.Y;
                float rowB = rowTop - rowH;

                if (i % 2 == 1)
                {
                    pdf.SetFillColor(0.985f, 0.99f, 1f);
                    pdf.DrawRect(PdfBuilder.MarginL, rowB, PdfBuilder.ContentW, rowH, true, false);
                }
                pdf.SetStrokeColor(0.72f, 0.77f, 0.84f);
                pdf.DrawLine(PdfBuilder.MarginL, rowB, PdfBuilder.MarginL + PdfBuilder.ContentW, rowB, 0.45f);
                DrawVerticalCols(pdf, rowTop, rowB, cols);

                pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                float cy = rowTop - 11f;
                pdf.DrawText((i + 1).ToString(), PdfBuilder.MarginL + 3f, cy, 7.5f);

                float descX = PdfBuilder.MarginL + cols[0] + 3f;
                for (int l = 0; l < lineCnt; l++)
                    pdf.DrawText(descLines[l], descX, cy - l * 9.5f, 7.6f, l == 0);
                pdf.SetFillColor(0.38f, 0.44f, 0.52f);
                pdf.DrawText("PO: " + (item.PONumber ?? item.OrderId), descX, rowB + 4.5f, 6.8f);

                pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                float cx = PdfBuilder.MarginL + cols[0] + cols[1];
                pdf.DrawText(item.HSNCode ?? "-", cx + 3f, cy, 7.4f, false, "left", cols[2] - 5f); cx += cols[2];
                string qtyUnit = string.Format("{0} {1}", item.Qty.ToString("#,##0.##", CultureInfo.InvariantCulture), string.IsNullOrWhiteSpace(item.Unit) ? "Nos" : item.Unit);
                pdf.DrawText(qtyUnit, cx + cols[3] - 3f, cy, 7.4f, false, "right", cols[3] - 5f); cx += cols[3];
                pdf.DrawText(FmtNum(item.SellingRate), cx + cols[4] - 3f, cy, 7.5f, false, "right"); cx += cols[4];
                pdf.DrawText(FmtNum(item.TaxableValue), cx + cols[5] - 3f, cy, 7.5f, false, "right"); cx += cols[5];
                pdf.DrawText(item.TaxPct.ToString("0.#", CultureInfo.InvariantCulture) + "%", cx + cols[6] - 3f, cy, 7.4f, false, "right"); cx += cols[6];
                pdf.DrawText(FmtNum(item.TaxAmount), cx + cols[7] - 3f, cy, 7.5f, false, "right"); cx += cols[7];
                pdf.DrawText(FmtNum(item.LineTotal), cx + cols[8] - 3f, cy, 7.6f, true, "right");

                pdf.Y = rowB;
            }

            // Summary Split Box: Left = Amount in Words + Bank Details, Right = Tax & Grand Total Summary
            pdf.EnsureSpace(112f);
            float sumH = 98f;
            float sumB = pdf.Y - sumH;
            float leftSumW = 307f;
            float rightSumW = PdfBuilder.ContentW - leftSumW;
            float rx = PdfBuilder.MarginL + leftSumW;

            pdf.SetFillColor(0.985f, 0.99f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, sumB, PdfBuilder.ContentW, sumH, true, true, 0.7f);
            pdf.DrawLine(rx, pdf.Y, rx, sumB, 0.7f);

            // Amount in words
            pdf.SetFillColor(0.35f, 0.42f, 0.52f);
            pdf.DrawText("AMOUNT CHARGEABLE (IN WORDS)", PdfBuilder.MarginL + 8f, pdf.Y - 11f, 7f, true);
            pdf.SetFillColor(0.06f, 0.1f, 0.18f);
            var wLines = pdf.WrapText(AmountInWordsINR(inv.GrandTotal), 8f, leftSumW - 16f);
            for (int i = 0; i < Math.Min(2, wLines.Count); i++)
                pdf.DrawText(wLines[i], PdfBuilder.MarginL + 8f, pdf.Y - 22f - i * 10f, 8f, true);

            pdf.SetStrokeColor(0.75f, 0.8f, 0.86f);
            pdf.DrawLine(PdfBuilder.MarginL, pdf.Y - 40f, rx, pdf.Y - 40f, 0.55f);

            // Company Bank Details
            pdf.SetFillColor(0.35f, 0.42f, 0.52f);
            pdf.DrawText("COMPANY BANK DETAILS", PdfBuilder.MarginL + 8f, pdf.Y - 51f, 7f, true);
            pdf.SetFillColor(0.1f, 0.15f, 0.24f);
            pdf.DrawText("Bank: " + (string.IsNullOrWhiteSpace(settings.BankName) ? "-" : settings.BankName) +
                " | Branch: " + (string.IsNullOrWhiteSpace(settings.BankBranch) ? "-" : settings.BankBranch),
                PdfBuilder.MarginL + 8f, pdf.Y - 63f, 7.5f, false, "left", leftSumW - 14f);
            pdf.DrawText("A/C No.: " + (string.IsNullOrWhiteSpace(settings.BankAccountNo) ? "-" : settings.BankAccountNo) +
                " | IFSC: " + (string.IsNullOrWhiteSpace(settings.BankIFSC) ? "-" : settings.BankIFSC),
                PdfBuilder.MarginL + 8f, pdf.Y - 75f, 7.6f, true, "left", leftSumW - 14f);
            pdf.SetFillColor(0.3f, 0.35f, 0.44f);
            pdf.DrawText("Beneficiary: " + settings.CompanyName, PdfBuilder.MarginL + 8f, sumB + 7f, 7.3f, false, "left", leftSumW - 14f);

            // Right side Financial Totals
            Action<string, string, float, bool> totRow = (lbl, val, yOff, bold) =>
            {
                pdf.SetFillColor(0.12f, 0.16f, 0.24f);
                pdf.DrawText(lbl, rx + 8f, pdf.Y - yOff, bold ? 8.5f : 7.8f, bold);
                pdf.DrawText(val, PdfBuilder.PageW - PdfBuilder.MarginR - 8f, pdf.Y - yOff, bold ? 8.5f : 7.8f, bold, "right");
            };

            decimal totalTaxVal = inv.CGSTAmount + inv.SGSTAmount + inv.IGSTAmount;
            totRow("Taxable Value:", FmtMoney(inv.Subtotal), 15f, false);
            if (isIntra)
            {
                totRow("Add: CGST:", FmtMoney(inv.CGSTAmount), 29f, false);
                totRow("Add: SGST:", FmtMoney(inv.SGSTAmount), 43f, false);
            }
            else
            {
                totRow("Add: IGST:", FmtMoney(inv.IGSTAmount), 29f, false);
                totRow("Tax Regime:", "Inter-State IGST", 43f, false);
            }
            totRow("Total Tax Amount:", FmtMoney(totalTaxVal), 57f, false);
            pdf.DrawLine(rx, pdf.Y - 66f, PdfBuilder.PageW - PdfBuilder.MarginR, pdf.Y - 66f, 0.7f);
            totRow("Total Invoice Value:", FmtMoney(inv.GrandTotal), 83f, true);
            pdf.Y = sumB - 8f;

            // HSN / SAC Tax Summary Table
            var hsnGroups = inv.Items
                .GroupBy(it => new { Hsn = string.IsNullOrWhiteSpace(it.HSNCode) ? "-" : it.HSNCode, it.TaxPct })
                .Select(g => new
                {
                    g.Key.Hsn,
                    g.Key.TaxPct,
                    Taxable = g.Sum(x => x.TaxableValue),
                    Tax = g.Sum(x => x.TaxAmount)
                }).ToList();

            if (hsnGroups.Count > 0)
            {
                float hsnNeeded = 38f + hsnGroups.Count * 15f;
                pdf.EnsureSpace(hsnNeeded);
                float[] hCols = isIntra ? new[] { 92f, 115f, 105f, 105f, 110f } : new[] { 120f, 140f, 130f, 137f };
                string[] hHdrs = isIntra
                    ? new[] { "HSN / SAC", "Taxable Value", "CGST (Rate & Amt)", "SGST (Rate & Amt)", "Total Tax Amt" }
                    : new[] { "HSN / SAC", "Taxable Value", "IGST (Rate & Amt)", "Total Tax Amt" };

                float hTop = pdf.Y;
                float hHdrB = hTop - 17f;
                pdf.SetFillColor(0.91f, 0.94f, 0.97f);
                pdf.SetStrokeColor(0.65f, 0.7f, 0.78f);
                pdf.DrawRect(PdfBuilder.MarginL, hHdrB, PdfBuilder.ContentW, 17f, true, true, 0.55f);
                DrawVerticalCols(pdf, hTop, hHdrB, hCols);
                pdf.SetFillColor(0.1f, 0.14f, 0.22f);
                float cx = PdfBuilder.MarginL;
                for (int c = 0; c < hCols.Length; c++)
                {
                    float tx = c == 0 ? cx + 6f : cx + hCols[c] - 6f;
                    pdf.DrawText(hHdrs[c], tx, hHdrB + 5.5f, 7.2f, true, c == 0 ? "left" : "right");
                    cx += hCols[c];
                }
                pdf.Y = hHdrB;

                foreach (var hg in hsnGroups)
                {
                    float rb = pdf.Y - 15f;
                    pdf.SetStrokeColor(0.75f, 0.8f, 0.86f);
                    pdf.DrawLine(PdfBuilder.MarginL, rb, PdfBuilder.MarginL + PdfBuilder.ContentW, rb, 0.45f);
                    DrawVerticalCols(pdf, pdf.Y, rb, hCols);
                    pdf.SetFillColor(0.12f, 0.16f, 0.24f);
                    cx = PdfBuilder.MarginL;
                    pdf.DrawText(hg.Hsn, cx + 6f, rb + 4.5f, 7.3f); cx += hCols[0];
                    pdf.DrawText(FmtNum(hg.Taxable), cx + hCols[1] - 6f, rb + 4.5f, 7.3f, false, "right"); cx += hCols[1];
                    if (isIntra)
                    {
                        decimal halfRate = hg.TaxPct / 2m;
                        decimal cg = Math.Round(hg.Tax / 2m, 2);
                        decimal sg = hg.Tax - cg;
                        pdf.DrawText(string.Format("{0:0.##}% ({1})", halfRate, FmtNum(cg)), cx + hCols[2] - 6f, rb + 4.5f, 7.2f, false, "right"); cx += hCols[2];
                        pdf.DrawText(string.Format("{0:0.##}% ({1})", halfRate, FmtNum(sg)), cx + hCols[3] - 6f, rb + 4.5f, 7.2f, false, "right"); cx += hCols[3];
                        pdf.DrawText(FmtNum(hg.Tax), cx + hCols[4] - 6f, rb + 4.5f, 7.3f, true, "right");
                    }
                    else
                    {
                        pdf.DrawText(string.Format("{0:0.##}% ({1})", hg.TaxPct, FmtNum(hg.Tax)), cx + hCols[2] - 6f, rb + 4.5f, 7.2f, false, "right"); cx += hCols[2];
                        pdf.DrawText(FmtNum(hg.Tax), cx + hCols[3] - 6f, rb + 4.5f, 7.3f, true, "right");
                    }
                    pdf.Y = rb;
                }
                pdf.Y -= 8f;
            }

            // Declaration, Remarks & Authorized Signatory Footer Grid
            pdf.EnsureSpace(100f);
            float declH = string.IsNullOrWhiteSpace(inv.Remarks) ? 80f : 92f;
            float declB = pdf.Y - declH;
            float declLeftW = 335f;
            float declRx = PdfBuilder.MarginL + declLeftW;
            float declRightW = PdfBuilder.ContentW - declLeftW;

            pdf.SetFillColor(1f, 1f, 1f);
            pdf.SetStrokeColor(0.55f, 0.62f, 0.72f);
            pdf.DrawRect(PdfBuilder.MarginL, declB, PdfBuilder.ContentW, declH, true, true, 0.7f);
            pdf.DrawLine(declRx, pdf.Y, declRx, declB, 0.7f);

            float textY = pdf.Y - 12f;
            if (!string.IsNullOrWhiteSpace(inv.Remarks))
            {
                pdf.SetFillColor(0.11f, 0.25f, 0.56f);
                pdf.DrawText("INVOICE REMARKS:", PdfBuilder.MarginL + 8f, textY, 7.4f, true);
                textY -= 10f;
                pdf.SetFillColor(0.12f, 0.16f, 0.24f);
                var rLines = pdf.WrapText(inv.Remarks.Trim(), 7.3f, declLeftW - 16f);
                for (int i = 0; i < Math.Min(2, rLines.Count); i++)
                {
                    pdf.DrawText(rLines[i], PdfBuilder.MarginL + 8f, textY, 7.3f);
                    textY -= 9.5f;
                }
                textY -= 3f;
            }

            pdf.SetFillColor(0.12f, 0.16f, 0.24f);
            pdf.DrawText("DECLARATION & TERMS:", PdfBuilder.MarginL + 8f, textY, 7.4f, true);
            pdf.SetFillColor(0.28f, 0.34f, 0.42f);
            string termsText = "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct. " +
                (string.IsNullOrWhiteSpace(settings.InvoiceTerms) ? "" : settings.InvoiceTerms) +
                (string.IsNullOrWhiteSpace(inv.Notes) ? "" : " | Note: " + inv.Notes);
            var tLines = pdf.WrapText(termsText, 7.1f, declLeftW - 16f);
            int maxTLines = string.IsNullOrWhiteSpace(inv.Remarks) ? 5 : 3;
            for (int i = 0; i < Math.Min(maxTLines, tLines.Count); i++)
                pdf.DrawText(tLines[i], PdfBuilder.MarginL + 8f, textY - 11f - i * 9.5f, 7.1f);

            pdf.SetFillColor(0.08f, 0.12f, 0.2f);
            pdf.DrawText("For " + settings.CompanyName, declRx + declRightW - 8f, pdf.Y - 12f, 7.8f, true, "right", declRightW - 14f);
            var sigImg = pdf.AddImageFromDataUrl(settings.SignatureDataUrl, 180, 70);
            if (sigImg != null)
                pdf.DrawImageFit(sigImg, declRx + 16f, declB + 25f, declRightW - 32f, 36f);
            pdf.DrawText(string.IsNullOrWhiteSpace(settings.SignatoryName) ? "Authorized Signatory" : settings.SignatoryName,
                declRx + declRightW - 8f, declB + 15f, 7.6f, true, "right", declRightW - 14f);
            pdf.SetFillColor(0.38f, 0.44f, 0.52f);
            pdf.DrawText(string.IsNullOrWhiteSpace(settings.SignatoryTitle) ? "Authorized Signatory" : settings.SignatoryTitle,
                declRx + declRightW - 8f, declB + 5.5f, 6.8f, false, "right", declRightW - 14f);

            return pdf.BuildBytes();
        }

        // 3. PROFITABILITY & PROCUREMENT EXECUTIVE REPORT PDF (with Manual Remarks & Digital Signature)
        public static byte[] GenerateProfitabilityReportPdf(
            AppDatabase db,
            string filterSummary,
            List<ProcurementOrder> orders,
            string manualRemarks = null,
            string signatureDataUrl = null,
            string signatoryName = null,
            string signatoryTitle = null)
        {
            var pdf = new PdfBuilder();
            DrawHeaderBanner(pdf, db.Settings, "PROFITABILITY REPORT", "PROCUREMENT & BILLING");

            pdf.SetFillColor(0.25f, 0.3f, 0.4f);
            pdf.DrawText("Filter Scope: " + (string.IsNullOrWhiteSpace(filterSummary) ? "All Orders & Records" : filterSummary),
                PdfBuilder.MarginL, pdf.Y, 8.2f, true, "left", PdfBuilder.ContentW);
            pdf.Y -= 14f;

            var active = orders.Where(o => !string.Equals(o.DeliveryStatus, "Cancelled", StringComparison.OrdinalIgnoreCase)).ToList();
            decimal totalPurchase = active.Sum(o => o.PurchaseTotal);
            decimal totalSales = active.Sum(o => o.SalesTotal);
            decimal netProfit = totalSales - totalPurchase;
            decimal marginPct = totalSales > 0 ? Math.Round((netProfit / totalSales) * 100m, 2) : 0m;
            decimal totalInvoiced = db.Invoices.Sum(i => i.GrandTotal);
            decimal totalPaid = db.Invoices.Sum(i => i.PaidAmount);

            // 4 KPI Boxes
            float gap = 8f;
            float kw = (PdfBuilder.ContentW - gap * 3f) / 4f;
            float kh = 46f;
            float kb = pdf.Y - kh;

            var cards = new[]
            {
                new { Title = "ACTIVE PURCHASE", Val = FmtMoney(totalPurchase), Sub = active.Count + " active lines" },
                new { Title = "ACTIVE SALES", Val = FmtMoney(totalSales), Sub = "Excl. Cancelled" },
                new { Title = "NET PROFIT / LOSS", Val = FmtMoney(netProfit), Sub = "Margin: " + marginPct.ToString("0.00", CultureInfo.InvariantCulture) + "%" },
                new { Title = "INVOICED / PAID", Val = FmtMoney(totalInvoiced), Sub = "Paid: " + FmtMoney(totalPaid) }
            };

            for (int i = 0; i < 4; i++)
            {
                float x = PdfBuilder.MarginL + i * (kw + gap);
                pdf.SetFillColor(0.96f, 0.97f, 0.99f);
                pdf.SetStrokeColor(0.78f, 0.83f, 0.9f);
                pdf.DrawRect(x, kb, kw, kh, true, true);
                pdf.SetFillColor(0.35f, 0.4f, 0.5f);
                pdf.DrawText(cards[i].Title, x + 7f, pdf.Y - 12f, 7f, true);
                if (i == 2)
                {
                    if (netProfit >= 0) pdf.SetFillColor(0.08f, 0.48f, 0.24f);
                    else pdf.SetFillColor(0.72f, 0.11f, 0.11f);
                }
                else
                    pdf.SetFillColor(0.08f, 0.12f, 0.2f);
                pdf.DrawText(cards[i].Val, x + 7f, pdf.Y - 27f, 9.5f, true, "left", kw - 12f);
                pdf.SetFillColor(0.35f, 0.4f, 0.48f);
                pdf.DrawText(cards[i].Sub, x + 7f, pdf.Y - 39f, 7.2f, false, "left", kw - 12f);
            }
            pdf.Y = kb - 14f;

            // Item-wise P&L Table
            float[] cols = { 46f, 76f, 76f, 102f, 34f, 48f, 48f, 52f, 45f };
            string[] hdrs = { "Order", "Client", "Vendor", "Material", "Qty", "Purchase", "Sales", "Profit/Loss", "Status" };

            Action drawTblHeader = () =>
            {
                pdf.SetFillColor(0.12f, 0.16f, 0.24f);
                pdf.DrawRect(PdfBuilder.MarginL, pdf.Y - 18f, PdfBuilder.ContentW, 18f, true, false);
                pdf.SetFillColor(1f, 1f, 1f);
                float cx = PdfBuilder.MarginL;
                for (int c = 0; c < cols.Length; c++)
                {
                    bool right = c >= 4 && c <= 7;
                    float tx = right ? cx + cols[c] - 3f : cx + 3f;
                    pdf.DrawText(hdrs[c], tx, pdf.Y - 12f, 7.2f, true, right ? "right" : "left");
                    cx += cols[c];
                }
                pdf.Y -= 18f;
            };

            drawTblHeader();
            for (int i = 0; i < orders.Count; i++)
            {
                var o = orders[i];
                pdf.EnsureSpace(22f, drawTblHeader);
                float rh = 19f;
                float rb = pdf.Y - rh;
                if (i % 2 == 1)
                {
                    pdf.SetFillColor(0.97f, 0.98f, 0.99f);
                    pdf.DrawRect(PdfBuilder.MarginL, rb, PdfBuilder.ContentW, rh, true, false);
                }
                pdf.SetStrokeColor(0.88f, 0.9f, 0.94f);
                pdf.DrawLine(PdfBuilder.MarginL, rb, PdfBuilder.MarginL + PdfBuilder.ContentW, rb, 0.4f);

                string[] vals =
                {
                    o.OrderId,
                    o.ClientName,
                    o.VendorName,
                    o.MaterialName,
                    o.OrderedQty.ToString("#,##0.##", CultureInfo.InvariantCulture),
                    FmtNum(o.PurchaseTotal),
                    FmtNum(o.SalesTotal),
                    FmtNum(o.ProfitLoss),
                    o.DeliveryStatus
                };

                float cx = PdfBuilder.MarginL;
                for (int c = 0; c < cols.Length; c++)
                {
                    bool right = c >= 4 && c <= 7;
                    float tx = right ? cx + cols[c] - 3f : cx + 3f;
                    if (c == 7)
                    {
                        if (o.ProfitLoss >= 0) pdf.SetFillColor(0.08f, 0.48f, 0.24f);
                        else pdf.SetFillColor(0.72f, 0.11f, 0.11f);
                    }
                    else
                        pdf.SetFillColor(0.12f, 0.16f, 0.22f);

                    pdf.DrawText(vals[c], tx, pdf.Y - 12.5f, 7f, c == 7, right ? "right" : "left", cols[c] - 5f);
                    cx += cols[c];
                }
                pdf.Y = rb;
            }

            // Footer totals row
            pdf.EnsureSpace(26f);
            pdf.SetFillColor(0.92f, 0.94f, 0.97f);
            pdf.DrawRect(PdfBuilder.MarginL, pdf.Y - 20f, PdfBuilder.ContentW, 20f, true, true);
            pdf.SetFillColor(0.08f, 0.12f, 0.2f);
            pdf.DrawText("ACTIVE TOTALS (Excl. Cancelled)", PdfBuilder.MarginL + 6f, pdf.Y - 13f, 7.8f, true);
            float xPurch = PdfBuilder.MarginL + cols[0] + cols[1] + cols[2] + cols[3] + cols[4] + cols[5] - 3f;
            float xSales = xPurch + cols[6];
            float xProfit = xSales + cols[7];
            pdf.DrawText(FmtNum(totalPurchase), xPurch, pdf.Y - 13f, 7.8f, true, "right");
            pdf.DrawText(FmtNum(totalSales), xSales, pdf.Y - 13f, 7.8f, true, "right");
            if (netProfit >= 0) pdf.SetFillColor(0.08f, 0.48f, 0.24f);
            else pdf.SetFillColor(0.72f, 0.11f, 0.11f);
            pdf.DrawText(FmtNum(netProfit), xProfit, pdf.Y - 13f, 7.8f, true, "right");
            pdf.Y -= 32f;

            // Manual Remarks & Digital Signature Block
            string sigSrc = !string.IsNullOrWhiteSpace(signatureDataUrl) ? signatureDataUrl : db.Settings.SignatureDataUrl;
            string sName = !string.IsNullOrWhiteSpace(signatoryName) ? signatoryName : db.Settings.SignatoryName;
            string sTitle = !string.IsNullOrWhiteSpace(signatoryTitle) ? signatoryTitle : db.Settings.SignatoryTitle;

            pdf.EnsureSpace(110f);
            float footerBoxH = 92f;
            float footerBoxB = pdf.Y - footerBoxH;
            float remarksW = PdfBuilder.ContentW - 190f;
            float sigX = PdfBuilder.MarginL + remarksW + 10f;
            float sigW = 180f;

            pdf.SetFillColor(0.97f, 0.98f, 0.99f);
            pdf.SetStrokeColor(0.78f, 0.83f, 0.9f);
            pdf.DrawRect(PdfBuilder.MarginL, footerBoxB, remarksW, footerBoxH, true, true);
            pdf.DrawRect(sigX, footerBoxB, sigW, footerBoxH, true, true);

            pdf.SetFillColor(0.15f, 0.22f, 0.34f);
            pdf.DrawText("MANUAL REMARKS & AUDIT NOTES", PdfBuilder.MarginL + 8f, pdf.Y - 14f, 8f, true);
            pdf.SetFillColor(0.2f, 0.25f, 0.33f);
            var rLines = pdf.WrapText(string.IsNullOrWhiteSpace(manualRemarks) ? "No manual remarks entered for this report." : manualRemarks, 8f, remarksW - 16f);
            for (int i = 0; i < Math.Min(6, rLines.Count); i++)
                pdf.DrawText(rLines[i], PdfBuilder.MarginL + 8f, pdf.Y - 28f - i * 11f, 8f);

            pdf.SetFillColor(0.15f, 0.22f, 0.34f);
            pdf.DrawText("AUTHORIZED DIGITAL SIGNATURE", sigX + 8f, pdf.Y - 14f, 8f, true);
            var repSigImg = pdf.AddImageFromDataUrl(sigSrc, 200, 80);
            if (repSigImg != null)
                pdf.DrawImageFit(repSigImg, sigX + 12f, footerBoxB + 32f, sigW - 24f, 38f);
            else
            {
                pdf.SetFillColor(0.55f, 0.6f, 0.68f);
                pdf.DrawText("[No Signature Uploaded]", sigX + sigW / 2f, footerBoxB + 48f, 7.5f, false, "center");
            }
            pdf.SetStrokeColor(0.6f, 0.65f, 0.72f);
            pdf.DrawLine(sigX + 10f, footerBoxB + 28f, sigX + sigW - 10f, footerBoxB + 28f, 0.5f);
            pdf.SetFillColor(0.1f, 0.14f, 0.22f);
            pdf.DrawText(string.IsNullOrWhiteSpace(sName) ? "Authorized Signatory" : sName, sigX + 8f, footerBoxB + 17f, 8f, true, "left", sigW - 16f);
            pdf.SetFillColor(0.35f, 0.4f, 0.48f);
            pdf.DrawText(string.IsNullOrWhiteSpace(sTitle) ? "" : sTitle, sigX + 8f, footerBoxB + 7f, 7.2f, false, "left", sigW - 16f);

            return pdf.BuildBytes();
        }
    }
}
