import type { NextConfig } from 'next';

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim() || 'http://127.0.0.1:4100';
let configuredApiOrigin = 'http://127.0.0.1:4100';
try {
  configuredApiOrigin = new URL(configuredApiUrl).origin;
} catch {
  configuredApiOrigin = 'http://127.0.0.1:4100';
}

const isHttpsDeployment =
  process.env.NODE_ENV === 'production' && configuredApiOrigin.startsWith('https://');

function buildConnectSources(): string {
  const sources = new Set<string>(["'self'", configuredApiOrigin]);
  if (!isHttpsDeployment) {
    sources.add('http://127.0.0.1:4100');
    sources.add('http://localhost:4100');
  }
  return Array.from(sources).join(' ');
}

const cspDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: https://play-lh.googleusercontent.com https://lh3.googleusercontent.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "script-src 'self' 'unsafe-inline'",
  `connect-src ${buildConnectSources()}`,
];

if (isHttpsDeployment) {
  cspDirectives.push('upgrade-insecure-requests');
}

const securityHeaders = [
  { key: 'Content-Security-Policy', value: cspDirectives.join('; ') },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(isHttpsDeployment
    ? [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=31536000; includeSubDomains',
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  transpilePackages: ['@ess/shared'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
