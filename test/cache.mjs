// Offline check of fetchHtml's single-flight and 100-URL LRU cache: no network.
// Run with: node test/cache.mjs
import assert from 'node:assert/strict';

let calls = 0;
let release = null;
let gate = null;
globalThis.fetch = async (url) => {
  calls++;
  if (gate) await gate;
  return new Response(`<html>${url}</html>`, { status: 200 });
};
const { fetchHtml } = await import('../lib/http.mjs');

// concurrent callers for one URL share a single fetch
gate = new Promise((resolve) => { release = resolve; });
const first = fetchHtml('/quote?t=AAPL');
const second = fetchHtml('/quote?t=AAPL');
assert.equal(calls, 1, 'concurrent calls share one fetch');
gate = null;
release();
const [a, b] = await Promise.all([first, second]);
assert.equal(a, b);
assert.equal(calls, 1, 'no extra fetch after the shared one resolves');

// 101 distinct URLs: the oldest is evicted and refetched, the newest hits the cache
for (let i = 0; i < 101; i++) await fetchHtml(`/quote?t=T${i}`);
const afterFill = calls;
await fetchHtml('/quote?t=T100');
assert.equal(calls, afterFill, 'most recent URL is cached');
await fetchHtml('/quote?t=AAPL');
assert.equal(calls, afterFill + 1, 'oldest URL was evicted');

console.log('cache ok');
