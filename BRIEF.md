# finviz — hosted server brief

Brief v1, 2026-12-15. Hosted server `finviz` in the shared `openoid-servers` image, registered at `https://gateway.openoid.dev` as provider `finviz` (keyless).

## Identity

- provider id: `finviz`
- directory: `~/projects/openoid-servers/finviz`
- display name: Finviz
- replaces: the paid `finviz` catalog listing (5 endpoints, $0.01/call, x402)
- category: `finance`

## Agent metadata

- keywords: insider trading, insider buys, insider sells, stock screener, market movers, top gainers, top losers, stock news, news sentiment, sector performance, unusual volume, most active stocks, ticker sectors, finviz screener
- aliases: finviz, insider transactions, stock screening, market scan, gainers and losers, headline sentiment
- not_for: no custom screener filters or pagination (robots-allowed presets and the default first page only); no real-time or intraday quotes; no financial statements or fundamentals beyond the screener columns; no VIN, vehicle or non-market data

## Endpoints

5 endpoints, canonical ids `finviz--<operation>`. Raw repo ids carry a tilde
(`finviz--~get_insider_trading`); they differ only by that `~` and are accepted as
aliases by the gateway. Table generated from `handler.mjs` (first sentence of each
description; input schemas live in `UPSTREAM.md` and the gateway `/v1/inspect`).

| canonical id | name | one-line |
|---|---|---|
| `finviz--get_insider_trading` | Get insider trading | Retrieve recent insider trading transactions from Finviz. |
| `finviz--get_market_movers` | Get market movers | Retrieve market mover lists from Finviz: top gainers, top losers, most active by volume, or unusual volume stocks. |
| `finviz--get_screener_results` | Run screener | Run a Finviz preset screen. |
| `finviz--get_stock_news_sentiment` | Get news sentiment | Retrieve recent news headlines for a stock ticker with keyword-based sentiment classification. |
| `finviz--get_ticker_sectors_with_performance` | get_ticker_sectors_with_performance | Resolve Finviz sector classifications for up to 100 tickers from their quote pages and join each to the current 1-day sector performance. |

## Runtime contract

- `PORT` env: container sets `8080` (repo default `8080`); `HOST` env: container sets `0.0.0.0` (repo default `0.0.0.0`)
- `GET /health` → `{"ok":true,"provider":"finviz","endpoints":5}`
- `GET /openapi.json` → OpenAPI 3.1; one `POST /v1/run` path with the endpoint `enum`, per-endpoint input schemas in the `x-endpoints` extension
- `POST /v1/run` `{"endpoint":"<id>","input":{…}}` → `200 {"ok":true,"endpoint":"<id>","data":{…}}` or `{"ok":false,"error":{"code","message"}}`. The server's own keys are the raw repo ids (`finviz--~get_insider_trading`); the gateway accepts canonical and raw ids and sends the raw repo id to the backend.
- status map: `400 invalid_json` (bad body/input), `404 unknown_endpoint`, `404 not_found` (unknown route), `405 method_not_allowed`, `413 payload_too_large` (body > 1 MB), `422` any handler `ToolError` code (`invalid_input`, `unsupported_filter`, `blocked_path`, `not_found`, `rate_limited`, `upstream_error`, `upstream_invalid`, `fetch_failure`), `500 internal` (handler crash or 22 s handler timeout)
- body limit 1 MB; handler timeout 22 s; upstream fetch timeout 20 s; `get_ticker_sectors_with_performance` fan-out deadline 20 s (rejects with `fetch_failure` when the budget is exhausted)
- pacing/cache: 60 s in-process HTML page cache, LRU cap 100 URLs, single-flight per URL; resolved sectors cached 24 h, LRU cap 500 tickers. One upstream page per handler call except `get_ticker_sectors_with_performance` (1 sector page + 1 quote page per uncached ticker, 4 in parallel)

## Upstream

- host: `https://finviz.com` (HTML pages only; no keyless JSON API)
- UA: `OpenoidFinviz/0.1 (+https://openoid.eduardoneville.com)`
- fetch guard: each hop resolves and validates the hostname once (private/loopback/link-local/CGNAT/metadata/multicast and IPv4-mapped IPv6 → `blocked_path`), pins the connection to that IP, and revalidates every redirect `Location` (max 5 redirects); responses are decompressed (gzip/deflate/br) and stream-capped at 8 MB decoded bytes
- robots/ToS: `robots.txt` for `User-agent: *` allows only the pages in the `lib/http.mjs` allowlist — `/quote?t=<ticker>`, `/stock?t=<ticker>`, `/insidertrading`, `/groups?g=sector&v=140`, `/screener/stocks`, and the 18 preset screener URLs. Arbitrary `/screener?*`, `/export`, `/grp_export` and `/chart` are disallowed; `lib/http.mjs` rejects any other path with `blocked_path`. Finviz's terms still apply to the data; no resale.
- quirks: preset lists render 5 rows, the default screener page 20; `min_value` filters insider rows by the Value column; ticker class shares normalize from `BRK.B` to `BRK-B`; news sentiment is a keyword count, not a model; timestamps are US-Eastern page rendering with no offset; `filters` accepts preset names/codes only (`ta_topgainers`, `topgainers`, `s=ta_topgainers`, …) and rejects arbitrary filter codes with `unsupported_filter`

## Secrets

None. Keyless; no API key or account.

## Hosting

- compose service `finviz` in `openoid-gateway/deploy/docker-compose.yml` (project `openoid-gateway`); internal port `8080`; image tag `ghcr.io/eduardoneville/openoid-servers:${OPENOID_GW_TAG:-latest}`, built locally on the runner from `deploy/Dockerfile.servers` (Node built-ins only, never pushed to a registry)
- container healthcheck: `GET /health` every 15 s (Dockerfile `HEALTHCHECK`); limits 192 MB RAM / 0.5 CPU; restart `unless-stopped`; no host port published, reachable only on `openoid-gw-net`
- gateway route `https://gateway.openoid.dev` as provider `finviz`, keyless; registered from the generated registry at boot
- deploy/update: push the updated submodule commit to `openoid-gateway` `main`; CI builds the images locally and runs `docker compose up -d --wait`

## Verification

- `node test/smoke.mjs` → live finviz.com, all five handler groups; prints `19 ok` (measured 2026-12-15) and exits 0
- `node test/contract.mjs` → offline HTTP contract checks: health, openapi, envelope and status map; prints `contract ok` and exits 0
- contract check (server running on port 8080):
  - `curl -s localhost:8080/health` → `{"ok":true,"provider":"finviz","endpoints":5}`
  - `curl -s localhost:8080/openapi.json` → OpenAPI JSON with 5 `x-endpoints` entries
  - `curl -s -X POST localhost:8080/v1/run -H 'content-type: application/json' -d '{"endpoint":"finviz--~get_stock_news_sentiment","input":{"ticker":"AAPL"}}'` → `200` with `ok:true`, `endpoint`, `data.items` non-empty
- both pass before the gateway registers it

## Pointers

`UPSTREAM.md` (historical reverse-engineering brief, paid listing spec, input schemas), `README.md` (run it, measured gaps vs the paid listing), `AGENTS.md` (rules for editing this repo).
