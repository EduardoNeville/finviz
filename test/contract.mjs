// Offline HTTP contract check: boots server.mjs on an ephemeral port, no network.
// Run with: node test/contract.mjs
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { ENDPOINTS } from '../handler.mjs';

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const call = async (path, options) => {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(5000), ...options });
  const text = await res.text();
  return { status: res.status, type: res.headers.get('content-type') ?? '', json: JSON.parse(text) };
};

const run = (body, raw = false) =>
  call('/v1/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: raw ? body : JSON.stringify(body),
  });

const assertError = (r, status, code) => {
  assert.equal(r.status, status);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.error?.code, code);
  assert.equal(typeof r.json.error?.message, 'string');
  assert.ok(r.json.error.message.length > 0);
};

try {
  const health = await call('/health');
  assert.equal(health.status, 200);
  assert.ok(health.type.startsWith('application/json'));
  assert.deepEqual(health.json, { ok: true, provider: 'finviz', endpoints: 5 });

  const spec = await call('/openapi.json');
  assert.equal(spec.status, 200);
  assert.ok(spec.type.startsWith('application/json'));
  assert.equal(spec.json.openapi, '3.1.0');
  const op = spec.json.paths?.['/v1/run']?.post;
  assert.ok(op, 'POST /v1/run exists');
  assert.deepEqual(op.requestBody.content['application/json'].schema.properties.endpoint.enum, ENDPOINTS.map((e) => e.id));
  const xEndpoints = spec.json['x-endpoints'];
  assert.equal(xEndpoints.length, 5);
  assert.deepEqual(xEndpoints.map((e) => e.id), ENDPOINTS.map((e) => e.id));
  for (const e of xEndpoints) {
    assert.equal(e.input.type, 'object', `${e.id} input is object`);
    assert.equal(e.input.additionalProperties, false, `${e.id} input is closed`);
  }
  const byId = Object.fromEntries(xEndpoints.map((e) => [e.id, e]));
  assert.ok(byId['finviz--~get_stock_news_sentiment'].input.required.includes('ticker'));
  assert.ok(byId['finviz--~get_ticker_sectors_with_performance'].input.required.includes('tickers'));
  for (const status of ['200', '400', '404', '405', '413', '422', '500']) {
    assert.ok(op.responses?.[status], `openapi documents ${status}`);
  }

  assertError(await run({ endpoint: 'finviz--~nope', input: {} }), 404, 'unknown_endpoint');
  assertError(await call('/v1/run'), 405, 'method_not_allowed');
  assertError(await call('/unknown-route'), 404, 'not_found');
  assertError(await run('{not json', true), 400, 'invalid_json');
  assertError(await run('[]', true), 400, 'invalid_json');
  assertError(await run({ endpoint: 'finviz--~get_insider_trading', input: [] }), 400, 'invalid_json');

  const huge = await run({ endpoint: 'finviz--~get_stock_news_sentiment', input: { ticker: 'A'.repeat(1024 * 1024) } });
  assertError(huge, 413, 'payload_too_large');

  assertError(await run({ endpoint: 'finviz--~get_stock_news_sentiment', input: { ticker: 'bad ticker!' } }), 422, 'invalid_input');
  assertError(await run({ endpoint: 'finviz--~get_screener_results', input: { filters: 'fa_peg_u1' } }), 422, 'unsupported_filter');
  assertError(await run({ endpoint: 'finviz--~get_market_movers', input: { mover_type: 'bogus' } }), 422, 'invalid_input');
  assertError(await run({ endpoint: 'finviz--~get_ticker_sectors_with_performance', input: { tickers: '' } }), 422, 'invalid_input');

  console.log('contract ok');
} finally {
  server.close();
  server.closeAllConnections();
}
