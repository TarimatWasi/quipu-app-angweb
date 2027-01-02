import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import edge from '../worker/edge.mjs';

const ENV = { BFF_ORIGIN: 'https://api.example', EDGE_SHARED_SECRET: 's'.repeat(32) };
const realFetch = globalThis.fetch;
let sent;
globalThis.fetch = async (request) => {
  sent = request;
  return new Response('ok');
};
afterEach(() => (sent = undefined));
test.after(() => (globalThis.fetch = realFetch));

test('/bff goes to the backend with path, query, method and body, and does not follow redirects', async () => {
  await edge.fetch(
    new Request('https://quipu.example/bff/payments?month=1', { method: 'POST', body: 'x' }),
    ENV,
  );
  assert.equal(sent.url, 'https://api.example/bff/payments?month=1');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.redirect, 'manual');
  assert.equal(await sent.text(), 'x');
});

test('the visitor cannot choose the secret or its address', async () => {
  await edge.fetch(
    new Request('https://quipu.example/bff/x', {
      headers: {
        'X-Quipu-Edge-Secret': 'forged',
        'X-Quipu-Client-IP': '192.0.2.1',
        'X-Vercel-Forwarded-For': '192.0.2.2',
        'CF-Connecting-IP': '203.0.113.7',
      },
    }),
    ENV,
  );
  assert.equal(sent.headers.get('X-Quipu-Edge-Secret'), ENV.EDGE_SHARED_SECRET);
  assert.equal(sent.headers.get('X-Quipu-Client-IP'), '203.0.113.7');
  assert.equal(sent.headers.get('X-Vercel-Forwarded-For'), null);
});

test('a path cannot move the request to another host', async () => {
  // run_worker_first only sends /bff here; the secret must not leave even so.
  await edge.fetch(new Request('https://quipu.example//evil.example/bff'), ENV);
  assert.equal(new URL(sent.url).host, 'api.example');
});

test('without the backend or the secret it fails closed', async () => {
  for (const env of [{ BFF_ORIGIN: ENV.BFF_ORIGIN }, { EDGE_SHARED_SECRET: 's' }]) {
    const response = await edge.fetch(new Request('https://quipu.example/bff/x'), env);
    assert.equal(response.status, 503);
  }
  assert.equal(sent, undefined);
});

test('_headers carries the same security headers as vercel.json', () => {
  const { routes } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  for (const [name, value] of Object.entries(routes[0].headers)) {
    assert.ok(headers.includes(`  ${name}: ${value}\n`), name);
  }
});
