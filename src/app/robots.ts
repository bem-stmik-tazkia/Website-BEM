import { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = 'https://bem.stmik.tazkia.ac.id';

  const disallowList = [
    '/api/',
    '/admin/',
    '/*/admin/',
    '/dashboard/',
    '/*/dashboard/',
    '/profil',
    '/*/profil',
    '/auth/',
    '/*/auth/',
    '/login',
    '/masuk',
    '/*/masuk',
    '/maintenance',
    '/*/maintenance',
    '/storage/pendaftaran/',
    '/storage/certificates/',
    '/storage/avatars/',
    '/storage/public_images/pendaftaran/',
    '/storage/public_images/certificates/',
    '/storage/public_images/avatars/',
    '/storage/*/pendaftaran/',
    '/storage/*/certificates/',
    '/storage/*/avatars/',
    '/storage/v1/object/public/public_images/pendaftaran/',
    '/storage/v1/object/public/public_images/certificates/',
    '/storage/v1/object/public/public_images/avatars/',
    '/*?*preview=*',
    '/*?*next=*',
    '/*?*code=*',
    '/*?*token=*',
    '/*?*q=*',
  ];

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: disallowList,
      },
      {
        userAgent: 'Googlebot',
        allow: [
          '/',
          '/berita/',
          '/*/berita/',
          '/artikel/',
          '/*/artikel/',
          '/agenda/',
          '/*/agenda/',
          '/kabinet',
          '/*/kabinet',
          '/dokumentasi',
          '/*/dokumentasi',
          '/sertifikat',
          '/*/sertifikat',
          '/tools/',
          '/*/tools/',
        ],
        disallow: disallowList,
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
