import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from "next";

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const isDev = process.env.NODE_ENV === 'development';

const rawSupabaseUrl = (
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://dfeokmrfwgrufruieunh.supabase.co'
).replace(/\/+$/, '');

const storagePublicBaseUrl = (
  process.env.NEXT_PUBLIC_STORAGE_PUBLIC_BASE_URL ||
  process.env.STORAGE_PUBLIC_BASE_URL ||
  `${rawSupabaseUrl}/storage/v1/object/public`
).replace(/\/+$/, '');

function tryParseHostname(urlStr: string): string | null {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function tryParseOrigin(urlStr: string): string | null {
  try {
    return new URL(urlStr).origin;
  } catch {
    return null;
  }
}

const supabaseHost = tryParseHostname(rawSupabaseUrl);
const storagePublicHost = tryParseHostname(storagePublicBaseUrl);
const storagePublicOrigin = tryParseOrigin(storagePublicBaseUrl);

const extraCspOrigin =
  storagePublicOrigin && !storagePublicOrigin.endsWith('.supabase.co')
    ? ` ${storagePublicOrigin}`
    : '';

const ContentSecurityPolicy = `
  default-src 'self';
  script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline' https://challenges.cloudflare.com https://va.vercel-scripts.com https://cdn.jsdelivr.net https://unpkg.com blob:;
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  img-src 'self' data: blob: https:;
  font-src 'self' https://fonts.gstatic.com data:;
  connect-src 'self' https://*.supabase.co wss://*.supabase.co${extraCspOrigin} https://challenges.cloudflare.com https://date.nager.at https://translate.googleapis.com https://lottie.host https://va.vercel-scripts.com https://cdn.jsdelivr.net https://unpkg.com blob: data: ${isDev ? 'ws: http: localhost:*' : ''};
  media-src 'self' blob: data: https://*.supabase.co${extraCspOrigin} https://drive.google.com;
  frame-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://drive.google.com https://docs.google.com https://www.instagram.com;
  worker-src 'self' blob:;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'self';
`.replace(/\s{2,}/g, ' ').trim();

const securityHeaders = [
  {
    key: 'X-DNS-Prefetch-Control',
    value: 'on',
  },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'X-XSS-Protection',
    value: '1; mode=block',
  },
  {
    key: 'X-Frame-Options',
    value: 'SAMEORIGIN',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(), geolocation=(), browsing-topics=()',
  },
  {
    key: 'Content-Security-Policy',
    value: ContentSecurityPolicy,
  },
];

const nextConfig: NextConfig = {
  // Matikan header 'X-Powered-By: Next.js' untuk mencegah Information Disclosure
  poweredByHeader: false,
  async redirects() {
    return [
      {
        source: '/volunteer',
        destination: '/agenda?tab=volunteer',
        permanent: true,
      },
      {
        source: '/:locale(en|id|ar|ja|fr)/volunteer',
        destination: '/:locale/agenda?tab=volunteer',
        permanent: true,
      },
      {
        source: '/volunteer/:id',
        destination: '/agenda?tab=volunteer',
        permanent: true,
      },
      {
        source: '/:locale(en|id|ar|ja|fr)/volunteer/:id',
        destination: '/:locale/agenda?tab=volunteer',
        permanent: true,
      },
      {
        source: '/publikasi/dokumentasi',
        destination: '/dokumentasi',
        permanent: true,
      },
      {
        source: '/:locale(en|id|ar|ja|fr)/publikasi/dokumentasi',
        destination: '/:locale/dokumentasi',
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        // Masking URL storage agar disajikan via domain sendiri (/storage/public_images/...)
        source: '/storage/:path*',
        destination: `${storagePublicBaseUrl}/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // Cache Supabase storage assets aggressively — URLs are content-addressed
        source: '/storage/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // Cegah file pendaftaran peserta & berkas sertifikat terindeks di Google Search / Google Images
        source: '/storage/:bucket/pendaftaran/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'private, no-store',
          },
        ],
      },
      {
        source: '/storage/pendaftaran/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'private, no-store',
          },
        ],
      },
      {
        source: '/storage/:bucket/certificates/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'private, no-store',
          },
        ],
      },
      {
        source: '/storage/certificates/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'private, no-store',
          },
        ],
      },
      {
        // Foto profil pengguna tetap di-cache ringan untuk browser, namun tidak diindeks Google Images
        source: '/storage/:bucket/avatars/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
        ],
      },
      {
        source: '/storage/avatars/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
        ],
      },
      ...[
        '/api/:path*',
        '/admin/:path*',
        '/:locale(en|id|ar|ja|fr)/admin/:path*',
        '/dashboard/:path*',
        '/:locale(en|id|ar|ja|fr)/dashboard/:path*',
        '/profil',
        '/:locale(en|id|ar|ja|fr)/profil',
        '/login',
        '/masuk',
        '/:locale(en|id|ar|ja|fr)/masuk',
        '/auth/:path*',
        '/agenda/:id/apply',
        '/:locale(en|id|ar|ja|fr)/agenda/:id/apply',
        '/sertifikat/:code',
        '/:locale(en|id|ar|ja|fr)/sertifikat/:code',
      ].map((source) => ({
        source,
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
        ],
      })),
    ];
  },
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [40, 75, 90],
    remotePatterns: Array.from(
      new Set(
        [
          "picsum.photos",
          "images.unsplash.com",
          "dfeokmrfwgrufruieunh.supabase.co",
          "lh3.googleusercontent.com",
          supabaseHost,
          storagePublicHost,
        ].filter((h): h is string => Boolean(h))
      )
    ).map((hostname) => ({
      protocol: "https" as const,
      hostname,
    })),
  },
};

export default withNextIntl(nextConfig);
