/**
 * Dry-run endpoint: try the whole conversation before a WhatsApp number exists.
 *
 * Why it exists: the bot cannot be tested end to end until the Meta app, the
 * test number and a token are in place. This route runs the same handler the
 * webhook runs, but it collects the replies instead of sending them, so the
 * conversation, the state machine, the emergency path and the provider alerts
 * can all be checked against the real deployed database.
 *
 * Safety:
 *   - the route answers 404 unless SIM_KEY is set on the worker and the caller
 *     sends it as the x-sim-key header, so it is invisible by default;
 *   - nothing is ever sent to WhatsApp or Telegram from here, because the
 *     handler writes into a sink instead of calling the send functions;
 *   - it only ever touches rows whose wa_id is the test number the caller
 *     passes, and /dev/reset deletes those rows again.
 *
 * Turn it off by removing the SIM_KEY secret.
 */

import { deleteNumber } from './db';
import { safeEqual } from './whatsapp';

/** Where a dry run collects what the bot would have said. */
export interface Sink {
  replies: string[];
  alerts: string[];
  /**
   * The same replies with the number each one was addressed to. A provider
   * command produces two (one to the patient, one back to her), so a dry run
   * that only kept `replies` could not tell them apart.
   */
  outbox?: Array<{ to: string; text: string }>;
}

export interface SimEnv {
  SIM_KEY?: string;
}

export interface SimInput {
  from: string;
  text: string;
  name: string;
  /**
   * Simulates a voice note: the transcript the audio would have produced. The
   * demo has no audio file and no speech model, but everything after the
   * transcription is the real handler.
   */
  voice: string;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** True only when SIM_KEY is configured and the request presents it. */
export function simAllowed(env: SimEnv, request: Request): boolean {
  const key = env.SIM_KEY;
  if (!key) return false;
  const given = request.headers.get('x-sim-key') ?? '';
  return given.length === key.length && safeEqual(given, key);
}

/**
 * Read { from, text, name }. `text` may be empty: /dev/reset only needs `from`.
 * Returns null on bad JSON or a missing number.
 */
export async function parseSim(request: Request): Promise<SimInput | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const raw = body as { from?: unknown; text?: unknown; name?: unknown; voice?: unknown };
  const from = typeof raw.from === 'string' ? raw.from.trim() : '';
  if (!from) return null;
  return {
    from,
    text: typeof raw.text === 'string' ? raw.text.trim() : '',
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    voice: typeof raw.voice === 'string' ? raw.voice.trim() : '',
  };
}

/** Delete every row a dry run created for one number. */
export async function resetNumber(db: D1Database, from: string): Promise<void> {
  await deleteNumber(db, from);
}
