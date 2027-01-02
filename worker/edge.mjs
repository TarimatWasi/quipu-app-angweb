/**
 * TAR-390: the edge of Quipu on Cloudflare. Static files are served by Workers assets; this script
 * only runs for /bff/* (see wrangler.jsonc) and forwards it to the backend, same origin for the
 * browser, so cookies, CSRF and passkeys work as before.
 */
export default {
  async fetch(request, env) {
    // Without its configuration it fails closed: never a request without the secret of the edge.
    if (!env.BFF_ORIGIN || !env.EDGE_SHARED_SECRET) {
      return Response.json(
        { code: 'SERVICE_UNAVAILABLE', message: 'Servicio no disponible' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const url = new URL(request.url);
    // Assigned, not resolved: a path like //other.host would otherwise change the destination.
    const target = new URL(env.BFF_ORIGIN);
    target.pathname = url.pathname;
    target.search = url.search;
    const headers = new Headers(request.headers);
    // `set` and `delete` replace whatever the visitor sent: the backend trusts these with the secret.
    headers.set('X-Quipu-Edge-Secret', env.EDGE_SHARED_SECRET);
    headers.delete('X-Vercel-Forwarded-For');
    headers.delete('X-Quipu-Client-IP');
    const address = request.headers.get('CF-Connecting-IP');
    if (address) {
      headers.set('X-Quipu-Client-IP', address);
    }
    // The body streams both ways (voucher uploads, SSE). Redirects go back to the browser.
    return fetch(new Request(target, new Request(request, { headers, redirect: 'manual' })));
  },
};
