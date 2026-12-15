// Live smoke test: every handler group against finviz.com. node test/smoke.mjs
import { ENDPOINTS, HANDLERS } from '../handler.mjs';

const SENTIMENTS = new Set(['Positive', 'Negative', 'Neutral']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';

let passed = 0;

function check(name, cond, detail = '') {
  if (!cond) {
    console.error(`not ok ${passed + 1} - ${name}${detail ? `: ${detail}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

const ids = [
  'finviz--~get_insider_trading',
  'finviz--~get_market_movers',
  'finviz--~get_screener_results',
  'finviz--~get_stock_news_sentiment',
  'finviz--~get_ticker_sectors_with_performance',
];
check('catalog: 5 endpoints wired to 5 handlers', ENDPOINTS.length === 5 && ids.every((id) => typeof HANDLERS[id] === 'function'), ids.filter((id) => !HANDLERS[id]).join(', '));

// quote/news
const news = await HANDLERS['finviz--~get_stock_news_sentiment']({ ticker: 'aapl' });
check('news: items is a non-empty array for a lowercase ticker', news.ticker === 'AAPL' && Array.isArray(news.items) && news.items.length > 0, `${news.ticker} ${news.items?.length}`);
check('news: every sentiment is Positive/Negative/Neutral', news.items.every((i) => SENTIMENTS.has(i.sentiment)), news.items.find((i) => !SENTIMENTS.has(i.sentiment))?.sentiment);
check(
  'news: counts sum to items.length',
  news.counts.positive + news.counts.negative + news.counts.neutral === news.items.length,
  JSON.stringify(news.counts),
);
check('news: headlines carry no markup', news.items.every((i) => isText(i.headline) && !i.headline.includes('<')));

// insider trading
const insider = await HANDLERS['finviz--~get_insider_trading']({});
check('insider: count matches a non-empty items array', Array.isArray(insider.items) && insider.items.length === insider.count && insider.count > 0, `${insider.count} rows`);
check(
  'insider: every row has ticker/owner/relationship/date/transaction/form4_url',
  insider.items.every((i) => isText(i.ticker) && isText(i.owner) && isText(i.relationship) && isText(i.transaction) && (i.date === null || /^\d{4}-\d{2}-\d{2}$/.test(i.date)) && isText(i.form4_url)),
);
check('insider: value/cost/shares are numbers or null', insider.items.every((i) => [i.value, i.cost, i.shares, i.shares_total].every((v) => v === null || isNum(v))));

const filtered = await HANDLERS['finviz--~get_insider_trading']({ min_value: 1_000_000 });
check(
  'insider: min_value keeps only larger transactions',
  filtered.items.every((i) => i.value !== null && i.value >= 1_000_000) && filtered.count < insider.count,
  `${filtered.count} of ${insider.count}`,
);

// market movers
const movers = await HANDLERS['finviz--~get_market_movers']({ mover_type: 'gainers' });
check('movers: gainers returns at least one row', movers.mover_type === 'topgainers' && movers.items.length >= 1, `${movers.mover_type} ${movers.items.length}`);
check(
  'movers: rows carry ticker, numeric price/change_pct and a sector',
  movers.items.every((i) => isText(i.ticker) && isNum(i.price) && isNum(i.change_pct) && isText(i.sector)),
);

// screener
const screen = await HANDLERS['finviz--~get_screener_results']({ filters: 'ta_topgainers' });
check('screener: ta_topgainers returns at least one row', screen.filters === 'topgainers' && screen.items.length >= 1, `${screen.filters} ${screen.items.length}`);
check(
  'screener: rows carry the same fundamentals as movers',
  screen.items.every((i) => isText(i.ticker) && isText(i.company) && isNum(i.price) && isNum(i.change_pct) && isText(i.sector)),
  screen.items[0]?.ticker,
);
const custom = await HANDLERS['finviz--~get_screener_results']({ filters: 'fa_peg_u1' }).then(
  () => null,
  (err) => err,
);
check('screener: an arbitrary filter code is rejected as unsupported_filter', custom?.code === 'unsupported_filter', String(custom?.code ?? custom));
const defaultScreen = await HANDLERS['finviz--~get_screener_results']({});
check(
  'screener: no filters returns the default first page',
  defaultScreen.filters === null && defaultScreen.items.length === 20 && defaultScreen.total > 20,
  `${defaultScreen.items.length}/${defaultScreen.total}`,
);

// sectors
const tickers = ['AAPL', 'MSFT', 'BRK.B'];
const sectors = await HANDLERS['finviz--~get_ticker_sectors_with_performance']({ tickers: tickers.join(',') });
check('sectors: one item per ticker, in input order', sectors.items.length === 3 && sectors.items.every((i, n) => i.ticker === tickers[n]), sectors.items.map((i) => i.ticker).join(','));
check('sectors: AAPL resolves to Technology', sectors.items[0].sector === 'Technology', String(sectors.items[0].sector));
check('sectors: AAPL has a numeric 1-day sector performance', isNum(sectors.items[0].performance_1d), String(sectors.items[0].performance_1d));
check('sectors: BRK.B is normalized to BRK-B and resolved as a boolean', sectors.items[2].ticker_normalized === 'BRK-B' && typeof sectors.items[2].resolved === 'boolean', JSON.stringify(sectors.items[2]));

console.log(`${passed} ok`);
