// Shared fetch + HTML helpers for the Finviz stand-in.
// Every URL is built here from a fixed public origin, so there is no
// user-supplied URL to SSRF-guard. The allowlist mirrors finviz.com/robots.txt
// for `User-agent: *`: arbitrary /screener?* queries are disallowed, only the
// preset URLs below are permitted, plus the bare /screener/stocks page. Keep
// it that way.
const UA = 'OpenoidFinviz/0.1 (+https://openoid.eduardoneville.com)';
const HOST = 'finviz.com';
const MAX_BYTES = 8_000_000;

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
    let res;
    try {
      res = await fetch(url, {
        redirect: 'follow',
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ToolError('fetch_failure', `${err.name}: ${err.message}`);
    }
    if (res.status >= 400) {
      throw new ToolError(res.status === 404 ? 'not_found' : res.status === 429 ? 'rate_limited' : 'upstream_error', `finviz responded ${res.status}`, { status: res.status });
    }
    if (res.url) parseUrl(res.url); // a redirect may not leave the allowlist either
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new ToolError('upstream_invalid', 'response too large');
    const text = body;
    cacheSet(url, { at: Date.now(), text });
    return text;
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
