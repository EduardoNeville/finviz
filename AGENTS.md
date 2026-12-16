# AGENTS — hosted server repo (`finviz`)

`finviz` is a hosted free stand-in for the paid `finviz` listing: a Node 22 ESM
HTTP service (built-ins only) that the gateway at
`https://gateway.openoid.dev` calls as provider `finviz`.
`BRIEF.md` is normative for hosting, runtime and agent metadata; `UPSTREAM.md`
holds the historical reverse-engineering brief and input schemas; `README.md`
lists the measured gaps vs the paid listing.

## Commands

- `node --check handler.mjs server.mjs` — syntax check every changed file
- `node test/cache.mjs` — offline: page cache LRU bound and single-flight
- `node test/ssrf.mjs` — offline: allowlist and SSRF guards
- `node test/timeout.mjs` — offline: upstream fetch and handler timeouts
- `node test/contract.mjs` — offline: `/health`, `/openapi.json` and `/v1/run` contract
- `node test/smoke.mjs` — live finviz.com smoke test; must exit 0 and print `19 ok`
- `node server.mjs` — run locally (`PORT=8080 HOST=0.0.0.0`; override `PORT` to avoid clashes)
- Contract spot check while running: `GET /health`, `GET /openapi.json`, one `POST /v1/run`

## Never change

- Endpoint ids. The repo keys are `finviz--~<operation>`; canonical ids drop the
  `~` (`finviz--get_insider_trading`) and are resolved by the gateway. Keep both
  spellings stable, and keep provider id `finviz`.
- Input field names (`min_value`, `mover_type`, `filters`, `ticker`, `tickers`),
  types and validation semantics (`ENDPOINTS[].input`).
- Response envelope: `POST /v1/run` → `{ok:true,endpoint,data}` or
  `{ok:false,error:{code,message}}`; `/health` and `/openapi.json` shapes in `BRIEF.md`.
- The upstream allowlist in `lib/http.mjs`. `finviz.com/robots.txt` disallows
  arbitrary `/screener?*`, `/export`, `/grp_export` and `/chart`; never add a path
  outside the allowlist or bypass a block, CAPTCHA or paywall.

## Rules

- Node 22 built-ins only: no npm dependencies, no build step, ESM.
- One upstream page per handler call (sectors: 1 sector page + 1 quote page per
  uncached ticker, 4 in parallel). Keep the page cache bounded (60 s TTL, LRU 100)
  and the sector cache bounded (24 h, LRU 500).
- Typed JSON only: parse HTML, never return it; a value the page does not show is
  `null`, never guessed. Keep the descriptive User-Agent.
- New endpoint: add `endpoints/…mjs`, wire it in `handler.mjs`, add its table row
  to `BRIEF.md` and its assertions to `test/smoke.mjs`.

## Where facts live

- `BRIEF.md` — identity, agent metadata, endpoint table, runtime contract, upstream, hosting, verification
- `UPSTREAM.md` — paid listing spec, origin probing, input schemas
- `README.md` — what it replaces, how to run/smoke, measured gaps vs paid
- `test/smoke.mjs` — the live assertions; `test/cache.mjs`, `test/ssrf.mjs`, `test/timeout.mjs`, `test/contract.mjs` — the offline suites; `lib/http.mjs` — robots allowlist, cache, parsing

## Done

- `node --check` passes on changed files
- `node test/smoke.mjs` exits 0 and prints `19 ok` (live origin)
- `git status` is clean and the commit message names the change
