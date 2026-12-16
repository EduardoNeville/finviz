// Batch-resolve a ticker's Finviz sector and join it to the current 1-day
// sector performance. One /groups page for performance, one quote page per
// uncached ticker (the batch screener URL is robots-disallowed).
import { ToolError, attr, fetchHtml, num, rowCells, tableRows, text, validTicker } from '../lib/http.mjs';

export const id = 'finviz--~get_ticker_sectors_with_performance';
export const SECTORS_DEADLINE_MS = 20_000;

const GROUPS_PATH = '/groups?g=sector&v=140';
const CACHE_TTL = 24 * 60 * 60 * 1000;
const CONCURRENCY = 4;

// normalized ticker -> { at, sector } (null sector is cached too: unknown tickers stay unresolved)
// Small entries; LRU-capped at 500 tickers.
const SECTOR_CACHE_MAX = 500;
const sectorCache = new Map();

function setSector(ticker, sector) {
  sectorCache.delete(ticker);
  sectorCache.set(ticker, { at: Date.now(), sector });
  if (sectorCache.size > SECTOR_CACHE_MAX) sectorCache.delete(sectorCache.keys().next().value);
}

// The live groups table has no "Perf Day" column; its 1-day figure is "Change %"
// (the Perf Week/Month/... columns are longer windows, so never fall back to those).
function sectorPerformance(html) {
  let table = null;
  let headers = [];
  for (const t of String(html).match(/<table\b[\s\S]*?<\/table>/gi) ?? []) {
    if (!/groups_table/.test(t)) continue;
    const head = t.match(/<thead[\s\S]*?<\/thead>/i)?.[0] ?? '';
    const h = [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => text(m[1]));
    if (h.includes('Name')) {
      table = t;
      headers = h;
      break;
    }
  }
  if (!table) return new Map();
  let col = headers.findIndex((h) => /^perf(ormance)?\s*(day|1d)$/i.test(h));
  if (col < 0) col = headers.findIndex((h) => /^change\s*%$/i.test(h));
  if (col < 0) return new Map();

  const perf = new Map();
  for (const row of tableRows(table)) {
    const cells = rowCells(row);
    if (!/^\d+$/.test(cells[0] ?? '') || cells.length <= col) continue;
    const sector = cells[1];
    const value = num(cells[col]);
    if (sector && value !== null) perf.set(sector, value);
  }
  return perf;
}

function quoteSector(html) {
  for (const row of tableRows(html)) {
    const cells = rowCells(row);
    const label = cells.indexOf('Sector');
    if (label >= 0 && cells[label + 1]) return cells[label + 1];
  }
  // Current quote pages carry the sector as a header category link (`f=sec_*`).
  for (const tag of String(html).match(/<a\b[^>]*class="quote-header_category"[^>]*>[\s\S]*?<\/a>/gi) ?? []) {
    if (!/f=sec_/.test(attr(tag, 'href') ?? '')) continue;
    const name = (attr(tag, 'title') || text(tag)).trim();
    if (name) return name;
  }
  return null;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export async function run({ tickers } = {}) {
  const wanted = String(tickers ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((ticker) => ({ ticker, ticker_normalized: validTicker(ticker).replace(/\./g, '-') }));
  if (!wanted.length) throw new ToolError('invalid_input', 'tickers is required (comma-separated, 1-100)');
  if (wanted.length > 100) throw new ToolError('invalid_input', 'at most 100 tickers per call');

  const deadline = Date.now() + SECTORS_DEADLINE_MS;
  const fetchBudgeted = (path) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ToolError('fetch_failure', 'upstream timeout budget exhausted');
    return fetchHtml(path, { timeoutMs: Math.min(20_000, remaining) });
  };

  const perfPromise = fetchBudgeted(GROUPS_PATH).then(sectorPerformance);
  const sectors = new Map();
  const [perf] = await Promise.all([
    perfPromise,
    mapLimit([...new Set(wanted.map((w) => w.ticker_normalized))], CONCURRENCY, async (t) => {
      const hit = sectorCache.get(t);
      if (hit && Date.now() - hit.at < CACHE_TTL) {
        setSector(t, hit.sector); // refresh LRU position
        return void sectors.set(t, hit.sector);
      }
      let sector = null;
      try {
        sector = quoteSector(await fetchBudgeted('/quote?t=' + t));
      } catch (err) {
        if (err?.code !== 'not_found') throw err; // unknown ticker => 404 => unresolved, not an error
      }
      setSector(t, sector);
      sectors.set(t, sector);
    }),
  ]);

  const items = wanted.map(({ ticker, ticker_normalized }) => {
    const sector = sectors.get(ticker_normalized) ?? null;
    return {
      ticker,
      ticker_normalized,
      sector,
      performance_1d: sector ? (perf.get(sector) ?? null) : null,
      resolved: sector !== null,
    };
  });
  return { items, count: items.length, resolved_count: items.filter((i) => i.resolved).length };
}
