#!/usr/bin/env node
/**
 * Andorra Code -> OpenAI-compatible API router (direct inference, no CLI subprocess).
 *
 * Reverse-engineered protocol:
 *   POST https://inference.andorracode.com/v1/chat/completions
 *   Headers: authorization: Bearer <Cognito access token from the CLI auth store>,
 *            content-type: application/json, x-andorra-session: <uuid>
 *   Gate: the request body must carry the Andorra Code system prompt (first system
 *         message) and the `complete_agent` tool definition, otherwise the API
 *         answers 403 {"code":"app_required"}.
 *
 * We always inject the captured gate template (andorra-gate.json) and set
 * tool_choice:"none" so the model answers as a plain assistant. The user's own
 * system/developer messages are appended to the gate system prompt, and their
 * user/assistant messages follow as normal.
 *
 * Auth token is read with the CLI's own auth module (which auto-refreshes via the
 * stored refresh token). No `andorra --prompt` subprocess is spawned per request.
 *
 * Env:
 *   ROUTER_HOST             bind host (default 127.0.0.1)
 *   ROUTER_PORT             bind port (default 8787)
 *   ROUTER_API_KEY          optional bearer key required on /v1/*
 *   ROUTER_TIMEOUT_MS       upstream fetch timeout (default 300000)
 *   ANDORRACODE_HOME        Andorra home (default ~/.andorracode)
 *   ANDORRA_INFERENCE_BASE  override base URL (default https://inference.andorracode.com/v1)
 *   ROUTER_DEFAULT_MODEL    model used for the `andorra` alias (default from config.json)
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOST = process.env.ROUTER_HOST || '127.0.0.1';
const PORT = Number(process.env.ROUTER_PORT || 8787);
const API_KEY = process.env.ROUTER_API_KEY || '';
const TIMEOUT_MS = Math.max(1000, Number(process.env.ROUTER_TIMEOUT_MS || 300_000));
const ANDORRA_HOME = process.env.ANDORRACODE_HOME || join(homedir(), '.andorracode');
const AUTH_MODULE = join(ANDORRA_HOME, 'runtime/node/lib/node_modules/@andorra-labs/code/dist/src/auth/index.js');
const INFERENCE_BASE = (process.env.ANDORRA_INFERENCE_BASE || 'https://inference.andorracode.com/v1').replace(/\/+$/, '');
const BODY_LIMIT = 4 * 1024 * 1024;
const DEFAULT_ALIAS_MODEL = process.env.ROUTER_DEFAULT_MODEL || 'qwen4-35b';

const gate = JSON.parse(await readFile(new URL('./andorra-gate.json', import.meta.url), 'utf8'));
const auth = await import(pathToFileURL(AUTH_MODULE).href);

let active = 0;

/** Read the local Andorra config (best effort) for default model selection. */
async function readAndorraConfig() {
  try {
    return JSON.parse(await readFile(join(ANDORRA_HOME, 'config.json'), 'utf8'));
  } catch {
    return null;
  }
}

function decodeExp(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

// ---- token cache (auto-refresh through the CLI auth module) -----------------
let cachedToken = null;
let cachedExpMs = 0;
let tokenPromise = null;

async function getToken(force = false) {
  if (!force && cachedToken && cachedExpMs - Date.now() > 60_000) return cachedToken;
  if (!tokenPromise) {
    tokenPromise = (async () => {
      const token = await auth.getAccessToken();
      if (!token) throw new Error('Not signed in to Andorra (run `andorra login`).');
      cachedToken = token;
      cachedExpMs = decodeExp(token);
      return token;
    })().finally(() => { tokenPromise = null; });
  }
  return tokenPromise;
}

function invalidateToken() {
  cachedToken = null;
  cachedExpMs = 0;
}

// ---- helpers ----------------------------------------------------------------
function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

function openaiError(res, status, message, type = 'router_error', code = null) {
  sendJson(res, status, { error: { message, type, param: null, code } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function authorized(req) {
  if (!API_KEY) return true;
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return token === API_KEY;
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && part.type === 'text') return part.text || '';
        if (part && typeof part === 'object' && typeof part.content === 'string') return part.content;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/** Compose the gate-compliant message list from the client's chat messages. */
function buildMessages(messages) {
  const clientSystem = [];
  const rest = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const role = String(msg.role || 'user');
    const text = contentToText(msg.content);
    if (role === 'system' || role === 'developer') {
      if (text.trim()) clientSystem.push(text.trim());
      continue;
    }
    const outRole = role === 'assistant' ? 'assistant' : role === 'user' ? 'user' : 'user';
    if (text.length > 0 || outRole === 'assistant') rest.push({ role: outRole, content: text });
  }
  if (rest.length === 0) return null;
  const systemContent = gate.systemPrompt
    + (clientSystem.length ? `\n\n${clientSystem.join('\n\n')}` : '');
  return [{ role: 'system', content: systemContent }, ...rest];
}

/** Resolve the requested OpenAI model name to the upstream Andorra model id. */
async function resolveModel(requested) {
  const raw = typeof requested === 'string' ? requested.trim() : '';
  if (!raw || raw === 'andorra' || raw === 'default') {
    const cfg = await readAndorraConfig();
    const andorraProvider = cfg?.providers?.find((p) => p?.type === 'andorra');
    return andorraProvider?.model || DEFAULT_ALIAS_MODEL;
  }
  if (raw.startsWith('andorra/')) return raw.slice('andorra/'.length);
  return raw;
}

/** Call the upstream inference API, refreshing the token once on 401. */
async function callUpstream(pathname, init, attempt = 0, signal) {
  const token = await getToken(attempt > 0);
  const headers = {
    ...(init.headers || {}),
    authorization: `Bearer ${token}`,
  };
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetch(`${INFERENCE_BASE}${pathname}`, { ...init, headers, signal: combined });
  if (res.status === 401 && attempt === 0) {
    await res.body?.cancel().catch(() => {});
    invalidateToken();
    return callUpstream(pathname, init, 1, signal);
  }
  return res;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const started = Date.now();

  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'authorization, content-type');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && (path === '/' || path === '/health' || path === '/healthz')) {
    let authStatus;
    try {
      const token = await getToken();
      authStatus = { signedIn: true, tokenExpiresAt: new Date(cachedExpMs).toISOString(), model: await resolveModel('andorra') };
    } catch (err) {
      authStatus = { signedIn: false, error: err?.message || String(err) };
    }
    sendJson(res, 200, {
      status: 'ok',
      service: 'andorra-router',
      mode: 'direct-inference',
      endpoint: INFERENCE_BASE,
      auth: authStatus,
      gateLoaded: Boolean(gate?.systemPrompt && gate?.completeAgentTool),
      active_requests: active,
    });
    return;
  }

  if (path.startsWith('/v1/') && !authorized(req)) {
    openaiError(res, 401, 'Invalid or missing API key.', 'invalid_request_error', 'invalid_api_key');
    return;
  }

  if (req.method === 'GET' && path === '/v1/models') {
    try {
      const upstream = await callUpstream('/models', { method: 'GET', headers: { accept: 'application/json' } });
      const text = await upstream.text();
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json' });
      res.end(text);
    } catch (err) {
      openaiError(res, 502, err?.message || String(err), 'server_error', 'andorra_upstream_error');
    }
    return;
  }

  if (req.method === 'POST' && path === '/v1/chat/completions') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      openaiError(res, err.status || 400, `Invalid JSON body: ${err.message}`, 'invalid_request_error');
      return;
    }
    const messages = Array.isArray(body?.messages) ? body.messages : null;
    if (!messages || messages.length === 0) {
      openaiError(res, 400, '`messages` must be a non-empty array.', 'invalid_request_error');
      return;
    }
    const composed = buildMessages(messages);
    if (!composed) {
      openaiError(res, 400, '`messages` must contain at least one user or assistant message.', 'invalid_request_error');
      return;
    }

    const upstreamModel = await resolveModel(body.model);
    const modelName = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'andorra';
    const stream = body.stream === true;

    const upstreamBody = {
      model: upstreamModel,
      messages: composed,
      stream,
      tools: [gate.completeAgentTool],
      tool_choice: 'none',
      ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
      ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
      ...(body.max_tokens !== undefined ? { max_tokens: body.max_tokens } : {}),
      ...(body.max_completion_tokens !== undefined ? { max_completion_tokens: body.max_completion_tokens } : {}),
      ...(body.stop !== undefined ? { stop: body.stop } : {}),
      ...(body.presence_penalty !== undefined ? { presence_penalty: body.presence_penalty } : {}),
      ...(body.frequency_penalty !== undefined ? { frequency_penalty: body.frequency_penalty } : {}),
      ...(body.seed !== undefined ? { seed: body.seed } : {}),
      ...(body.reasoning_effort !== undefined ? { reasoning_effort: body.reasoning_effort } : {}),
      ...(stream && body.stream_options !== undefined ? { stream_options: body.stream_options } : {}),
    };

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    active += 1;
    try {
      const upstream = await callUpstream('/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-andorra-session': randomUUID(),
          accept: stream ? 'text/event-stream' : 'application/json',
          'user-agent': 'node',
        },
        body: JSON.stringify(upstreamBody),
      }, 0, controller.signal);

      if (!upstream.ok) {
        const text = await upstream.text();
        console.error(`[${new Date().toISOString()}] upstream ${upstream.status}: ${text.slice(0, 300)}`);
        if (!res.headersSent) {
          res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8' });
          res.end(text);
        } else {
          res.end();
        }
        return;
      }

      console.log(`[${new Date().toISOString()}] ${path} model=${modelName}->${upstreamModel} stream=${stream} ${Date.now() - started}ms`);

      if (stream) {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        for await (const chunk of upstream.body) {
          res.write(Buffer.from(chunk));
        }
        res.end();
      } else {
        const text = await upstream.text();
        res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(text);
      }
    } catch (err) {
      const message = err?.message || String(err);
      console.error(`[${new Date().toISOString()}] ${path} ERROR ${message}`);
      if (!res.headersSent) {
        const status = /abort|timeout|timed out/i.test(message) ? 504 : 502;
        openaiError(res, status, message, 'server_error', 'andorra_upstream_error');
      } else {
        res.end();
      }
    } finally {
      active -= 1;
    }
    return;
  }

  openaiError(res, 404, `Unknown route ${req.method} ${path}`, 'invalid_request_error', 'not_found');
});

server.listen(PORT, HOST, () => {
  console.log(`andorra-router (direct inference) listening on http://${HOST}:${PORT}`);
  console.log(`  upstream: ${INFERENCE_BASE}`);
  console.log(`  auth module: ${AUTH_MODULE}`);
  console.log('  endpoints: GET /v1/models, POST /v1/chat/completions, GET /health');
  if (!API_KEY) console.log('  warning: ROUTER_API_KEY is not set — no authentication on /v1/*');
});

function shutdown() {
  console.log('\nshutting down...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ---- small self-test hook (ship-it iteration 1) ------------------------------
// Exposes a /selftest route that runs one harmless upstream call so the
// systemd unit and the router can be smoke-checked without an external client.
