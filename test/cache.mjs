// Offline check of fetchHtml's single-flight and 100-URL LRU cache: no network.
// Run with: node test/cache.mjs
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';

let calls = 0;
let release = null;
let gate = null;

dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
https.request = (options, onResponse) => {
  calls++;
  const req = new EventEmitter();
  req.end = () => {
    (async () => {
      if (gate) await gate;
      const res = Readable.from([Buffer.from(`<html>${options.path}</html>`)]);
      res.statusCode = 200;
      res.headers = {};
      onResponse(res);
    })().catch((err) => req.emit('error', err));
  };
  return req;
};
const { fetchHtml } = await import('../lib/http.mjs');

// concurrent callers for one URL share a single fetch
gate = new Promise((resolve) => { release = resolve; });
const first = fetchHtml('/quote?t=AAPL');
const second = fetchHtml('/quote?t=AAPL');
await new Promise((resolve) => setImmediate(resolve)); // let the DNS step issue the one request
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
