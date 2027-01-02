// SEC-03 a SEC-06 (SRS 11, "Cabeceras de seguridad HTTP"): el frontend se sirve por Cloudflare
// (public/_headers) o por la imagen con nginx (nginx.conf). Las dos capas declaran las mismas cabeceras
// y la misma política CSP: si una cambia sin la otra, esta prueba falla.
async function readText(path: string): Promise<string> {
  const fs = (await import('node:' + 'fs')) as unknown as {
    readFileSync(path: string, encoding: 'utf8'): string;
  };
  return fs.readFileSync(path, 'utf8');
}

async function edgeHeaders(): Promise<Map<string, string>> {
  // The first block of _headers, «/*», applies to every static file.
  const block = (await readText('public/_headers')).split(/\r?\n\r?\n/)[0] ?? '';
  const found = block.matchAll(/^ {2}([\w-]+): (.*?)\r?$/gm);
  return new Map([...found].map((m): [string, string] => [m[1] ?? '', m[2] ?? '']));
}

async function nginxHeaders(): Promise<Map<string, string>> {
  const found = (await readText('nginx.conf')).matchAll(/add_header\s+(\S+)\s+"(.*)"\s+always;/g);
  return new Map([...found].map((m): [string, string] => [m[1] ?? '', m[2] ?? '']));
}

const COMMON = [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Content-Security-Policy',
];

describe('cabeceras de seguridad del frontend (SEC-03 a SEC-06)', () => {
  it('Cloudflare declara HSTS, nosniff, DENY y una CSP sin scripts inseguros', async () => {
    const headers = await edgeHeaders();

    expect(headers.get('Strict-Transport-Security')).toMatch(/^max-age=\d{7,}$/);
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    const csp = headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it.each([
    ['Cloudflare', edgeHeaders],
    ['nginx', nginxHeaders],
  ] as const)(
    '%s only permits external images from the private R2 voucher prefix (TAR-368)',
    async (_, read) => {
      const headers = await read();
      const directives = Object.fromEntries(
        (headers.get('Content-Security-Policy') ?? '')
          .split(';')
          .map((part) => part.trim().split(/\s+/))
          .filter(([name]) => name)
          .map(([name, ...sources]) => [name ?? '', sources] as const),
      );

      expect(directives).toEqual({
        'default-src': ["'self'"],
        'script-src': ["'self'", "'sha256-LMY6wYoFV9I4wWzxaq1N/dTpl4iurQktw706UCHK3vM='"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': [
          "'self'",
          'data:',
          'https://4ca6efbd39f625307579e00c4720ecc9.r2.cloudflarestorage.com/quipu-files/vouchers/',
        ],
        'font-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      });
    },
  );

  it.each(COMMON)('nginx y Cloudflare declaran %s con el mismo valor', async (key) => {
    const [edge, nginx] = await Promise.all([edgeHeaders(), nginxHeaders()]);

    expect(edge.get(key)).toBeDefined();
    expect(nginx.get(key)).toBe(edge.get(key));
  });
});
