// Free stand-in for the paid `finviz` listing: five typed handlers over the
// finviz.com pages that robots.txt still allows anonymous clients to read.
import * as insiderTrading from './endpoints/finviz--~get_insider_trading.mjs';
import * as marketMovers from './endpoints/finviz--~get_market_movers.mjs';
import * as screenerResults from './endpoints/finviz--~get_screener_results.mjs';
import * as stockNewsSentiment from './endpoints/finviz--~get_stock_news_sentiment.mjs';
import * as tickerSectors from './endpoints/finviz--~get_ticker_sectors_with_performance.mjs';

export const PROVIDER = {
  id: 'finviz',
  name: 'Finviz',
  description: 'Insider trading, stock screening, news headlines and market movers from Finviz, scraped from public pages.',
  url: 'https://finviz.com',
  docs_url: 'https://finviz.com/help/screener',
};

// BRIEF.md publishes ODP queryParams wrappers; the catalog wants a plain JSON
// Schema for the POST body, so the same parameters are spelled out here.
const input = (properties, required) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...(required?.length ? { required } : {}),
});

// Catalog order and text from BRIEF.md, not alphabetical: it is what the paid
// listing publishes. README.md records where the free source falls short.
const row = (mod, name, description, schema) => ({
  id: mod.id,
  provider: PROVIDER.id,
  name,
  description,
  price_micros: 0,
  category: 'finance',
  tags: ['free', 'no-markup', 'insider-trading'],
  handler: mod.id,
  input: schema,
});

export const ENDPOINTS = [
  row(
    insiderTrading,
    'Get insider trading',
    'Retrieve recent insider trading transactions from Finviz. Returns the latest insider buys and sells with transaction details including owner, relationship, cost, shares, and total value. Optionally filter by minimum transaction value to surface only significant activity. Single-page result set.',
    input({
      min_value: {
        type: 'integer',
        description: 'Minimum transaction value in USD. Transactions with Value ($) below this threshold are excluded from results.',
      },
    }),
  ),
  row(
    marketMovers,
    'Get market movers',
    'Retrieve market mover lists from Finviz: top gainers, top losers, most active by volume, or unusual volume stocks. Returns the first page of the preset list (currently 5 stocks) with fundamental columns including company, sector, market cap, P/E, price, change, and volume.',
    input({
      mover_type: {
        type: 'string',
        description: 'Type of market mover list: gainers, losers, most_active, unusual_volume, or most_volatile. Defaults to gainers.',
      },
    }),
  ),
  row(
    screenerResults,
    'Run screener',
    'Run a Finviz preset screen. Returns the first page of matching stocks (5 for a preset, 20 for the default screen) with fundamental summary data. The free source exposes only the preset lists that robots.txt allows, not arbitrary filter codes.',
    input({
      filters: {
        type: 'string',
        description:
          "Preset to run, by name or code: 'topgainers', 'ta_topgainers', 's=ta_topgainers', etc. Arbitrary Finviz filter codes such as 'fa_peg_u1' are rejected with unsupported_filter because robots.txt disallows /screener?* for anonymous clients.",
      },
    }),
  ),
  row(
    stockNewsSentiment,
    'Get news sentiment',
    'Retrieve recent news headlines for a stock ticker with keyword-based sentiment classification. Each headline is tagged Positive, Negative, or Neutral based on presence of bullish/bearish keywords. Returns all news items visible on the Finviz quote page for the ticker.',
    input(
      {
        ticker: {
          type: 'string',
          description: 'Stock ticker symbol (e.g. AAPL, TSLA, MSFT). Case-insensitive.',
        },
      },
      ['ticker'],
    ),
  ),
  row(
    tickerSectors,
    'get_ticker_sectors_with_performance',
    'Resolve Finviz sector classifications for up to 100 tickers from their quote pages and join each to the current 1-day sector performance. Class-share symbols (e.g. BRK.B, PBR.A) are normalized to Finviz format automatically. Returns items in input order with resolved/unresolved status.',
    input(
      {
        tickers: {
          type: 'string',
          description:
            'Comma-separated list of US-listed ticker symbols (1-100). Class-share symbols use dot notation (e.g. BRK.B, PBR.A).',
        },
      },
      ['tickers'],
    ),
  ),
];

export const HANDLERS = {
  [insiderTrading.id]: insiderTrading.run,
  [marketMovers.id]: marketMovers.run,
  [screenerResults.id]: screenerResults.run,
  [stockNewsSentiment.id]: stockNewsSentiment.run,
  [tickerSectors.id]: tickerSectors.run,
};

const unwired = ENDPOINTS.filter((e) => typeof HANDLERS[e.id] !== 'function').map((e) => e.id);
const endless = Object.keys(HANDLERS).filter((id) => !ENDPOINTS.some((e) => e.id === id));
if (unwired.length || endless.length) {
  throw new Error(`handler wiring mismatch: no handler for [${unwired.join(', ')}]; no endpoint for [${endless.join(', ')}]`);
}
