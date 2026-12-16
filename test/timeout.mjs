// Offline check that the handler and sectors fan-out timeouts stay under the
// gateway's 25 s upstream request_timeout ceiling: no network, no listening port.
// Run with: node test/timeout.mjs
import assert from 'node:assert/strict';
import { HANDLER_TIMEOUT_MS } from '../server.mjs';
import { SECTORS_DEADLINE_MS } from '../endpoints/finviz--~get_ticker_sectors_with_performance.mjs';

assert.ok(HANDLER_TIMEOUT_MS < 25_000, `handler timeout ${HANDLER_TIMEOUT_MS} must be under the 25 s gateway ceiling`);
assert.ok(SECTORS_DEADLINE_MS < HANDLER_TIMEOUT_MS, `sectors deadline ${SECTORS_DEADLINE_MS} must be under the handler timeout`);
assert.ok(SECTORS_DEADLINE_MS <= 20_000, `sectors deadline ${SECTORS_DEADLINE_MS} must be at most 20 s`);

console.log('timeout ok');
