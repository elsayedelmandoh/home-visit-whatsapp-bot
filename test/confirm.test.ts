import { describe, expect, it } from 'vitest';
import { defaultConfig, type ProviderConfig } from '../src/config';
import {
  confirmWithCalendar,
  offsetMinutes,
  parseConfirmCommand,
  parseVisitTime,
  toLatinDigits,
  zonedToUtc,
  type ConfirmRequest,
} from '../src/confirm';
import type { BusyInterval, CalendarClient, CreatedEvent, Visit } from '../src/calendar';

const config: ProviderConfig = { ...defaultConfig, areas: ['مدينة نصر'], displayName: 'مقدمة الخدمة' };
const options = { timeZone: 'Africa/Cairo', now: new Date('2026-12-16T09:00:00Z') };

const request: ConfirmRequest = {
  id: 12,
  wa_id: '201000000001',
  service: 'حقنة عضل',
  name: 'محمد',
  area: 'مدينة نصر',
  phone: '201000000001',
  address: 'شارع الجيش، عمارة ٥',
};

function fakeCalendar(busy: BusyInterval[] = [], created: CreatedEvent | Error = { id: 'evt-1', htmlLink: 'https://calendar.example/evt-1' }): CalendarClient & { created: Visit[] } {
  const seen: Visit[] = [];
  return {
    mode: 'google',
    created: seen,
    async busy() {
      return busy;
    },
    async create(visit: Visit) {
      if (created instanceof Error) throw created;
      seen.push(visit);
      return created;
    },
  };
}

describe('toLatinDigits', () => {
  it('reads Arabic-Indic digits as numbers', () => {
    expect(toLatinDigits('تم ١٢ ١٥٠')).toBe('تم 12 150');
    expect(toLatinDigits('١٧/١٢ ١٦:٠٠')).toBe('17/12 16:00');
  });
});

describe('timezone conversion', () => {
  it('applies Cairo summer time in July', () => {
    // Egypt is on UTC+3 from late April to late October.
    expect(zonedToUtc(2026, 7, 15, 16, 0, 'Africa/Cairo').toISOString()).toBe('2026-07-15T13:00:00.000Z');
    expect(offsetMinutes(new Date('2026-07-15T13:00:00Z'), 'Africa/Cairo')).toBe(180);
  });

  it('applies standard time in December', () => {
    expect(zonedToUtc(2026, 12, 15, 16, 0, 'Africa/Cairo').toISOString()).toBe('2026-12-15T14:00:00.000Z');
    expect(offsetMinutes(new Date('2026-12-15T14:00:00Z'), 'Africa/Cairo')).toBe(120);
  });

  it('handles midnight, which naive formatters turn into hour 24', () => {
    expect(zonedToUtc(2026, 12, 17, 0, 30, 'Africa/Cairo').toISOString()).toBe('2026-12-16T22:30:00.000Z');
  });
});

describe('parseVisitTime', () => {
  it('reads dd/mm and a time', () => {
    const parsed = parseVisitTime('150 17/12 16:00', options);
    expect(parsed?.startIso).toBe('2026-12-17T14:00:00.000Z');
    expect(parsed?.rest).toBe('150');
  });

  it('reads a full date', () => {
    expect(parseVisitTime('2026-12-17 16:00', options)?.startIso).toBe('2026-12-17T14:00:00.000Z');
  });

  it('reads Arabic-Indic digits', () => {
    expect(parseVisitTime('١٧/١٢ ١٦:٠٠', options)?.startIso).toBe('2026-12-17T14:00:00.000Z');
  });

  it('takes the next year when the day already went by', () => {
    const lateDecember = { timeZone: 'Africa/Cairo', now: new Date('2026-12-20T09:00:00Z') };
    expect(parseVisitTime('5/1 10:00', lateDecember)?.startIso).toBe('2027-01-05T08:00:00.000Z');
  });

  it('returns nothing when there is no time, or the date is impossible', () => {
    expect(parseVisitTime('150 جنيه', options)).toBeNull();
    expect(parseVisitTime('40/12 16:00', options)).toBeNull();
    expect(parseVisitTime('17/12 26:00', options)).toBeNull();
  });
});

describe('parseConfirmCommand', () => {
  it('confirms without a time exactly as before', () => {
    expect(parseConfirmCommand('تم 12 150 جنيه', options)).toEqual({ id: 12, note: '150 جنيه' });
  });

  it('takes the time out and keeps the price as the note', () => {
    const parsed = parseConfirmCommand('تم 12 150 جنيه 17/12 16:00', options);
    expect(parsed?.id).toBe(12);
    expect(parsed?.note).toBe('150 جنيه');
    expect(parsed?.visit?.startIso).toBe('2026-12-17T14:00:00.000Z');
    expect(parsed?.visit?.label).toBeTruthy();
  });

  it('reads a confirm with Arabic-Indic digits', () => {
    const parsed = parseConfirmCommand('تم ١٢ ١٥٠ ١٧/١٢ ١٦:٠٠', options);
    expect(parsed?.id).toBe(12);
    expect(parsed?.note).toBe('150');
    expect(parsed?.visit?.startIso).toBe('2026-12-17T14:00:00.000Z');
  });

  it('ignores anything that is not a confirm', () => {
    expect(parseConfirmCommand('رد 12 أهلاً', options)).toBeNull();
    expect(parseConfirmCommand('تم', options)).toBeNull();
  });
});

describe('confirmWithCalendar', () => {
  it('confirms and stops when the command carries no time', async () => {
    const calendar = fakeCalendar();
    const outcome = await confirmWithCalendar({ id: 12, note: '150' }, { request, calendar, config, visitMinutes: 60 });
    expect(outcome.confirm).toBe(true);
    expect(outcome.visit).toBeUndefined();
    expect(outcome.replies.join('\n')).toContain('#12');
    expect(calendar.created).toHaveLength(0);
  });

  it('writes the visit as an event when the slot is free', async () => {
    const calendar = fakeCalendar();
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: '١٧/١٢ ٤:٠٠ م' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(true);
    expect(outcome.visit).toMatchObject({ startIso: '2026-12-17T14:00:00.000Z', eventId: 'evt-1' });
    expect(outcome.replies.join('\n')).toContain('الكالندر');
    expect(calendar.created[0]).toMatchObject({
      summary: 'حقنة عضل — محمد',
      startIso: '2026-12-17T14:00:00.000Z',
      endIso: '2026-12-17T15:00:00.000Z',
      timeZone: 'Africa/Cairo',
    });
    expect(calendar.created[0]?.description).toContain('طلب #12');
  });

  it('refuses a booked slot and says nothing about the other booking', async () => {
    const calendar = fakeCalendar([
      { start: '2026-12-17T13:30:00.000Z', end: '2026-12-17T14:30:00.000Z', summary: 'غيار على جرح — منى' },
    ]);
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: '١٧/١٢ ٤:٠٠ م' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(false);
    expect(outcome.visit).toBeUndefined();
    expect(calendar.created).toHaveLength(0);
    const reply = outcome.replies.join('\n');
    expect(reply).toContain('مشغول');
    expect(reply).toContain('تم 12');
    // Nothing about the booking that is already there: no title, no name, no
    // second time. A patient's name in this reply is the leak this guards.
    expect(reply).not.toContain('غيار على جرح');
    expect(reply).not.toContain('منى');
    // The other booking starts at 13:30Z, 3:30pm in Cairo; that time is not in the reply either.
    expect(reply).not.toContain('٣:٣٠');
  });

  it('does not clash with a visit that ends exactly when this one starts', async () => {
    const calendar = fakeCalendar([{ start: '2026-12-17T13:00:00.000Z', end: '2026-12-17T14:00:00.000Z' }]);
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: 'x' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(true);
  });

  it('confirms nothing when the calendar cannot be read', async () => {
    const calendar: CalendarClient = {
      mode: 'google',
      async busy() {
        throw new Error('boom');
      },
      async create() {
        throw new Error('should not be called');
      },
    };
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: 'x' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(false);
    expect(outcome.replies.join('\n')).toContain('الكالندر');
  });

  it('confirms nothing when the event cannot be created', async () => {
    const calendar = fakeCalendar([], new Error('insert failed'));
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: 'x' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(false);
    expect(outcome.visit).toBeUndefined();
  });

  it('behaves like the old confirm when the calendar is off', async () => {
    const calendar: CalendarClient = {
      mode: 'off',
      async busy() {
        throw new Error('should not be called');
      },
      async create() {
        throw new Error('should not be called');
      },
    };
    const outcome = await confirmWithCalendar(
      { id: 12, note: '150', visit: { startIso: '2026-12-17T14:00:00.000Z', label: 'x' } },
      { request, calendar, config, visitMinutes: 60 },
    );
    expect(outcome.confirm).toBe(true);
    expect(outcome.visit).toBeUndefined();
  });
});
