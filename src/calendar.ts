/**
 * The calendar a confirmed visit goes into.
 *
 * A confirmed visit used to live only in the bot's own table. Now it can also be
 * an event on the provider's Google Calendar, and a slot that already has an
 * event is refused instead of booked twice.
 *
 * The credential is a Google service account, which needs no card and no paid
 * tier: she creates the service account once, shares her calendar with its
 * address, and the Worker signs a JWT with the service account key to read and
 * write that one calendar. Nothing is stored except the key, which arrives as a
 * Worker secret and never enters the repository.
 *
 * Three clients share one interface:
 *   - `google`  the real calendar, over the Calendar API (freeBusy + events.insert)
 *   - `local`   the `visits` table in D1, used by the demo and by a deployment
 *               with no Google credentials. It only knows visits the bot booked
 *               itself, which is still enough to stop booking the same slot twice.
 *   - `off`     no calendar at all: confirming works exactly as it did before.
 */

export interface CalendarEnv {
  GOOGLE_SA_JSON?: string;
  GOOGLE_CALENDAR_ID?: string;
  CALENDAR_MODE?: string;
  VISIT_MINUTES?: string;
  DB?: D1Database;
}

export interface ServiceAccount {
  clientEmail: string;
  privateKey: string;
}

export interface BusyInterval {
  start: string;
  end: string;
  summary?: string;
}

export interface Visit {
  requestId: number;
  /** The patient's WhatsApp number, kept on the bot's own visit row so it can be deleted with the rest. */
  waId?: string;
  summary: string;
  description: string;
  location?: string;
  startIso: string;
  endIso: string;
  timeZone: string;
}

export interface CreatedEvent {
  id: string;
  htmlLink?: string;
}

export interface CalendarClient {
  readonly mode: 'google' | 'local' | 'off';
  /** Every interval that overlaps the window. Nothing about what is in it. */
  busy(startIso: string, endIso: string): Promise<BusyInterval[]>;
  create(visit: Visit): Promise<CreatedEvent>;
}

const SCOPE = 'https://www.googleapis.com/auth/calendar';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';

export function base64url(input: string | Uint8Array): string {
  let binary: string;
  if (typeof input === 'string') {
    binary = input;
  } else {
    binary = '';
    const chunk = 8192;
    for (let i = 0; i < input.length; i += chunk) {
      binary += String.fromCharCode(...input.subarray(i, i + chunk));
    }
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The PEM Google hands out is PKCS#8; WebCrypto wants the DER bytes. */
export function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function parseServiceAccount(json: string | undefined): ServiceAccount | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { client_email?: unknown; private_key?: unknown };
    if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') return null;
    if (!parsed.client_email || !parsed.private_key.includes('PRIVATE KEY')) return null;
    return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
  } catch {
    return null;
  }
}

export function buildJwtClaims(clientEmail: string, nowSeconds: number): Record<string, string | number> {
  return {
    iss: clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
}

export async function signJwt(sa: ServiceAccount, nowSeconds: number): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify(buildJwtClaims(sa.clientEmail, nowSeconds)));
  const signingInput = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64url(new Uint8Array(signature))}`;
}

/** One token per isolate per calendar; it lasts an hour and is cheap to re-mint. */
let tokenCache: { key: string; value: string; expiresAt: number } | null = null;

async function accessToken(
  sa: ServiceAccount,
  calendarId: string,
  fetchImpl: typeof fetch,
  now: number,
): Promise<string> {
  const cacheKey = `${sa.clientEmail}|${calendarId}`;
  if (tokenCache && tokenCache.key === cacheKey && tokenCache.expiresAt > now + 60_000) {
    return tokenCache.value;
  }
  const assertion = await signJwt(sa, Math.floor(now / 1000));
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });
  if (!res.ok) throw new Error(`google token ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('google token: no access_token');
  const ttl = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  tokenCache = { key: cacheKey, value: data.access_token, expiresAt: now + ttl * 1000 };
  return data.access_token;
}

/**
 * What is already booked in the bot's own calendar, from `freeBusy`.
 *
 * `freeBusy` answers one question, "is this slot taken", and answers it with
 * intervals only: no titles, no descriptions, no names. That is on purpose. The
 * bot used to read the events themselves so a refusal could name the visit that
 * was there, which put a patient's name inside a reply the bot could send to
 * someone else. The calendar the bot writes to is now its own, and a refusal
 * says only that the slot is taken.
 *
 * An unreadable calendar comes back from `freeBusy` as an error inside a 200,
 * not as a failed request, so that case is raised: a calendar that cannot be
 * read has to stop the booking instead of looking like a free slot.
 */
export function busyFromFreeBusy(payload: unknown, calendarId: string): BusyInterval[] {
  const body = payload as {
    calendars?: Record<string, { busy?: Array<{ start?: string; end?: string }>; errors?: unknown[] }>;
  };
  const entry = body?.calendars?.[calendarId];
  if (!entry) return [];
  if (Array.isArray(entry.errors) && entry.errors.length > 0) {
    throw new Error('freeBusy: the calendar could not be read');
  }
  return (entry.busy ?? [])
    .map((slot) => (slot.start && slot.end ? { start: slot.start, end: slot.end } : null))
    .filter((slot): slot is BusyInterval => slot !== null);
}

export function buildEventBody(visit: Visit): Record<string, unknown> {
  return {
    summary: visit.summary,
    location: visit.location ?? '',
    description: visit.description,
    start: { dateTime: visit.startIso, timeZone: visit.timeZone },
    end: { dateTime: visit.endIso, timeZone: visit.timeZone },
    source: { title: 'Service Provider Assistant', url: 'https://github.com/elsayedelmandoh/service-provider-assistant' },
  };
}

/** Half-open overlap: a visit ending at 17:00 does not clash with one starting then. */
export function overlaps(aStartIso: string, aEndIso: string, bStartIso: string, bEndIso: string): boolean {
  return new Date(aStartIso).getTime() < new Date(bEndIso).getTime()
    && new Date(bStartIso).getTime() < new Date(aEndIso).getTime();
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

export function visitMinutes(env: CalendarEnv): number {
  const parsed = Number(env.VISIT_MINUTES);
  return Number.isFinite(parsed) && parsed >= 15 && parsed <= 240 ? parsed : 60;
}

export class GoogleCalendar implements CalendarClient {
  readonly mode = 'google' as const;

  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly sa: ServiceAccount,
    private readonly calendarId: string,
    fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    // Call `fetch` as a plain function. In workerd, invoking it as a method
    // (`this.fetchImpl(...)`) throws "Illegal invocation: function called with
    // incorrect this reference", which would fail every calendar call in the
    // deployed Worker while the unit tests, using a fake fetch, stayed green.
    this.fetchImpl = (input, init) => fetchImpl(input, init);
  }

  private async auth(): Promise<string> {
    return accessToken(this.sa, this.calendarId, this.fetchImpl, this.now());
  }

  async busy(startIso: string, endIso: string): Promise<BusyInterval[]> {
    const token = await this.auth();
    const res = await this.fetchImpl(`${API}/freeBusy`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ timeMin: startIso, timeMax: endIso, items: [{ id: this.calendarId }] }),
    });
    if (!res.ok) throw new Error(`freeBusy ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return busyFromFreeBusy(await res.json(), this.calendarId);
  }

  async create(visit: Visit): Promise<CreatedEvent> {
    const token = await this.auth();
    const res = await this.fetchImpl(`${API}/calendars/${encodeURIComponent(this.calendarId)}/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(buildEventBody(visit)),
    });
    if (!res.ok) throw new Error(`events.insert ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { id?: unknown; htmlLink?: unknown };
    if (typeof data.id !== 'string' || !data.id) throw new Error('events.insert: no event id');
    return { id: data.id, htmlLink: typeof data.htmlLink === 'string' ? data.htmlLink : undefined };
  }
}

/**
 * The bot's own book of visits, in D1. It cannot see events she added by hand,
 * so a deployment that has Google credentials should use those; this keeps the
 * demo, the tests and a credentials-free deployment honest instead of pretending
 * the calendar was checked.
 */
export class LocalCalendar implements CalendarClient {
  readonly mode = 'local' as const;

  constructor(private readonly db: D1Database) {}

  async busy(startIso: string, endIso: string): Promise<BusyInterval[]> {
    const { results } = await this.db
      .prepare('SELECT summary, start_at, end_at FROM visits WHERE start_at < ? AND end_at > ? ORDER BY start_at')
      .bind(endIso, startIso)
      .all<{ summary: string | null; start_at: string; end_at: string }>();
    return (results ?? []).map((row) => ({
      start: row.start_at,
      end: row.end_at,
      ...(row.summary ? { summary: row.summary } : {}),
    }));
  }

  async create(visit: Visit): Promise<CreatedEvent> {
    const res = await this.db
      .prepare(
        `INSERT INTO visits (request_id, wa_id, summary, start_at, end_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(visit.requestId, visit.waId ?? null, visit.summary, visit.startIso, visit.endIso, Date.now())
      .run();
    return { id: `local-${Number(res.meta.last_row_id ?? 0)}` };
  }
}

export class OffCalendar implements CalendarClient {
  readonly mode = 'off' as const;

  async busy(): Promise<BusyInterval[]> {
    return [];
  }

  async create(): Promise<CreatedEvent> {
    throw new Error('no calendar configured');
  }
}

export function calendarFor(env: CalendarEnv): CalendarClient {
  const wanted = (env.CALENDAR_MODE ?? 'auto').trim().toLowerCase();
  if (wanted === 'off') return new OffCalendar();

  const sa = parseServiceAccount(env.GOOGLE_SA_JSON);
  const googleReady = Boolean(sa && env.GOOGLE_CALENDAR_ID);
  if (wanted === 'google') return googleReady ? new GoogleCalendar(sa as ServiceAccount, env.GOOGLE_CALENDAR_ID as string) : new OffCalendar();
  if (wanted === 'local') return env.DB ? new LocalCalendar(env.DB) : new OffCalendar();
  if (googleReady) return new GoogleCalendar(sa as ServiceAccount, env.GOOGLE_CALENDAR_ID as string);
  if (env.DB) return new LocalCalendar(env.DB);
  return new OffCalendar();
}
