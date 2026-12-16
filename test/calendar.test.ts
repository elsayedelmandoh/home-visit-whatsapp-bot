import { describe, expect, it } from 'vitest';
import {
  GoogleCalendar,
  LocalCalendar,
  base64url,
  buildEventBody,
  buildJwtClaims,
  busyFromFreeBusy,
  calendarFor,
  overlaps,
  parseServiceAccount,
  pemToArrayBuffer,
  signJwt,
  visitMinutes,
  addMinutes,
  type Visit,
} from '../src/calendar';

const visit: Visit = {
  requestId: 12,
  waId: '201000000001',
  summary: 'حقنة عضل — محمد',
  description: 'طلب #12',
  location: 'شارع الجيش',
  startIso: '2026-12-17T14:00:00.000Z',
  endIso: '2026-12-17T15:00:00.000Z',
  timeZone: 'Africa/Cairo',
};

/** A throwaway key pair, generated per run: nothing real is in the repository. */
async function testKeyPair() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  const body = btoa(String.fromCharCode(...pkcs8)).replace(/(.{64})/g, '$1\n');
  const pem = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
  return { pair, pem };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('service account parsing', () => {
  it('reads the two fields a JWT needs', async () => {
    const { pem } = await testKeyPair();
    const sa = parseServiceAccount(JSON.stringify({ client_email: 'bot@project.iam.gserviceaccount.com', private_key: pem }));
    expect(sa?.clientEmail).toBe('bot@project.iam.gserviceaccount.com');
    expect(sa?.privateKey).toContain('PRIVATE KEY');
  });

  it('refuses what cannot work', () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount('not json')).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: 'x' }))).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: 'x', private_key: 'nope' }))).toBeNull();
  });

  it('turns the PEM into DER bytes', async () => {
    const { pem } = await testKeyPair();
    expect(pemToArrayBuffer(pem).byteLength).toBeGreaterThan(1000);
  });
});

describe('jwt', () => {
  it('claims the calendar scope for the right audience', () => {
    const claims = buildJwtClaims('bot@project.iam.gserviceaccount.com', 1_000_000);
    expect(claims.scope).toBe('https://www.googleapis.com/auth/calendar');
    expect(claims.aud).toBe('https://oauth2.googleapis.com/token');
    expect(claims.exp).toBe(1_003_600);
  });

  it('signs a token Google can verify', async () => {
    const { pair, pem } = await testKeyPair();
    const jwt = await signJwt({ clientEmail: 'bot@project.iam.gserviceaccount.com', privateKey: pem }, 1_000_000);
    const [header, payload, signature] = jwt.split('.');
    expect(jwt.split('.')).toHaveLength(3);
    expect(JSON.parse(atob((header ?? '').replace(/-/g, '+').replace(/_/g, '/'))).alg).toBe('RS256');
    expect(JSON.parse(atob((payload ?? '').replace(/-/g, '+').replace(/_/g, '/'))).iss).toBe(
      'bot@project.iam.gserviceaccount.com',
    );

    const bytes = Uint8Array.from(atob((signature ?? '').replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      pair.publicKey,
      bytes,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(valid).toBe(true);
  });

  it('base64url has no padding and no plus signs', () => {
    expect(base64url('a+b/c?')).not.toMatch(/[+/=]/);
  });
});

describe('reading the day', () => {
  it('keeps the busy intervals and nothing else', () => {
    const payload = {
      calendars: {
        'cal-1': { busy: [{ start: '2026-12-17T14:00:00+02:00', end: '2026-12-17T15:00:00+02:00' }] },
      },
    };
    expect(busyFromFreeBusy(payload, 'cal-1')).toEqual([
      { start: '2026-12-17T14:00:00+02:00', end: '2026-12-17T15:00:00+02:00' },
    ]);
  });

  it('never carries a title, a description or a name', () => {
    const payload = {
      calendars: {
        'cal-1': {
          busy: [
            {
              start: '2026-12-17T14:00:00+02:00',
              end: '2026-12-17T15:00:00+02:00',
              summary: 'غيار على جرح — منى',
              description: 'طلب #7',
            },
          ],
        },
      },
    };
    const busy = busyFromFreeBusy(payload, 'cal-1');
    expect(Object.keys(busy[0] ?? {}).sort()).toEqual(['end', 'start']);
    expect(JSON.stringify(busy)).not.toContain('منى');
  });

  it('treats an unreadable calendar as a failure, not as a free slot', () => {
    const payload = { calendars: { 'cal-1': { errors: [{ domain: 'global', reason: 'notFound' }] } } };
    expect(() => busyFromFreeBusy(payload, 'cal-1')).toThrow(/could not be read/);
  });

  it('survives an empty or broken answer', () => {
    expect(busyFromFreeBusy({}, 'cal-1')).toEqual([]);
    expect(busyFromFreeBusy(null, 'cal-1')).toEqual([]);
  });
});

describe('event body', () => {
  it('carries the time, the place and the request', () => {
    const body = buildEventBody(visit);
    expect(body.summary).toBe('حقنة عضل — محمد');
    expect(body.location).toBe('شارع الجيش');
    expect(body.start).toEqual({ dateTime: '2026-12-17T14:00:00.000Z', timeZone: 'Africa/Cairo' });
    expect(body.end).toEqual({ dateTime: '2026-12-17T15:00:00.000Z', timeZone: 'Africa/Cairo' });
    expect(String(body.description)).toContain('طلب #12');
  });
});

describe('overlaps', () => {
  it('counts a real clash and not a shared edge', () => {
    expect(overlaps('2026-12-17T14:00:00Z', '2026-12-17T15:00:00Z', '2026-12-17T14:30:00Z', '2026-12-17T15:30:00Z')).toBe(true);
    expect(overlaps('2026-12-17T14:00:00Z', '2026-12-17T15:00:00Z', '2026-12-17T15:00:00Z', '2026-12-17T16:00:00Z')).toBe(false);
    expect(overlaps('2026-12-17T14:00:00Z', '2026-12-17T15:00:00Z', '2026-12-17T09:00:00Z', '2026-12-17T10:00:00Z')).toBe(false);
  });

  it('adds the visit length', () => {
    expect(addMinutes('2026-12-17T14:00:00.000Z', 60)).toBe('2026-12-17T15:00:00.000Z');
  });

  it('keeps the visit length sane', () => {
    expect(visitMinutes({})).toBe(60);
    expect(visitMinutes({ VISIT_MINUTES: '90' })).toBe(90);
    expect(visitMinutes({ VISIT_MINUTES: '9999' })).toBe(60);
  });
});

describe('GoogleCalendar', () => {
  it('gets a token, checks the slot and creates the event', async () => {
    const { pem } = await testKeyPair();
    const sa = { clientEmail: 'bot@project.iam.gserviceaccount.com', privateKey: pem };
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      if (String(url).includes('oauth2')) {
        expect(String(init?.body)).toContain('grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer');
        return jsonResponse({ access_token: 'token-1', expires_in: 3600 });
      }
      if (String(url).includes('/freeBusy')) {
        expect(init?.method).toBe('POST');
        expect(init?.headers).toMatchObject({ authorization: 'Bearer token-1' });
        const sent = JSON.parse(String(init?.body)) as { timeMin: string; items: Array<{ id: string }> };
        expect(sent.timeMin).toBe('2026-12-17T14:00:00.000Z');
        expect(sent.items).toEqual([{ id: 'cal-1' }]);
        return jsonResponse({ calendars: { 'cal-1': { busy: [] } } });
      }
      return jsonResponse({ id: 'evt-9', htmlLink: 'https://calendar.example/evt-9' });
    }) as unknown as typeof fetch;

    const calendar = new GoogleCalendar(sa, 'cal-1', fetchImpl);
    expect(await calendar.busy(visit.startIso, visit.endIso)).toEqual([]);
    expect(await calendar.create(visit)).toEqual({ id: 'evt-9', htmlLink: 'https://calendar.example/evt-9' });
    expect(calls).toHaveLength(3);
    expect(calls[1]).toContain('/freeBusy');
    expect(calls[2]).toContain('/calendars/cal-1/events');
  });

  it('calls fetch without a receiver, the way workerd requires', async () => {
    const { pem } = await testKeyPair();
    let receiver: unknown = 'never called';
    const strictFetch = function (this: unknown, url: string | URL | Request) {
      receiver = this;
      if (String(url).includes('oauth2')) {
        return Promise.resolve(jsonResponse({ access_token: 'token-1', expires_in: 3600 }));
      }
      return Promise.resolve(jsonResponse({ calendars: { 'cal-3': { busy: [] } } }));
    } as unknown as typeof fetch;

    const calendar = new GoogleCalendar({ clientEmail: 'bot@example.com', privateKey: pem }, 'cal-3', strictFetch);
    await calendar.busy(visit.startIso, visit.endIso);
    // Called as a method, `this` is the client, and workerd rejects that with
    // "Illegal invocation" for the global fetch.
    expect(receiver).toBeUndefined();
  });

  it('fails loudly when Google refuses', async () => {
    const { pem } = await testKeyPair();
    const fetchImpl = (async () => new Response('denied', { status: 403 })) as unknown as typeof fetch;
    const calendar = new GoogleCalendar({ clientEmail: 'bot@example.com', privateKey: pem }, 'cal-2', fetchImpl);
    await expect(calendar.busy(visit.startIso, visit.endIso)).rejects.toThrow(/403/);
  });
});

describe('LocalCalendar', () => {
  const rows = [{ summary: 'زيارة قديمة', start_at: '2026-12-17T14:30:00.000Z', end_at: '2026-12-17T15:30:00.000Z' }];

  function fakeDb() {
    const inserted: unknown[][] = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              sql,
              args,
              async all() {
                return { results: rows };
              },
              async run() {
                inserted.push(args);
                return { meta: { last_row_id: 7 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    return { db, inserted };
  }

  it('reads the visits it booked itself', async () => {
    const { db } = fakeDb();
    const calendar = new LocalCalendar(db);
    const busy = await calendar.busy('2026-12-17T14:00:00.000Z', '2026-12-17T15:00:00.000Z');
    expect(busy).toEqual([{ summary: 'زيارة قديمة', start: '2026-12-17T14:30:00.000Z', end: '2026-12-17T15:30:00.000Z' }]);
  });

  it('writes the visit and the number it belongs to', async () => {
    const { db, inserted } = fakeDb();
    const calendar = new LocalCalendar(db);
    expect(await calendar.create(visit)).toEqual({ id: 'local-7' });
    expect(inserted[0]?.[1]).toBe('201000000001');
  });
});

describe('calendarFor', () => {
  const db = {} as D1Database;

  it('is off when asked to be', () => {
    expect(calendarFor({ CALENDAR_MODE: 'off', DB: db }).mode).toBe('off');
  });

  it('uses the bot book when Google is not configured', () => {
    expect(calendarFor({ DB: db }).mode).toBe('local');
  });

  it('does not pretend Google is set up without both values', () => {
    expect(calendarFor({ GOOGLE_SA_JSON: '{}', DB: db }).mode).toBe('local');
    expect(calendarFor({ CALENDAR_MODE: 'google', DB: db }).mode).toBe('off');
  });
});
