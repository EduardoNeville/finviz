# finviz — free stand-in

Replaces the paid `finviz` listing in the Openoid catalog (5 endpoints, $0.01/call,
x402) with native free handlers served by Openoid. No key, no account, no payment:
every call works anonymously, and nothing here sidesteps a block or a rate limit.

Data comes from **finviz.com pages that `robots.txt` still allows for
`User-agent: *`**. Every URL is built in `lib/http.mjs` from that allowlist, so a
handler cannot reach a disallowed path:

| endpoint | public URL used | requests per call |
| --- | --- | --- |
| `finviz--~get_insider_trading` | `/insidertrading` | 1 |
| `finviz--~get_market_movers` | one preset `/screener?v=…&s=…` | 1 |
| `finviz--~get_screener_results` | `/screener/stocks`, or one preset `/screener?v=…&s=…` | 1 |
| `finviz--~get_stock_news_sentiment` | `/quote?t=<ticker>` | 1 |
| `finviz--~get_ticker_sectors_with_performance` | `/groups?g=sector&v=140` + `/quote?t=<ticker>` per uncached ticker | 1 + n |

`handler.mjs` exports `{ PROVIDER, ENDPOINTS, HANDLERS }` in the shape of
`~/projects/openoid/src/free-data.mjs`, with the catalog ids verbatim
(`finviz--~get_insider_trading`, …) so catalog rows resolve without an alias table.
Responses are typed JSON; HTML is parsed, never returned. Values the page does not
show are `null` rather than a guess. Pages are cached in process for 60 s (LRU cap 100 URLs), and
resolved sectors for 24 h (LRU cap 500 tickers).

## What is missing versus the paid version

- **Custom screener filters are not supported.** finviz.com `robots.txt` disallows
  `/screener?*` for anonymous clients and permits only a fixed list of preset URLs.
  This stand-in exposes the 18 list presets (the chart-pattern presets are omitted),
  so `filters` accepts a preset name or code (`ta_topgainers`, `topgainers`,
  `s=ta_topgainers`, …) and rejects everything else with `unsupported_filter`
  (`fa_peg_u1`, `ta_sma200_pc5`, any comma-combined filter). The free screener
  covers the **default first page** and those presets only.
- **No pagination or sorting.** The query form `/screener/stocks?*` is only allowed
  for those preset URLs, so there is no `&r=2`-style paging, no column sort, no
  `f=`/`t=` filter string, and no result beyond the first page.
- **Market movers is a preset snapshot, not 20 rows.** The current site renders the
  preset lists as a first page of **5 rows** (`mover_type` accepts
  `gainers`, `losers`, `most_active`, `unusual_volume`, `most_volatile`, plus
  aliases). The unfiltered screener default page still returns **20 rows**.
- **Sector classification costs one quote page per ticker.** The batch screener URL
  that would resolve sectors in one request is robots-disallowed, so
  `get_ticker_sectors_with_performance` reads one `/quote?t=` page per uncached
  ticker (4 in parallel, 24 h cache) plus the single sector-performance page.
  1–100 tickers per call; a large cold list is slow and is the one handler that
  fans out requests.
- **News sentiment is a keyword count, not a model.** Each headline is scored over
  bullish/bearish word lists (`beat`, `upgrade`, `plunge`, `lawsuit`, …) and tagged
  `Positive` / `Negative` / `Neutral`. It has no context: "beats estimates, stock
  falls" scores as positive-ish on balance. Sentiment is a free approximation of the
  paid field, not the same number.
- **Timestamps are page-local and timezone-free.** `published_at` is
  `YYYY-MM-DDTHH:MM:SS` in Finviz's US-Eastern rendering; no offset is added and
  older rows carry no time at all (`published_at: null`).
- **Quotes and news are as-rendered, not real-time.** Prices, changes and headlines
  are whatever the page said when it was fetched (60 s process cache, delayed
  exchange data). No streaming, no intraday history, no fundamentals beyond the
  screener columns (ticker, company, sector, industry, exchange, market cap, P/E,
  price, change %, volume).
- **Insider trading is the one public page.** 200 rows of the latest transactions
  with owner, relationship, date, transaction, cost, shares, value, shares held and
  the SEC Form 4 link. No history beyond that page, no per-ticker or date filtering
  (only `min_value`), no buy/sell transaction counts per insider.
- **No `docs_url` for a real API.** finviz.com publishes no keyless JSON API; the
  paid listing is a generated scraper. A missing ticker or moved markup surfaces as
  `not_found` / `upstream_invalid` instead of a silently empty answer.

## Run it

```sh
node server.mjs                 # HOST defaults to 0.0.0.0, PORT to 8080
curl localhost:8080/health      # {"ok":true,"provider":"finviz","endpoints":5}
curl localhost:8080/openapi.json
curl -s -X POST localhost:8080/v1/run \
  -H 'content-type: application/json' \
  -d '{"endpoint":"finviz--~get_stock_news_sentiment","input":{"ticker":"AAPL"}}'
node test/smoke.mjs             # live: all five handler groups, prints "19 ok"
```

`POST /v1/run` answers `{ ok: true, endpoint, data }`, or
`{ ok: false, error: { code, message } }` with `code` from the handler
(`invalid_input`, `unsupported_filter`, `not_found`, `rate_limited`,
`upstream_error`, `fetch_failure`) or from the server (`invalid_json`,
`unknown_endpoint`, `payload_too_large` at 1 MB, `internal`). The server is
`node:http` only: no dependencies, no framework.
