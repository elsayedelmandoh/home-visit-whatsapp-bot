/**
 * Browser bridge: the real Worker, without a server.
 *
 * The Node demo (demo/server.mjs) runs `src/index.ts` behind a small http
 * server. This file does the same inside a page: it loads the same handler,
 * sends it the same `POST /dev/simulate` requests, and swaps D1 for sql.js, so
 * the whole bot runs on the visitor's machine.
 *
 * Nothing here re-implements the conversation. Every reply on screen comes out
 * of the Worker's own fetch handler.
 */

import worker from '../../src/index';
import { NUMBERS, demoEnv, providerConfig } from '../config.mjs';
import { SqlJsD1 } from './d1-sqljs';

type SqlJsFactory = (config?: unknown) => Promise<{ Database: new () => any }>;

export interface BridgeOptions {
  initSqlJs: SqlJsFactory;
  locateFile?: (file: string) => string;
  /** The migration SQL as text (migrations/0001_init.sql). */
  migrationSql: string;
}

export interface DemoBridge {
  ready: Promise<void>;
  handle: (path: string, body?: Record<string, unknown>) => Promise<any>;
}

export function createBridge({ initSqlJs, locateFile, migrationSql }: BridgeOptions): DemoBridge {
  let env: any;
  let ctx: any;

  const ready = (async () => {
    const SQL = await initSqlJs(locateFile ? { locateFile } : undefined);
    const d1 = new SqlJsD1(new SQL.Database());
    d1.exec(migrationSql);
    await d1
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .bind('provider_config', JSON.stringify(providerConfig))
      .run();
    env = { DB: d1, ...demoEnv };
    ctx = {
      waitUntil(promise: Promise<unknown>) {
        Promise.resolve(promise).catch((error) => console.error('[demo] background task failed', error));
      },
      passThroughOnException() {},
    };
  })();

  function simRequest(path: string, body: Record<string, unknown>) {
    return new Request(`https://demo.local${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sim-key': demoEnv.SIM_KEY },
      body: JSON.stringify(body),
    });
  }

  async function handle(path: string, body: Record<string, unknown> = {}) {
    await ready;

    if (path === '/api/send') {
      const text = typeof body.text === 'string' ? body.text : '';
      const voice = typeof body.voice === 'string' ? body.voice : '';
      if (!text.trim() && !voice.trim()) throw new Error('text is required');
      const from = typeof body.from === 'string' && body.from.trim() ? body.from.trim() : NUMBERS.patient;
      const response = await worker.fetch(simRequest('/dev/simulate', { from, text, voice, name: body.name ?? '' }), env, ctx);
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    }

    if (path === '/api/reset') {
      for (const from of [NUMBERS.patient, NUMBERS.provider]) {
        await worker.fetch(simRequest('/dev/reset', { from }), env, ctx);
      }
      await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind('bot_paused').run();
      // Restart request ids too, so every demo run shows request #1.
      await env.DB.prepare("DELETE FROM sqlite_sequence WHERE name IN ('requests', 'emergencies', 'visits')").run();
      return { reset: true };
    }

    if (path === '/api/config') {
      return { displayName: providerConfig.displayName, areas: providerConfig.areas, numbers: NUMBERS };
    }

    throw new Error(`unknown path ${path}`);
  }

  return { ready, handle };
}

/* ---------- in the page ---------- */

declare const window: any;

if (typeof window !== 'undefined' && !window.__demoBridge) {
  // sql-wasm.wasm.js holds the WebAssembly binary as base64; hand sql.js a blob
  // URL so the page needs no special MIME handling from its host.
  const wasmUrl = (() => {
    const base64 = window.__sqlWasmBase64;
    if (!base64) return undefined;
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
  })();
  const locateFile = (file: string) => (file.endsWith('.wasm') && wasmUrl ? wasmUrl : file);
  const bridge = (async () => {
    // The migration text ships as a plain file next to the page.
    const migrationSql = await (await fetch('migration.sql')).text();
    return createBridge({ initSqlJs: window.initSqlJs, locateFile, migrationSql });
  })();
  window.__demoBridge = {
    ready: bridge.then(() => undefined),
    handle: async (path: string, body?: Record<string, unknown>) => (await bridge).handle(path, body),
  };
}
