// HTTP surface for this stand-in: two GETs and one POST, node:http only.
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { ToolError } from './lib/http.mjs';
import { ENDPOINTS, HANDLERS, PROVIDER } from './handler.mjs';

// PORT=0 is meaningful (pick a free port), so only a missing value falls back.
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST || '0.0.0.0';
const BODY_LIMIT = 1024 * 1024;
export const HANDLER_TIMEOUT_MS = 22_000;
const RUN_NOTE = 'Runtime entry point: POST /v1/run { endpoint, input }. The x-endpoints extension lists each endpoint input schema.';

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
};

const fail = (res, status, code, message) => send(res, status, { ok: false, error: { code, message } });

// Unexpected errors stay generic: their messages can carry fetch internals.
const crash = (res, err) => {
  console.error('handler error:', err);
  const timedOut = err?.name === 'TimeoutError';
  fail(res, 500, 'internal', timedOut ? `handler timed out after ${HANDLER_TIMEOUT_MS / 1000}s` : 'handler failed');
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        settled = true;
        reject(Object.assign(new Error('request body must be 1 MB or less'), { code: 'too_large' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });

// A handler that never settles must not hold the socket open forever.
const timeout = () =>
  new Promise((_, reject) => {
    setTimeout(() => reject(Object.assign(new Error('handler timed out'), { name: 'TimeoutError' })), HANDLER_TIMEOUT_MS).unref();
  });

async function runHandler(req, res) {
  let body;
  try {
    body = JSON.parse((await readBody(req)) || '{}');
  } catch (err) {
    if (err.code === 'too_large') return fail(res, 413, 'payload_too_large', err.message);
    return fail(res, 400, 'invalid_json', 'body must be JSON like {"endpoint":"finviz--~get_insider_trading","input":{}}');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'invalid_json', 'body must be a JSON object');

  const id = typeof body.endpoint === 'string' ? body.endpoint : null;
  if (!id || !Object.hasOwn(HANDLERS, id)) return fail(res, 404, 'unknown_endpoint', 'unknown endpoint');
  const input = body.input ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(res, 400, 'invalid_json', 'input must be a JSON object');

  try {
    const data = await Promise.race([HANDLERS[id](input), timeout()]);
    send(res, 200, { ok: true, endpoint: id, data });
  } catch (err) {
    if (err instanceof ToolError) return fail(res, 422, err.code, err.message);
    crash(res, err);
  }
}

const openapi = () => ({
  openapi: '3.1.0',
  info: { title: `${PROVIDER.name} (free stand-in)`, version: '0.1.0', description: `${PROVIDER.description} ${RUN_NOTE}` },
  servers: [{ url: `http://localhost:${PORT}` }],
  paths: {
    '/v1/run': {
      post: {
        summary: 'Run a free Finviz handler',
        description: RUN_NOTE,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['endpoint'],
                properties: {
                  endpoint: { type: 'string', enum: ENDPOINTS.map((e) => e.id) },
                  input: { type: 'object', description: 'Endpoint input; see x-endpoints.' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: '{ ok: true, endpoint, data }' },
          400: { description: '{ ok: false, error: { code: "invalid_json", message } } — malformed JSON, body is not a JSON object, or input is not a JSON object' },
          404: { description: '{ ok: false, error: { code: "unknown_endpoint" | "not_found", message } } — unknown endpoint id or unknown route' },
          405: { description: '{ ok: false, error: { code: "method_not_allowed", message } } — /v1/run requires POST' },
          413: { description: '{ ok: false, error: { code: "payload_too_large", message } } — request body exceeds 1 MB' },
          422: { description: '{ ok: false, error: { code, message } } — handler rejected the input (ToolError); error.code names the reason' },
          500: { description: '{ ok: false, error: { code: "internal", message } } — handler crash or handler timeout' },
        },
      },
    },
  },
  'x-endpoints': ENDPOINTS.map((e) => ({ id: e.id, name: e.name, description: e.description, input: e.input })),
});

export function createServer() {
  return createHttpServer(async (req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (req.method === 'GET' && pathname === '/health') {
        return send(res, 200, { ok: true, provider: PROVIDER.id, endpoints: ENDPOINTS.length });
      }
      if (req.method === 'GET' && pathname === '/openapi.json') return send(res, 200, openapi());
      if (pathname === '/v1/run') {
        if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'use POST /v1/run');
        return await runHandler(req, res);
      }
      fail(res, 404, 'not_found', 'no such route');
    } catch (err) {
      crash(res, err);
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`${PROVIDER.id} stand-in listening on http://${HOST}:${server.address().port}`);
  });
}
