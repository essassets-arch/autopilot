using System;
using System.Numerics;
using System.Security.Cryptography;

namespace ESS.PublisherSDK.Security
{
    /// <summary>
    /// Pure C# RFC 8032 Ed25519 signature verifier with zero third-party native dependencies.
    /// Compatible with Unity 6 (Mono & IL2CPP) and standard .NET runtimes.
    /// </summary>
    public static class Ed25519Verifier
    {
        // Field prime p = 2^255 - 19
        private static readonly BigInteger P = (BigInteger.One << 255) - 19;

        // Curve group order L = 2^252 + 27742317777372353535851937790883648493
        private static readonly BigInteger L =
            (BigInteger.One << 252) + BigInteger.Parse("27742317777372353535851937790883648493");

        // d = -121665 * inv(121666) mod p
        private static readonly BigInteger D =
            Mod(-121665 * ModInverse(121666, P), P);

        // sqrt(-1) = 2^((p-1)/4) mod p
        private static readonly BigInteger SqrtM1 =
            BigInteger.ModPow(2, (P - 1) / 4, P);

        private static readonly EdwardsPoint BasePoint = InitializeBasePoint();

        private readonly struct EdwardsPoint
        {
            public readonly BigInteger X;
            public readonly BigInteger Y;
            public readonly BigInteger Z;
            public readonly BigInteger T;

            public EdwardsPoint(BigInteger x, BigInteger y, BigInteger z, BigInteger t)
            {
                X = x;
                Y = y;
                Z = z;
                T = t;
            }

            public static readonly EdwardsPoint Identity =
                new EdwardsPoint(BigInteger.Zero, BigInteger.One, BigInteger.One, BigInteger.Zero);
        }

        private static EdwardsPoint InitializeBasePoint()
        {
            // By = 4 * inv(5) mod p; recover positive (even) x coordinate
            BigInteger by = Mod(4 * ModInverse(5, P), P);
            BigInteger bx = RecoverX(by, 0) ?? throw new InvalidOperationException("Invalid Ed25519 base point.");
            return new EdwardsPoint(bx, by, BigInteger.One, Mod(bx * by, P));
        }

        public static bool Verify(byte[] message, string signatureBase64, string publicKeyRawBase64)
        {
            if (message == null || string.IsNullOrWhiteSpace(signatureBase64) || string.IsNullOrWhiteSpace(publicKeyRawBase64))
            {
                return false;
            }

            byte[] signature;
            byte[] publicKey;
            try
            {
                signature = Convert.FromBase64String(signatureBase64.Trim());
                publicKey = Convert.FromBase64String(publicKeyRawBase64.Trim());
            }
            catch (FormatException)
            {
                return false;
            }

            return Verify(message, signature, publicKey);
        }

        public static bool Verify(byte[] message, byte[] signature, byte[] publicKey)
        {
            if (message == null || signature == null || publicKey == null)
            {
                return false;
            }
            if (signature.Length != 64 || publicKey.Length != 32)
            {
                return false;
            }

            EdwardsPoint? decodedA = DecodePoint(publicKey);
            if (!decodedA.HasValue)
            {
                return false;
            }

            byte[] rBytes = new byte[32];
            byte[] sBytes = new byte[32];
            Buffer.BlockCopy(signature, 0, rBytes, 0, 32);
            Buffer.BlockCopy(signature, 32, sBytes, 0, 32);

            EdwardsPoint? decodedR = DecodePoint(rBytes);
            if (!decodedR.HasValue)
            {
                return false;
            }

            BigInteger s = FromLittleEndianUnsigned(sBytes);
            if (s >= L)
            {
                return false;
            }

            byte[] hashInput = new byte[64 + message.Length];
            Buffer.BlockCopy(rBytes, 0, hashInput, 0, 32);
            Buffer.BlockCopy(publicKey, 0, hashInput, 32, 32);
            Buffer.BlockCopy(message, 0, hashInput, 64, message.Length);

            byte[] hDigest;
            using (var sha512 = SHA512.Create())
            {
                hDigest = sha512.ComputeHash(hashInput);
            }

            BigInteger h = FromLittleEndianUnsigned(hDigest) % L;

            EdwardsPoint lhs = ScalarMultiply(BasePoint, s);
            EdwardsPoint rhs = PointAdd(decodedR.Value, ScalarMultiply(decodedA.Value, h));

            return PointsEqual(lhs, rhs);
        }

        private static EdwardsPoint? DecodePoint(byte[] encoded)
        {
            byte[] copy = new byte[32];
            Buffer.BlockCopy(encoded, 0, copy, 0, 32);
            int sign = (copy[31] & 0x80) >> 7;
            copy[31] &= 0x7F;

            BigInteger y = FromLittleEndianUnsigned(copy);
            if (y >= P)
            {
                return null;
            }

            BigInteger? x = RecoverX(y, sign);
            if (!x.HasValue)
            {
                return null;
            }

            return new EdwardsPoint(x.Value, y, BigInteger.One, Mod(x.Value * y, P));
        }

        private static BigInteger? RecoverX(BigInteger y, int sign)
        {
            BigInteger y2 = Mod(y * y, P);
            BigInteger u = Mod(y2 - 1, P);
            BigInteger v = Mod(D * y2 + 1, P);

            BigInteger v3 = Mod(v * v * v, P);
            BigInteger v7 = Mod(v3 * v3 * v, P);
            BigInteger uv7 = Mod(u * v7, P);
            BigInteger x = Mod(u * v3 * BigInteger.ModPow(uv7, (P - 5) / 8, P), P);

            BigInteger vx2 = Mod(v * x * x, P);
            if (vx2 != u)
            {
                if (vx2 == Mod(-u, P))
                {
                    x = Mod(x * SqrtM1, P);
                }
                else
                {
                    return null;
                }
            }

            if (x.IsZero && sign == 1)
            {
                return null;
            }

            if ((int)(x & BigInteger.One) != sign)
            {
                x = Mod(P - x, P);
            }

            return x;
        }

        private static EdwardsPoint PointAdd(EdwardsPoint p, EdwardsPoint q)
        {
            BigInteger a = Mod((p.Y - p.X) * (q.Y - q.X), P);
            BigInteger b = Mod((p.Y + p.X) * (q.Y + q.X), P);
            BigInteger c = Mod(2 * D * p.T * q.T, P);
            BigInteger d = Mod(2 * p.Z * q.Z, P);
            BigInteger e = Mod(b - a, P);
            BigInteger f = Mod(d - c, P);
            BigInteger g = Mod(d + c, P);
            BigInteger h = Mod(b + a, P);

            return new EdwardsPoint(
                Mod(e * f, P),
                Mod(g * h, P),
                Mod(f * g, P),
                Mod(e * h, P));
        }

        private static EdwardsPoint ScalarMultiply(EdwardsPoint point, BigInteger scalar)
        {
            EdwardsPoint result = EdwardsPoint.Identity;
            EdwardsPoint addend = point;
            BigInteger k = scalar;

            while (k > BigInteger.Zero)
            {
                if ((k & BigInteger.One) == BigInteger.One)
                {
                    result = PointAdd(result, addend);
                }
                addend = PointAdd(addend, addend);
                k >>= 1;
            }

            return result;
        }

        private static bool PointsEqual(EdwardsPoint p, EdwardsPoint q)
        {
            BigInteger x1 = Mod(p.X * q.Z, P);
            BigInteger x2 = Mod(q.X * p.Z, P);
            BigInteger y1 = Mod(p.Y * q.Z, P);
            BigInteger y2 = Mod(q.Y * p.Z, P);
            return x1 == x2 && y1 == y2;
        }

        private static BigInteger FromLittleEndianUnsigned(byte[] littleEndian)
        {
            byte[] padded = new byte[littleEndian.Length + 1];
            Buffer.BlockCopy(littleEndian, 0, padded, 0, littleEndian.Length);
            return new BigInteger(padded);
        }

        private static BigInteger Mod(BigInteger a, BigInteger m)
        {
            BigInteger r = a % m;
            return r < 0 ? r + m : r;
        }

        private static BigInteger ModInverse(BigInteger a, BigInteger m)
        {
            return BigInteger.ModPow(Mod(a, m), m - 2, m);
        }
    }
}
