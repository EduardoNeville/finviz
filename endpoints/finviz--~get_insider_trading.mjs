// Latest insider transactions from finviz.com/insidertrading (one page, 200 rows).
import { fetchHtml, tableRows, rowCells, num, attr, ToolError } from '../lib/http.mjs';

export const id = 'finviz--~get_insider_trading';

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// "Dec 10 '26" -> "2026-12-10"; anything else -> null.
function isoDate(display) {
  const m = String(display).match(/^([A-Za-z]{3})\w*\s+(\d{1,2}),?\s+'(\d{2})$/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  const day = Number(m[2]);
  const yy = Number(m[3]);
  if (!month || day < 1 || day > 31) return null;
  const year = yy < 70 ? 2000 + yy : 1900 + yy; // shortcut: 2-digit years, fine for recent filings
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

const firstTd = (row) => row.match(/<td\b[^>]*>[\s\S]*?<\/td>/i)?.[0] ?? '';

function tickerOf(row, tickerCellText) {
  const cell = firstTd(row);
  const fromAttr = attr(cell, 'data-boxover-ticker');
  if (fromAttr && /^[A-Za-z0-9.^-]{1,10}$/.test(fromAttr)) return fromAttr.toUpperCase();
  const fromHref = cell.match(/href="stock\?t=([A-Za-z0-9.^-]{1,10})"/i)?.[1];
  if (fromHref) return fromHref.toUpperCase();
  // Fall back to the link text; the cell also renders a one-letter logo placeholder.
  return String(tickerCellText ?? '').trim().split(/\s+/).pop() || null;
}

function form4Url(row) {
  const cells = [...row.matchAll(/<td\b[^>]*>[\s\S]*?<\/td>/gi)];
  const href = attr(cells[cells.length - 1]?.[0] ?? '', 'href');
  if (!href) return null;
  let u;
  try {
    u = new URL(href, 'https://www.sec.gov');
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.protocol = 'https:';
  return u.href;
}

export async function run({ min_value } = {}) {
  const html = await fetchHtml('/insidertrading');
  const minValue = typeof min_value === 'number' && Number.isFinite(min_value) ? min_value : null;

  const items = [];
  let seen = 0;
  for (const row of tableRows(html)) {
    const cells = rowCells(row);
    // Data rows: 10 cells, first one links to the quote page. Skips header/nav rows.
    if (cells.length !== 10 || !/stock\?t=/.test(row)) continue;
    seen += 1;
    const [tickerCell, owner, relationship, date, transaction, cost, shares, value, sharesTotal] = cells;
    const item = {
      ticker: tickerOf(row, tickerCell),
      owner: owner || null,
      relationship: relationship || null,
      date: isoDate(date),
      transaction: transaction || null,
      cost: num(cost),
      shares: num(shares),
      value: num(value),
      shares_total: num(sharesTotal),
      form4_url: form4Url(row),
    };
    if (!item.ticker || !item.owner) continue;
    if (minValue !== null && (item.value === null || item.value < minValue)) continue;
    items.push(item);
  }

  // An empty table means the markup changed, not that nobody traded: say so instead of returning [].
  if (seen === 0) throw new ToolError('upstream_invalid', 'insider trading table not found');

  return { count: items.length, min_value: minValue, items };
}
