// Offline SSRF guard checks for fetchHtml: DNS pinning, redirect revalidation,
// streaming size cap, decompression and status mapping. Run: node test/ssrf.mjs
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { fetchHtml } from '../lib/http.mjs';

let dnsCalls = 0;
let dnsHosts = [];
let requests = [];

function setDns(result) {
  dnsCalls = 0;
  dnsHosts = [];
  dns.lookup = async (host) => {
    dnsCalls++;
    dnsHosts.push(host);
    if (result instanceof Error) throw result;
    return result;
  };
}

function makeRes({ statusCode = 200, headers = {}, body = '', chunks } = {}) {
  const res = Readable.from(chunks ?? (body === '' ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(body)]));
  res.statusCode = statusCode;
  res.headers = headers;
  return res;
}

function setRequests(responder) {
  requests = [];
  https.request = (options, onResponse) => {
    requests.push(options);
    const spec = responder(options, requests.length - 1) || {};
    const req = new EventEmitter();
    let closed = false;
    options.signal?.addEventListener('abort', () => {
      if (closed) return;
      closed = true;
      req.emit('error', options.signal.reason);
    }, { once: true });
    req.end = () => {
      if (spec.hang) return;
      queueMicrotask(() => {
        if (closed) return;
        closed = true;
        if (spec.error) { req.emit('error', spec.error); return; }
        onResponse(makeRes(spec));
      });
    };
    return req;
  };
}

async function expectError(promise, code) {
  const err = await promise.then(
    () => { throw new Error(`expected ${code}, but the fetch succeeded`); },
    (e) => e,
  );
  assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
  return err;
}

// private, loopback, link-local, CGNAT, metadata, multicast: rejected before any request
const PRIVATE_IPS = [
  '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254',
  '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd00::1', 'fe80::1', 'ff02::1',
];
for (const [i, address] of PRIVATE_IPS.entries()) {
  setDns([{ address, family: address.includes(':') ? 6 : 4 }]);
  setRequests(() => ({ statusCode: 200, headers: {}, body: 'should not reach' }));
  await expectError(fetchHtml(`/quote?t=P${i}`, { ttlMs: 0 }), 'blocked_path');
  assert.equal(requests.length, 0, `no request issued for private address ${address}`);
}

// IPv4-mapped IPv6 in dotted and WHATWG hex forms
for (const [i, address] of ['::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a00:1'].entries()) {
  setDns([{ address, family: 6 }]);
  setRequests(() => ({ statusCode: 200, headers: {}, body: 'should not reach' }));
  await expectError(fetchHtml(`/quote?t=M${i}`, { ttlMs: 0 }), 'blocked_path');
  assert.equal(requests.length, 0, `no request issued for mapped address ${address}`);
}

// DNS failure maps to fetch_failure, not a new error code
setDns(new Error('ENOTFOUND finviz.com'));
setRequests(() => ({ statusCode: 200, headers: {}, body: 'should not reach' }));
await expectError(fetchHtml('/quote?t=DNSF', { ttlMs: 0 }), 'fetch_failure');
assert.equal(requests.length, 0, 'no request issued when DNS fails');

// DNS resolves once and the pinned custom lookup returns the validated public IP
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests(() => ({ statusCode: 200, headers: { 'content-type': 'text/html' }, body: '<html>pinned</html>' }));
assert.equal(await fetchHtml('/quote?t=PIN', { ttlMs: 0 }), '<html>pinned</html>');
assert.equal(dnsCalls, 1, 'hostname resolved exactly once');
assert.deepEqual(dnsHosts, ['finviz.com']);
assert.equal(requests.length, 1);
const pinnedReq = requests[0];
assert.equal(pinnedReq.hostname, 'finviz.com');
assert.equal(pinnedReq.headers.host, 'finviz.com', 'original Host header preserved');
assert.equal(pinnedReq.servername, 'finviz.com', 'TLS servername preserved');
const pinnedOne = await new Promise((resolve, reject) => {
  pinnedReq.lookup('finviz.com', {}, (err, address, family) => (err ? reject(err) : resolve({ address, family })));
});
assert.deepEqual(pinnedOne, { address: '93.184.216.34', family: 4 });
const pinnedAll = await new Promise((resolve, reject) => {
  pinnedReq.lookup('finviz.com', { all: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)));
});
assert.deepEqual(pinnedAll, [{ address: '93.184.216.34', family: 4 }]);
assert.equal(dnsCalls, 1, 'pinned lookup never re-resolves DNS');

// off-host redirect target is rejected without being requested
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests((options, i) => (i === 0
  ? { statusCode: 302, headers: { location: 'https://evil.example/quote?t=OFF' } }
  : { statusCode: 200, headers: {}, body: 'should not reach' }));
await expectError(fetchHtml('/quote?t=OFF', { ttlMs: 0 }), 'blocked_path');
assert.equal(requests.length, 1, 'off-host redirect target is never requested');
assert.equal(dnsCalls, 1, 'off-host target is rejected before DNS');

// disallowed path redirect target is rejected without being requested
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests((options, i) => (i === 0
  ? { statusCode: 302, headers: { location: '/export' } }
  : { statusCode: 200, headers: {}, body: 'should not reach' }));
await expectError(fetchHtml('/quote?t=NOPE', { ttlMs: 0 }), 'blocked_path');
assert.equal(requests.length, 1, 'disallowed redirect target is never requested');

// allowed redirect target is re-validated and pinned on the new hop
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests((options, i) => (i === 0
  ? { statusCode: 302, headers: { location: '/insidertrading' } }
  : { statusCode: 200, headers: {}, body: '<html>redirect ok</html>' }));
assert.equal(await fetchHtml('/quote?t=RED', { ttlMs: 0 }), '<html>redirect ok</html>');
assert.equal(requests.length, 2);
assert.deepEqual(requests.map((r) => r.path), ['/quote?t=RED', '/insidertrading']);
assert.equal(dnsCalls, 2, 'hostname resolved again on the redirect hop');
assert.ok(requests.every((r) => r.hostname === 'finviz.com' && r.servername === 'finviz.com' && typeof r.lookup === 'function'));

// five redirects are followed; a sixth is rejected
setDns([{ address: '93.184.216.34', family: 4 }]);
let redirects = 0;
setRequests((options, i) => {
  if (i < 5) {
    redirects++;
    return { statusCode: 302, headers: { location: `/quote?t=H${redirects}` } };
  }
  return { statusCode: 200, headers: {}, body: '<html>final</html>' };
});
assert.equal(await fetchHtml('/quote?t=H0', { ttlMs: 0 }), '<html>final</html>');
assert.equal(requests.length, 6, 'initial request plus five redirect hops');
assert.equal(dnsCalls, 6, 'each hop resolved once');

setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests(() => ({ statusCode: 302, headers: { location: '/quote?t=LOOP' } }));
const tooMany = await expectError(fetchHtml('/quote?t=LOOP', { ttlMs: 0 }), 'fetch_failure');
assert.match(tooMany.message, /redirect/i);
assert.equal(requests.length, 6, 'sixth redirect is rejected after five follows');

// streaming size cap is 8_000_000 decoded bytes
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests(() => ({ statusCode: 200, headers: {}, chunks: [Buffer.alloc(4_000_000, 0x61), Buffer.alloc(4_000_001, 0x62)] }));
const tooBig = await expectError(fetchHtml('/quote?t=BIG', { ttlMs: 0 }), 'upstream_invalid');
assert.match(tooBig.message, /too large/i);

setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests(() => ({ statusCode: 200, headers: {}, body: Buffer.alloc(8_000_000, 0x61) }));
assert.equal((await fetchHtml('/quote?t=MAX', { ttlMs: 0 })).length, 8_000_000, 'exactly 8 MB is accepted');

// gzip, deflate and br bodies are decoded
for (const [i, [encoding, compress]] of [['gzip', zlib.gzipSync], ['deflate', zlib.deflateSync], ['br', zlib.brotliCompressSync]].entries()) {
  const html = `<html>${encoding} ok</html>`;
  setDns([{ address: '93.184.216.34', family: 4 }]);
  setRequests(() => ({ statusCode: 200, headers: { 'content-encoding': encoding }, body: compress(html) }));
  assert.equal(await fetchHtml(`/quote?t=E${i}`, { ttlMs: 0 }), html, `${encoding} body decoded`);
}

// HTTP status mapping
for (const [i, [status, code]] of [[404, 'not_found'], [429, 'rate_limited'], [500, 'upstream_error'], [403, 'upstream_error']].entries()) {
  setDns([{ address: '93.184.216.34', family: 4 }]);
  setRequests(() => ({ statusCode: status, headers: {}, body: 'error body' }));
  await expectError(fetchHtml(`/quote?t=S${i}`, { ttlMs: 0 }), code);
}

// timeout maps to fetch_failure
setDns([{ address: '93.184.216.34', family: 4 }]);
setRequests(() => ({ hang: true }));
// AbortSignal.timeout uses an unref'd timer; a real socket refs the loop, our fake one does not.
const keepAlive = setTimeout(() => {}, 1000);
const timedOut = await expectError(fetchHtml('/quote?t=SLOW', { ttlMs: 0, timeoutMs: 25 }), 'fetch_failure');
clearTimeout(keepAlive);
assert.match(timedOut.message, /TimeoutError|timed out/i);

console.log('ssrf ok');
