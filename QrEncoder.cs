using System;
using System.Collections.Generic;
using System.Text;

namespace ProcurementBilling
{
    /// <summary>
    /// ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level L, Versions 1..10).
    /// Produces a boolean module matrix [row, col] where true = dark module.
    /// </summary>
    public static class QrEncoder
    {
        private struct VersionSpec
        {
            public int Version;
            public int DataCodewords;
            public int EccPerBlock;
            public int G1Blocks;
            public int G1Data;
            public int G2Blocks;
            public int G2Data;
            public int RemainderBits;
            public int[] AlignCenters;
        }

        private static readonly VersionSpec[] Versions = new[]
        {
            new VersionSpec { Version = 1,  DataCodewords = 19,  EccPerBlock = 7,  G1Blocks = 1, G1Data = 19,  G2Blocks = 0, G2Data = 0,  RemainderBits = 0, AlignCenters = new int[0] },
            new VersionSpec { Version = 2,  DataCodewords = 34,  EccPerBlock = 10, G1Blocks = 1, G1Data = 34,  G2Blocks = 0, G2Data = 0,  RemainderBits = 7, AlignCenters = new[] { 6, 18 } },
            new VersionSpec { Version = 3,  DataCodewords = 55,  EccPerBlock = 15, G1Blocks = 1, G1Data = 55,  G2Blocks = 0, G2Data = 0,  RemainderBits = 7, AlignCenters = new[] { 6, 22 } },
            new VersionSpec { Version = 4,  DataCodewords = 80,  EccPerBlock = 20, G1Blocks = 1, G1Data = 80,  G2Blocks = 0, G2Data = 0,  RemainderBits = 7, AlignCenters = new[] { 6, 26 } },
            new VersionSpec { Version = 5,  DataCodewords = 108, EccPerBlock = 26, G1Blocks = 1, G1Data = 108, G2Blocks = 0, G2Data = 0,  RemainderBits = 7, AlignCenters = new[] { 6, 30 } },
            new VersionSpec { Version = 6,  DataCodewords = 136, EccPerBlock = 18, G1Blocks = 2, G1Data = 68,  G2Blocks = 0, G2Data = 0,  RemainderBits = 7, AlignCenters = new[] { 6, 34 } },
            new VersionSpec { Version = 7,  DataCodewords = 156, EccPerBlock = 20, G1Blocks = 2, G1Data = 78,  G2Blocks = 0, G2Data = 0,  RemainderBits = 0, AlignCenters = new[] { 6, 22, 38 } },
            new VersionSpec { Version = 8,  DataCodewords = 194, EccPerBlock = 24, G1Blocks = 2, G1Data = 97,  G2Blocks = 0, G2Data = 0,  RemainderBits = 0, AlignCenters = new[] { 6, 24, 42 } },
            new VersionSpec { Version = 9,  DataCodewords = 232, EccPerBlock = 30, G1Blocks = 2, G1Data = 116, G2Blocks = 0, G2Data = 0,  RemainderBits = 0, AlignCenters = new[] { 6, 26, 46 } },
            new VersionSpec { Version = 10, DataCodewords = 274, EccPerBlock = 18, G1Blocks = 2, G1Data = 68,  G2Blocks = 2, G2Data = 69, RemainderBits = 0, AlignCenters = new[] { 6, 28, 50 } }
        };

        private static readonly byte[] GfExp = new byte[512];
        private static readonly byte[] GfLog = new byte[256];

        static QrEncoder()
        {
            int x = 1;
            for (int i = 0; i < 255; i++)
            {
                GfExp[i] = (byte)x;
                GfLog[x] = (byte)i;
                x <<= 1;
                if ((x & 0x100) != 0) x ^= 0x11d;
            }
            for (int i = 255; i < 512; i++)
                GfExp[i] = GfExp[i - 255];
        }

        private static byte GfMul(byte a, byte b)
        {
            if (a == 0 || b == 0) return 0;
            return GfExp[GfLog[a] + GfLog[b]];
        }

        private static byte[] ComputeRsGenerator(int degree)
        {
            byte[] poly = new byte[degree + 1];
            poly[degree] = 1;
            int root = 1;
            for (int i = 0; i < degree; i++)
            {
                for (int j = 0; j < degree; j++)
                    poly[j] = (byte)(GfMul(poly[j], (byte)root) ^ poly[j + 1]);
                poly[degree] = GfMul(poly[degree], (byte)root);
                root = GfMul((byte)root, 2);
            }
            // Generator coefficients in descending power order excluding leading 1
            byte[] gen = new byte[degree];
            Array.Copy(poly, 0, gen, 0, degree);
            return gen;
        }

        private static byte[] ComputeRsEcc(byte[] data, int eccLen)
        {
            // Build generator starting from highest degree [1, g_{k-1}, ..., g_0]
            byte[] gen = new byte[] { 1 };
            for (int i = 0; i < eccLen; i++)
            {
                byte factor = GfExp[i];
                byte[] next = new byte[gen.Length + 1];
                for (int j = 0; j < gen.Length; j++)
                {
                    next[j] ^= gen[j];
                    next[j + 1] ^= GfMul(gen[j], factor);
                }
                gen = next;
            }

            byte[] rem = new byte[eccLen];
            foreach (byte b in data)
            {
                byte lead = (byte)(b ^ rem[0]);
                Array.Copy(rem, 1, rem, 0, eccLen - 1);
                rem[eccLen - 1] = 0;
                if (lead != 0)
                {
                    for (int j = 0; j < eccLen; j++)
                        rem[j] ^= GfMul(gen[j + 1], lead);
                }
            }
            return rem;
        }

        public static bool[,] Encode(string text)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text ?? "");
            VersionSpec spec = Versions[Versions.Length - 1];
            bool found = false;
            foreach (var v in Versions)
            {
                int ccBits = v.Version <= 9 ? 8 : 16;
                int capBits = v.DataCodewords * 8;
                if (4 + ccBits + bytes.Length * 8 <= capBits)
                {
                    spec = v;
                    found = true;
                    break;
                }
            }
            if (!found)
            {
                // Truncate safely if an unusually long string exceeds V10 capacity (271 bytes)
                int maxBytes = 270;
                if (bytes.Length > maxBytes)
                {
                    var trimmed = new byte[maxBytes];
                    Array.Copy(bytes, trimmed, maxBytes);
                    bytes = trimmed;
                }
            }

            // Build bit stream
            var bits = new List<int>(spec.DataCodewords * 8);
            Action<int, int> appendBits = (val, len) =>
            {
                for (int i = len - 1; i >= 0; i--)
                    bits.Add((val >> i) & 1);
            };

            appendBits(4, 4); // Byte mode
            appendBits(bytes.Length, spec.Version <= 9 ? 8 : 16);
            foreach (byte b in bytes) appendBits(b, 8);

            int totalDataBits = spec.DataCodewords * 8;
            int termLen = Math.Min(4, totalDataBits - bits.Count);
            appendBits(0, termLen);
            while (bits.Count % 8 != 0) bits.Add(0);
            int padIdx = 0;
            while (bits.Count < totalDataBits)
            {
                appendBits((padIdx++ % 2 == 0) ? 0xEC : 0x11, 8);
            }

            byte[] dataCw = new byte[spec.DataCodewords];
            for (int i = 0; i < spec.DataCodewords; i++)
            {
                int v = 0;
                for (int b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
                dataCw[i] = (byte)v;
            }

            // Split into blocks & compute ECC
            var dataBlocks = new List<byte[]>();
            var eccBlocks = new List<byte[]>();
            int offset = 0;
            for (int b = 0; b < spec.G1Blocks; b++)
            {
                var blk = new byte[spec.G1Data];
                Array.Copy(dataCw, offset, blk, 0, spec.G1Data);
                offset += spec.G1Data;
                dataBlocks.Add(blk);
                eccBlocks.Add(ComputeRsEcc(blk, spec.EccPerBlock));
            }
            for (int b = 0; b < spec.G2Blocks; b++)
            {
                var blk = new byte[spec.G2Data];
                Array.Copy(dataCw, offset, blk, 0, spec.G2Data);
                offset += spec.G2Data;
                dataBlocks.Add(blk);
                eccBlocks.Add(ComputeRsEcc(blk, spec.EccPerBlock));
            }

            var finalBits = new List<int>();
            int maxDataLen = Math.Max(spec.G1Data, spec.G2Data);
            for (int i = 0; i < maxDataLen; i++)
            {
                foreach (var blk in dataBlocks)
                    if (i < blk.Length)
                        for (int bit = 7; bit >= 0; bit--) finalBits.Add((blk[i] >> bit) & 1);
            }
            for (int i = 0; i < spec.EccPerBlock; i++)
            {
                foreach (var ecc in eccBlocks)
                    for (int bit = 7; bit >= 0; bit--) finalBits.Add((ecc[i] >> bit) & 1);
            }
            for (int i = 0; i < spec.RemainderBits; i++) finalBits.Add(0);

            int size = spec.Version * 4 + 17;
            var modules = new bool[size, size];
            var isFunction = new bool[size, size];

            Action<int, int, bool> setFunc = (r, c, dark) =>
            {
                modules[r, c] = dark;
                isFunction[r, c] = true;
            };

            Action<int, int> drawFinder = (r0, c0) =>
            {
                for (int dr = -1; dr <= 7; dr++)
                {
                    for (int dc = -1; dc <= 7; dc++)
                    {
                        int r = r0 + dr, c = c0 + dc;
                        if (r < 0 || r >= size || c < 0 || c >= size) continue;
                        bool dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
                                    (dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                        setFunc(r, c, dark);
                    }
                }
            };

            drawFinder(0, 0);
            drawFinder(0, size - 7);
            drawFinder(size - 7, 0);

            // Alignment patterns
            foreach (int r in spec.AlignCenters)
            {
                foreach (int c in spec.AlignCenters)
                {
                    if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
                    for (int dr = -2; dr <= 2; dr++)
                        for (int dc = -2; dc <= 2; dc++)
                            setFunc(r + dr, c + dc, Math.Max(Math.Abs(dr), Math.Abs(dc)) != 1);
                }
            }

            // Timing patterns
            for (int i = 8; i < size - 8; i++)
            {
                if (!isFunction[6, i]) setFunc(6, i, i % 2 == 0);
                if (!isFunction[i, 6]) setFunc(i, 6, i % 2 == 0);
            }

            // Dark module
            setFunc(size - 8, 8, true);

            // Reserve format info areas
            for (int i = 0; i < 9; i++)
            {
                if (!isFunction[8, i]) isFunction[8, i] = true;
                if (!isFunction[i, 8]) isFunction[i, 8] = true;
            }
            for (int i = 0; i < 8; i++)
            {
                isFunction[8, size - 1 - i] = true;
                isFunction[size - 1 - i, 8] = true;
            }

            // Version info (V7+)
            if (spec.Version >= 7)
            {
                int rem = spec.Version;
                for (int i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >> 11) & 1) * 0x1F25);
                int verBits = (spec.Version << 12) | rem;
                for (int i = 0; i < 18; i++)
                {
                    bool bit = ((verBits >> i) & 1) == 1;
                    int a = size - 11 + (i % 3);
                    int b = i / 3;
                    setFunc(a, b, bit);
                    setFunc(b, a, bit);
                }
            }

            // Place data bits zig-zag
            int bitIdx = 0;
            for (int right = size - 1; right >= 1; right -= 2)
            {
                if (right == 6) right = 5;
                for (int vert = 0; vert < size; vert++)
                {
                    for (int j = 0; j < 2; j++)
                    {
                        int col = right - j;
                        bool upward = ((right + 1) & 2) == 0;
                        int row = upward ? (size - 1 - vert) : vert;
                        if (!isFunction[row, col] && bitIdx < finalBits.Count)
                        {
                            modules[row, col] = finalBits[bitIdx++] == 1;
                        }
                    }
                }
            }

            // Try masks 0..7 and pick lowest penalty
            int bestMask = 0;
            int bestPenalty = int.MaxValue;
            for (int mask = 0; mask < 8; mask++)
            {
                var cand = (bool[,])modules.Clone();
                ApplyMaskAndFormat(cand, isFunction, size, mask);
                int pen = ComputePenalty(cand, size);
                if (pen < bestPenalty)
                {
                    bestPenalty = pen;
                    bestMask = mask;
                }
            }

            ApplyMaskAndFormat(modules, isFunction, size, bestMask);
            return modules;
        }

        private static void ApplyMaskAndFormat(bool[,] m, bool[,] isFunc, int size, int mask)
        {
            for (int r = 0; r < size; r++)
            {
                for (int c = 0; c < size; c++)
                {
                    if (isFunc[r, c]) continue;
                    bool inv = false;
                    switch (mask)
                    {
                        case 0: inv = (r + c) % 2 == 0; break;
                        case 1: inv = r % 2 == 0; break;
                        case 2: inv = c % 3 == 0; break;
                        case 3: inv = (r + c) % 3 == 0; break;
                        case 4: inv = (r / 2 + c / 3) % 2 == 0; break;
                        case 5: inv = (r * c) % 2 + (r * c) % 3 == 0; break;
                        case 6: inv = ((r * c) % 2 + (r * c) % 3) % 2 == 0; break;
                        case 7: inv = ((r + c) % 2 + (r * c) % 3) % 2 == 0; break;
                    }
                    if (inv) m[r, c] = !m[r, c];
                }
            }

            // Format info: ECC L = 01
            int data = (1 << 3) | mask;
            int rem = data;
            for (int i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537);
            int fmt = ((data << 10) | rem) ^ 0x5412;

            for (int i = 0; i <= 5; i++) m[8, i] = ((fmt >> i) & 1) == 1;
            m[8, 7] = ((fmt >> 6) & 1) == 1;
            m[8, 8] = ((fmt >> 7) & 1) == 1;
            m[7, 8] = ((fmt >> 8) & 1) == 1;
            for (int i = 9; i < 15; i++) m[14 - i, 8] = ((fmt >> i) & 1) == 1;

            for (int i = 0; i < 8; i++) m[size - 1 - i, 8] = ((fmt >> i) & 1) == 1;
            for (int i = 8; i < 15; i++) m[8, size - 15 + i] = ((fmt >> i) & 1) == 1;
        }

        private static int ComputePenalty(bool[,] m, int size)
        {
            int pen = 0;
            // Rule 1: runs of >=5
            for (int r = 0; r < size; r++)
            {
                int run = 1;
                for (int c = 1; c < size; c++)
                {
                    if (m[r, c] == m[r, c - 1]) { run++; if (run == 5) pen += 3; else if (run > 5) pen += 1; }
                    else run = 1;
                }
            }
            for (int c = 0; c < size; c++)
            {
                int run = 1;
                for (int r = 1; r < size; r++)
                {
                    if (m[r, c] == m[r - 1, c]) { run++; if (run == 5) pen += 3; else if (run > 5) pen += 1; }
                    else run = 1;
                }
            }
            // Rule 2: 2x2 blocks
            for (int r = 0; r < size - 1; r++)
                for (int c = 0; c < size - 1; c++)
                    if (m[r, c] == m[r, c + 1] && m[r, c] == m[r + 1, c] && m[r, c] == m[r + 1, c + 1])
                        pen += 3;
            return pen;
        }
    }
}
