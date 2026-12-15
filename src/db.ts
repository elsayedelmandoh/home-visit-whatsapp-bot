/**
 * D1 access layer. Every query the bot needs, in one place, so the handlers
 * stay readable and the SQL stays reviewable.
 */

import type { FlowState, RequestData, Session } from './flow';
import { sameNumber } from './triage';

export interface RequestRow {
  id: number;
  wa_id: string;
  name: string | null;
  phone: string | null;
  area: string | null;
  address: string | null;
  service: string | null;
  wanted_time: string | null;
  notes: string | null;
  status: string;
  confirmed_at: string | null;
  visit_at: string | null;
  event_id: string | null;
  event_link: string | null;
  reminded_24h: number;
  reminded_1h: number;
  created_at: number;
  updated_at: number;
}

export async function getSession(db: D1Database, waId: string): Promise<Session | null> {
  const row = await db
    .prepare('SELECT wa_id, state, data, paused_until FROM sessions WHERE wa_id = ?')
    .bind(waId)
    .first<{ wa_id: string; state: string; data: string; paused_until: number | null }>();
  if (!row) return null;
  let data: RequestData = {};
  try {
    data = JSON.parse(row.data) as RequestData;
  } catch {
    data = {};
  }
  return {
    waId: row.wa_id,
    state: row.state as FlowState,
    data,
    pausedUntil: row.paused_until ?? null,
  };
}

export async function saveSession(db: D1Database, session: Session): Promise<void> {
  await db
    .prepare(
      `INSERT INTO sessions (wa_id, state, data, paused_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(wa_id) DO UPDATE SET
         state = excluded.state,
         data = excluded.data,
         paused_until = excluded.paused_until,
         updated_at = excluded.updated_at`,
    )
    .bind(session.waId, session.state, JSON.stringify(session.data), session.pausedUntil, Date.now())
    .run();
}

export async function pauseSession(db: D1Database, waId: string, until: number): Promise<void> {
  await db
    .prepare('UPDATE sessions SET paused_until = ?, updated_at = ? WHERE wa_id = ?')
    .bind(until, Date.now(), waId)
    .run();
}

/** True when the number is on the provider's no-reply list (family, friends). */
export async function isMuted(db: D1Database, waId: string): Promise<boolean> {
  const { results } = await db.prepare('SELECT number FROM muted_numbers').all<{ number: string }>();
  return (results ?? []).some((row) => sameNumber(row.number, waId));
}

export async function muteNumber(db: D1Database, number: string, reason = ''): Promise<void> {
  await db
    .prepare('INSERT OR REPLACE INTO muted_numbers (number, reason, created_at) VALUES (?, ?, ?)')
    .bind(number, reason, Date.now())
    .run();
}

/** Delete everything stored about one number. Used by the provider and by the patient's own request. */
export async function deleteNumber(db: D1Database, waId: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE wa_id = ?').bind(waId),
    db.prepare('DELETE FROM requests WHERE wa_id = ?').bind(waId),
    db.prepare('DELETE FROM message_log WHERE wa_id = ?').bind(waId),
    db.prepare('DELETE FROM emergencies WHERE wa_id = ?').bind(waId),
    db.prepare('DELETE FROM visits WHERE wa_id = ?').bind(waId),
  ]);
}

export async function createRequest(db: D1Database, waId: string, data: RequestData): Promise<number> {
  const now = Date.now();
  const res = await db
    .prepare(
      `INSERT INTO requests (wa_id, name, phone, area, address, service, wanted_time, notes, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
    )
    .bind(
      waId,
      data.name ?? null,
      data.phone ?? waId,
      data.area ?? null,
      data.address ?? null,
      data.service ?? null,
      data.wantedTime ?? null,
      data.notes ?? null,
      now,
      now,
    )
    .run();
  return Number(res.meta.last_row_id ?? 0);
}

export async function setRequestStatus(
  db: D1Database,
  id: number,
  status: string,
  confirmedAt: string | null = null,
): Promise<void> {
  await db
    .prepare('UPDATE requests SET status = ?, confirmed_at = COALESCE(?, confirmed_at), updated_at = ? WHERE id = ?')
    .bind(status, confirmedAt, Date.now(), id)
    .run();
}

/** The confirmed visit time and the calendar event it became. */
export async function setRequestVisit(
  db: D1Database,
  id: number,
  visit: { startIso: string; eventId: string; eventLink?: string },
): Promise<void> {
  await db
    .prepare('UPDATE requests SET visit_at = ?, event_id = ?, event_link = ?, updated_at = ? WHERE id = ?')
    .bind(visit.startIso, visit.eventId, visit.eventLink ?? null, Date.now(), id)
    .run();
}

export async function getRequest(db: D1Database, id: number): Promise<RequestRow | null> {
  return db.prepare('SELECT * FROM requests WHERE id = ?').bind(id).first<RequestRow>();
}

export async function logMessage(db: D1Database, waId: string, direction: 'in' | 'out' | 'alert', body: string): Promise<void> {
  await db
    .prepare('INSERT INTO message_log (wa_id, direction, body, created_at) VALUES (?, ?, ?, ?)')
    .bind(waId, direction, body.slice(0, 1000), Date.now())
    .run();
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

/** Confirmed visits whose reminder is due and not yet sent. */
export async function dueReminders(
  db: D1Database,
  horizonIso: string,
  alreadyRemindedColumn: 'reminded_24h' | 'reminded_1h',
): Promise<RequestRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM requests
       WHERE status = 'confirmed'
         AND COALESCE(visit_at, confirmed_at) IS NOT NULL
         AND COALESCE(visit_at, confirmed_at) <= ?
         AND ${alreadyRemindedColumn} = 0`,
    )
    .bind(horizonIso)
    .all<RequestRow>();
  return results ?? [];
}

export async function markReminded(db: D1Database, id: number, column: 'reminded_24h' | 'reminded_1h'): Promise<void> {
  await db.prepare(`UPDATE requests SET ${column} = 1, updated_at = ? WHERE id = ?`).bind(Date.now(), id).run();
}
