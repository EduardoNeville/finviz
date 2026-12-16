// Shared fetch + HTML helpers for the Finviz stand-in.
// Every URL is built here from a fixed public origin and the allowlist mirrors
// finviz.com/robots.txt for `User-agent: *`: arbitrary /screener?* queries are
// disallowed, only the preset URLs below are permitted, plus the bare
// /screener/stocks page. Keep it that way. Each fetch resolves and pins the
// hostname IP per redirect hop so DNS cannot rebind to a private address.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

const UA = 'OpenoidFinviz/0.1 (+https://openoid.eduardoneville.com)';
const HOST = 'finviz.com';
const ACCEPT = 'text/html,application/xhtml+xml';
const MAX_BYTES = 8_000_000;
const MAX_REDIRECTS = 5;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

export class ToolError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

// finviz.com/robots.txt (2026-12-14) lists these exact preset screener URLs as
// Allow, while `Disallow: /screener?*` covers every custom filter URL.
export const PRESETS = {
  topgainers: { v: '340', s: 'ta_topgainers' },
  toplosers: { v: '340', s: 'ta_toplosers' },
  newhigh: { v: '340', s: 'ta_newhigh' },
  newlow: { v: '340', s: 'ta_newlow' },
  overbought: { v: '210', s: 'ta_overbought' },
  oversold: { v: '210', s: 'ta_oversold' },
  mostvolatile: { v: '320', s: 'ta_mostvolatile' },
  mostactive: { v: '320', s: 'ta_mostactive' },
  unusualvolume: { v: '320', s: 'ta_unusualvolume' },
  upgrades: { v: '340', s: 'n_upgrades' },
  downgrades: { v: '340', s: 'n_downgrades' },
  earningsbefore: { v: '340', s: 'n_earningsbefore' },
  earningsafter: { v: '340', s: 'n_earningsafter' },
  latestbuys: { v: '340', s: 'it_latestbuys' },
  latestsales: { v: '340', s: 'it_latestsales' },
  majornews: { v: '320', s: 'n_majornews' },
  ssr: { v: '340', s: 'f_ssr' },
  halted: { v: '340', s: 'f_halted' },
};

export const PRESET_NAMES = Object.keys(PRESETS);

export function screenerPath(preset) {
  const p = PRESETS[preset];
  if (!p) throw new ToolError('invalid_input', `unknown preset '${preset}'`, { supported: PRESET_NAMES });
  return `/screener?v=${p.v}&s=${p.s}`;
}

const TICKER = /^[A-Za-z][A-Za-z0-9.^-]{0,9}$/;

function allowed(u) {
  const path = u.pathname + u.search;
  if (/^\/(quote|stock)\?t=[A-Za-z0-9.^-]{1,10}$/.test(path)) return true;
  if (path === '/insidertrading') return true;
  if (path === '/groups?g=sector&v=140') return true;
  // Bare /screener/stocks is allowed (the robots rule is the query form
  // /screener/stocks?*). The slashless /screener 302s into that query form.
  if (path === '/screener/stocks') return true;
  const preset = Object.values(PRESETS).find((p) => path === `/screener?v=${p.v}&s=${p.s}` || path === `/screener/stocks?v=${p.v}&s=${p.s}`);
  return Boolean(preset);
}

function parseUrl(raw) {
  let u;
  try {
    u = new URL(raw, `https://${HOST}`);
  } catch {
    throw new ToolError('invalid_input', 'invalid URL');
  }
  if (u.protocol !== 'https:' || u.hostname !== HOST) throw new ToolError('blocked_path', `refusing to fetch ${u.href}`);
  if (!allowed(u)) throw new ToolError('blocked_path', `robots.txt disallows ${u.pathname}${u.search} for anonymous clients`);
  return u;
}

// ---------------------------------------------------------------- SSRF guard
function isPrivateIp(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (v !== 6) return false;
  const low = ip.toLowerCase();
  if (low === '::1' || low === '::') return true;
  if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) return true; // fe80::/10
  if (low.startsWith('fc') || low.startsWith('fd')) return true; // fc00::/7
  if (low.startsWith('ff')) return true; // multicast
  const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  // WHATWG URL normalises ::ffff:10.0.0.1 to ::ffff:a00:1.
  const mappedHex = low.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIp([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
  }
  return false;
}

// Resolve the hostname once per redirect hop and reject private targets; the
// connection then uses the pinned address so DNS cannot rebind under us.
async function resolvePinned(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  let addrs;
  if (literal) {
    addrs = [{ address: host, family: literal }];
  } else {
    try {
      addrs = await dns.lookup(host, { all: true });
    } catch (err) {
      throw new ToolError('fetch_failure', `DNS lookup failed for ${host}: ${err?.message ?? err}`);
    }
  }
  if (!addrs?.length) throw new ToolError('fetch_failure', `DNS lookup failed for ${host}`);
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new ToolError('blocked_path', `refusing to fetch private address ${a.address}`);
  }
  const first = addrs[0];
  return { url: u, host, address: first.address, family: first.family ?? isIP(first.address) };
}

function pinnedLookup(address, family) {
  return (hostname, options, callback) => {
    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

function requestOnce(target, { timeoutMs }) {
  const { url, host, address, family } = target;
  const isHttps = url.protocol === 'https:';
  const options = {
    protocol: url.protocol,
    hostname: host,
    port: url.port || (isHttps ? 443 : 80),
    path: url.pathname + url.search,
    method: 'GET',
    headers: { 'user-agent': UA, accept: ACCEPT, host: url.host },
    lookup: pinnedLookup(address, family),
    signal: AbortSignal.timeout(timeoutMs),
  };
  // SNI and certificate validation still match the original hostname, not the IP.
  if (isHttps && !isIP(host)) options.servername = host;
  const mod = isHttps ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(options, (res) => resolve({ statusCode: res.statusCode, headers: res.headers, res }));
    req.on('error', (err) => reject(err instanceof ToolError ? err : new ToolError('fetch_failure', `${err.name}: ${err.message}`)));
    req.end();
  });
}

function decoderFor(encoding) {
  const enc = String(encoding || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).pop();
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.createGunzip();
  if (enc === 'deflate') return zlib.createInflate();
  if (enc === 'br') return zlib.createBrotliDecompress();
  return null;
}

function readCapped(stream, maxBytes) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let settled = false;
    const chunks = [];
    stream.on('data', (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > maxBytes) {
        settled = true;
        reject(new ToolError('upstream_invalid', 'response too large'));
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    stream.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof ToolError ? err : new ToolError('fetch_failure', `${err.name}: ${err.message}`));
    });
  });
}

function discard(res) {
  res.on('error', () => {});
  res.destroy?.();
}

async function readBody(res, maxBytes) {
  const decoder = decoderFor(res.headers['content-encoding']);
  let stream = res;
  if (decoder) {
    res.on('error', (err) => decoder.destroy(err));
    res.pipe(decoder);
    stream = decoder;
  }
  try {
    return await readCapped(stream, maxBytes);
  } catch (err) {
    decoder?.destroy();
    res.destroy?.();
    throw err;
  }
}

// HTML pages are big, so cache at most 100 URLs (LRU by insertion order).
const MAX_CACHE_ENTRIES = 100;
const cache = new Map();
const inflight = new Map();

function cacheSet(url, entry) {
  cache.delete(url);
  cache.set(url, entry);
  if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
}

export async function fetchHtml(pathOrUrl, { ttlMs = 60_000, timeoutMs = 20_000 } = {}) {
  const url = parseUrl(pathOrUrl).href;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlMs) {
    cacheSet(url, hit); // refresh LRU position on a hit
    return hit.text;
  }
  // Single-flight: concurrent callers for the same URL share one fetch.
  if (inflight.has(url)) return inflight.get(url);

  const run = (async () => {
    const deadline = Date.now() + timeoutMs;
    let target = url;
    for (let hop = 0; ; hop += 1) {
      // parseUrl runs before every hop: a redirect may not leave the host or allowlist.
      const current = parseUrl(target);
      const pinned = await resolvePinned(current);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ToolError('fetch_failure', 'TimeoutError: request timed out');
      const { statusCode, headers, res } = await requestOnce(pinned, { timeoutMs: remaining });
      const location = headers.location;
      if (REDIRECT_CODES.has(statusCode) && location) {
        discard(res);
        if (hop >= MAX_REDIRECTS) throw new ToolError('fetch_failure', 'too many redirects');
        try {
          target = new URL(location, current).href;
        } catch (err) {
          throw new ToolError('fetch_failure', `invalid redirect location: ${err.message}`);
        }
        continue;
      }
      if (statusCode >= 400) {
        discard(res);
        const code = statusCode === 404 ? 'not_found' : statusCode === 429 ? 'rate_limited' : 'upstream_error';
        throw new ToolError(code, `finviz responded ${statusCode}`, { status: statusCode });
      }
      const text = await readBody(res, MAX_BYTES);
      cacheSet(url, { at: Date.now(), text });
      return text;
    }
  })();
  const shared = run.finally(() => { if (inflight.get(url) === shared) inflight.delete(url); });

  inflight.set(url, shared);
  return shared;
}

export function validTicker(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!TICKER.test(s)) throw new ToolError('invalid_input', `invalid ticker '${raw}'`);
  // Finviz names class shares with a dash (BRK-B); the dot form 404s.
  return s.replace(/\./g, '-');
}

// ------------------------------------------------------------------ text
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', copy: '(c)', reg: '(r)', trade: '(tm)' };
const safeChar = (code) => { try { return String.fromCodePoint(code); } catch { return ''; } };

export function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|td|th|table|thead|tbody|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export const text = (html) => htmlToText(html).replace(/\s+/g, ' ').trim();

// Parse a Finviz display number: "$1.23B", "-4.15%", "1,234", "-", "N/A".
// Returns null when the value is not a plain number, never a guess.
export function num(raw) {
  const s = String(raw ?? '').replace(/[$,%\s]/g, '');
  if (!s || s === '-' || /^n\/?a$/i.test(s)) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)([BMKT])?$/i);
  if (!m) return null;
  const mult = { B: 1e9, M: 1e6, K: 1e3, T: 1e12 }[m[2]?.toUpperCase()];
  return mult ? Number(m[1]) * mult : Number(m[1]);
}

export const attr = (html, name) => {
  const m = String(html).match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]) : null;
};

export function tableRows(html) {
  return [...String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
}

export function rowCells(row) {
  return [...String(row).matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => text(m[1]));
}
