// Finviz quote page news table → typed items with keyword sentiment.
// One request per call: /quote?t=<ticker>. News links are never fetched.
import { ToolError, attr, fetchHtml, text, validTicker } from '../lib/http.mjs';

export const id = 'finviz--~get_stock_news_sentiment';

const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

// Whole words only: '[a-z]+' splits 'sell-off' into sell + off.
const WORDS = /[a-z]+/g;

const POSITIVE = new Set([
  'beat', 'beats', 'beating', 'boost', 'boosts', 'boosted', 'breakout', 'bullish', 'buy', 'buys',
  'buyback', 'buybacks', 'gain', 'gains', 'gained', 'grow', 'grows', 'grew', 'growth', 'jump',
  'jumps', 'jumped', 'outperform', 'outperforms', 'profit', 'profits', 'rally', 'rallies', 'rallied',
  'record', 'rise', 'rises', 'rising', 'rose', 'soar', 'soars', 'soared', 'strong', 'stronger',
  'strongest', 'surge', 'surges', 'surged', 'upgrade', 'upgrades', 'upgraded', 'upside', 'win', 'wins', 'won',
]);

const NEGATIVE = new Set([
  'antitrust', 'bearish', 'crash', 'crashes', 'crashed', 'cut', 'cuts', 'cutting', 'decline', 'declines',
  'declined', 'downgrade', 'downgrades', 'downgraded', 'downturn', 'drop', 'drops', 'dropped', 'fall',
  'falls', 'fell', 'falling', 'fear', 'fears', 'fraud', 'halt', 'halted', 'lawsuit', 'lawsuits',
  'layoff', 'layoffs', 'lose', 'loses', 'losing', 'loss', 'losses', 'miss', 'misses', 'missed',
  'outage', 'outages', 'plunge', 'plunges', 'plunged', 'probe', 'recall', 'recession', 'risk', 'risks',
  'sell', 'sells', 'selling', 'sink', 'sinks', 'sank', 'slid', 'slide', 'slides', 'slump', 'slumps',
  'slumped', 'sue', 'sued', 'sues', 'tumble', 'tumbles', 'tumbled', 'warn', 'warns', 'warned',
  'warning', 'warnings', 'weak', 'weaker', 'weakest', 'worry', 'worries',
]);

function sentimentOf(headline) {
  let score = 0;
  for (const w of headline.toLowerCase().match(WORDS) || []) {
    if (POSITIVE.has(w)) score += 1;
    else if (NEGATIVE.has(w)) score -= 1;
  }
  return score > 0 ? 'Positive' : score < 0 ? 'Negative' : 'Neutral';
}

// The page labels the top rows 'Today' in Finviz's own (US Eastern) clock, so
// resolve that label against Eastern time rather than the host's timezone.
const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const today = () => ET_DATE.format(new Date());

function publishedAt(cell, prevDate) {
  const parts = cell.split(/\s+/);
  const time = parts.pop()?.match(/^(\d{1,2}):(\d{2})(AM|PM)$/i);
  const dateTok = parts.pop();

  let date = prevDate;
  if (dateTok) {
    const m = dateTok.match(/^([A-Za-z]{3})-(\d{1,2})-(\d{2})$/);
    if (/^today$/i.test(dateTok)) date = today();
    else if (m && MONTHS[m[1].toLowerCase()]) date = `20${m[3]}-${MONTHS[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
    else date = null;
  }
  if (!time || !date) return null;
  const hour = (Number(time[1]) % 12) + (time[3].toUpperCase() === 'PM' ? 12 : 0);
  return `${date}T${String(hour).padStart(2, '0')}:${time[2]}:00`;
}

function absoluteUrl(href) {
  if (!href) return null;
  try {
    const u = new URL(href, 'https://finviz.com');
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

function newsTable(html) {
  const start = html.search(/<table[^>]*\bid="news-table"/i);
  if (start < 0) throw new ToolError('upstream_invalid', 'news table not found on quote page');
  const end = html.indexOf('</table>', start);
  return html.slice(start, end < 0 ? undefined : end);
}

function parseItems(table) {
  const items = [];
  let date = null;
  for (const row of table.matchAll(/<tr\b[^>]*\bdata-news-row\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const body = row[1];
    const link = body.match(/<a\b([^>]*\bclass="[^"]*tab-link-news[^"]*"[^>]*)>([\s\S]*?)<\/a>/i);
    const timeCell = body.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i);
    const published = timeCell ? publishedAt(text(timeCell[1]), date) : null;
    if (published) date = published.slice(0, 10);

    const url = link && absoluteUrl(attr(link[1], 'href'));
    const headline = link ? text(link[2]) : '';
    if (!url || !headline) continue;
    const sourceCell = body.match(/class="news-link-right"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/i);
    const source = sourceCell ? text(sourceCell[1]).replace(/^\(|\)$/g, '').trim() || null : null;
    items.push({
      headline,
      source,
      url,
      published_at: published,
      sentiment: sentimentOf(headline),
    });
  }
  return items;
}

export async function run({ ticker } = {}) {
  const symbol = validTicker(ticker);
  const html = await fetchHtml(`/quote?t=${symbol}`);
  const items = parseItems(newsTable(html));
  const counts = { positive: 0, negative: 0, neutral: 0 };
  for (const it of items) counts[it.sentiment.toLowerCase()] += 1;
  return { ticker: symbol, items, counts };
}
