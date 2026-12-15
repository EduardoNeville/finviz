# Finviz (`finviz`) — UPSTREAM — reverse-engineering brief (historical)

Generated 2026-12-14 from `~/projects/openoid/data/catalog.json` and
`data/harvest/details.jsonl`. Everything below was measured from this host; re-verify before trusting it.

## What the paid listing sells

Insider trading, custom stock screening, news sentiment and market movers from Finviz.

- catalog: **5 endpoints**, `access: x402`, billed x402 on eip155:8453, eip155:143
- price range: 0.01 – 0.01 USD per call
- the marketplace documents it at `https://parse.bot/marketplace/finviz-com-api` — a generated scraper page, not an API

## The origin

- base URLs: `https://finviz.com`
- wall: none for pages

| url | measured 2026-12-14 | note |
|---|---|---|
| `https://finviz.com/quote.ashx?t=AAPL` | 200 text/html 376770B | quote table in HTML |
| `https://finviz.com/api/quote.ashx?t=AAPL` | 400 application/json | {"error":"invalid quote query"} — the JSON API exists but wants another parameter shape |
| `https://finviz.com/robots.txt` | 200 text/plain cloudflare | disallows /export, /grp_export, /chart |

## What the workspace already verified

- verdict: **none** — Insider trading, stock screener, news sentiment, market movers, sector performance
- no-route reason: No public keyless API found (elite.finviz.com redirects, anti-bot); all access requires subscription
- `keyless` SEC EDGAR (insider trading) — https://data.sec.gov/submissions/CIK0000320193.json (200, 163883B) Official Form 4 insider transaction data
- `keyless` Yahoo Finance (market movers, screener via query) — https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved (200, 35605B) Yahoo Finance has screener and movers endpoints; requires browser UA

## The specification you must reproduce

### `finviz--~get_insider_trading`
- **Get insider trading** — `GET /get_insider_trading`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Retrieve recent insider trading transactions from Finviz. Returns the latest insider buys and sells with transaction details including owner, relationship, cost, shares, and total value. Optionally filter by minimum transaction value to surface only significant activity. Single-page result set.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "min_value": {
    "description": "Minimum transaction value in USD. Transactions with Value ($) below this threshold are excluded from results.",
    "type": "integer"
   }
  }
 }
}
```
### `finviz--~get_market_movers`
- **Get market movers** — `GET /get_market_movers`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Retrieve market mover lists from Finviz: top gainers, top losers, most active by volume, or unusual volume stocks. Returns the first page (up to 20 stocks) with fundamental columns including company, sector, market cap, P/E, price, change, and volume.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "mover_type": {
    "description": "Type of market mover list to retrieve.",
    "type": "string"
   }
  }
 }
}
```
### `finviz--~get_screener_results`
- **Run screener** — `GET /get_screener_results`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Run the Finviz stock screener with custom filter criteria. Returns the first page of matching stocks (up to 20) with fundamental and technical summary data. Filter codes follow the Finviz URL filter format and can be combined with commas.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "filters": {
    "description": "Comma-separated Finviz filter codes (e.g. 'fa_peg_u1' for PEG under 1, 'ta_sma200_pc5' for price within 5% of SMA200). Codes follow the Finviz URL parameter format visible in screener URLs.",
    "type": "string"
   }
  }
 }
}
```
### `finviz--~get_stock_news_sentiment`
- **Get news sentiment** — `GET /get_stock_news_sentiment`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Retrieve recent news headlines for a stock ticker with keyword-based sentiment classification. Each headline is tagged Positive, Negative, or Neutral based on presence of bullish/bearish keywords. Returns all news items visible on the Finviz quote page for the ticker.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "ticker": {
    "description": "Stock ticker symbol (e.g. AAPL, TSLA, MSFT). Case-insensitive.",
    "type": "string"
   }
  },
  "required": [
   "ticker"
  ]
 }
}
```
### `finviz--~get_ticker_sectors_with_performance`
- **get_ticker_sectors_with_performance** — `GET /get_ticker_sectors_with_performance`
- price: $0.0100 (fixed), category `finance`, tags `insider-trading`
- Batch-resolve Finviz sector classifications for up to 100 tickers and join each to the current 1-day sector performance. Uses a single batch screener request (paginated if needed) and one sector-groups request. Falls back to individual quote pages only for tickers missing from the batch screener. Class-share symbols (e.g. BRK.B, PBR.A) are normalized to Finviz format automatically. Returns items in input order with resolved/unresolved status.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "tickers": {
    "description": "Comma-separated list of US-listed ticker symbols (1-100). Class-share symbols use dot notation (e.g. BRK.B, PBR.A).",
    "type": "string"
   }
  },
  "required": [
   "tickers"
  ]
 }
}
```
