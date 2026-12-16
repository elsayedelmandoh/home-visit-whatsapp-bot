/**
 * Demo server: the real Worker, without WhatsApp.
 *
 * The point of this file is what it does NOT do. It does not re-implement the
 * conversation, and it does not mock the replies. It loads `src/index.ts` - the
 * same entry point Cloudflare runs - and calls its `fetch` handler with a
 * `POST /dev/simulate` request, which is the dry-run route the deployed Worker
 * already exposes. The replies the page shows are the ones the real handler
 * produced; the requests it saves go into a real SQLite database through the
 * same SQL.
 *
 * Two things are replaced, and only two:
 *   - D1 becomes a local SQLite file (demo/d1.mjs);
 *   - the Cloud API sender is never reached, because the dry-run route writes
 *     into a sink instead of calling WhatsApp.
 *
 * Run: npm run demo   ->   http://localhost:8787
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import worker from '../src/index.ts';
import { NUMBERS, demoEnv, providerConfig } from './config.mjs';
import { DemoD1 } from './d1.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const publicDir = join(here, 'public');
const port = Number(process.env.PORT ?? 8787);

const db = new DemoD1();
for (const file of ['0001_init.sql', '0002_calendar.sql']) {
  db.exec(await readFile(join(here, '..', 'migrations', file), 'utf8'));
}
db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
  'provider_config',
  JSON.stringify(providerConfig),
);

const env = { DB: db, ...demoEnv };
const ctx = {
  waitUntil(promise) {
    Promise.resolve(promise).catch((error) => console.error('[demo] background task failed', error));
  },
  passThroughOnException() {},
};

/** Every reply the demo makes goes through the Worker's own fetch handler. */
async function callWorker(request) {
  return worker.fetch(request, env, ctx);
}

function simRequest(body) {
  return new Request('http://demo.local/dev/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sim-key': demoEnv.SIM_KEY },
    body: JSON.stringify(body),
  });
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

async function serveStatic(res, pathname) {
  const relative = normalize(pathname === '/' ? 'index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
  const file = join(publicDir, relative);
  if (!file.startsWith(publicDir)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://demo.local');

  try {
    if (req.method === 'POST' && url.pathname === '/api/send') {
      const body = await readJson(req);
      const hasText = Boolean(body && typeof body.text === 'string' && body.text.trim());
      const hasVoice = Boolean(body && typeof body.voice === 'string' && body.voice.trim());
      if (!body || (!hasText && !hasVoice)) {
        return sendJson(res, 400, { error: 'text is required' });
      }
      const from = typeof body.from === 'string' && body.from.trim() ? body.from.trim() : NUMBERS.patient;
      // `voice` is the transcript a voice note would have produced; the demo has
      // no audio file and no speech model, and everything after the
      // transcription is the real handler.
      const voice = typeof body.voice === 'string' ? body.voice : '';
      const response = await callWorker(simRequest({ from, text: body.text, voice, name: body.name ?? '' }));
      if (!response.ok) return sendJson(res, response.status, { error: await response.text() });
      return sendJson(res, 200, await response.json());
    }

    if (req.method === 'POST' && url.pathname === '/api/reset') {
      for (const from of [NUMBERS.patient, NUMBERS.provider]) {
        const request = new Request('http://demo.local/dev/reset', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sim-key': demoEnv.SIM_KEY },
          body: JSON.stringify({ from }),
        });
        await callWorker(request);
      }
      db.prepare('DELETE FROM settings WHERE key = ?').run('bot_paused');
      // Restart request ids too, so every demo run shows request #1.
      db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('requests', 'emergencies', 'visits')").run();
      return sendJson(res, 200, { reset: true });
    }

    if (url.pathname === '/api/health') {
      const response = await callWorker(new Request('http://demo.local/health'));
      return sendJson(res, response.status, await response.json());
    }

    if (url.pathname === '/api/config') {
      return sendJson(res, 200, {
        displayName: providerConfig.displayName,
        areas: providerConfig.areas,
        numbers: NUMBERS,
      });
    }

    if (req.method === 'GET') return serveStatic(res, url.pathname);
    return sendJson(res, 404, { error: 'not found' });
  } catch (error) {
    console.error('[demo]', error);
    return sendJson(res, 500, { error: String(error?.message ?? error) });
  }
});

server.listen(port, () => {
  console.log(`Demo running: http://localhost:${port}`);
  console.log('Synthetic data only. No WhatsApp number, no Meta app, no network calls.');
});
