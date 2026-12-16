/**
 * The provider's `تم` command, and the visit time a calendar needs.
 *
 * She used to confirm with `تم 12 150 جنيه` and leave the time in the patient's
 * own words ("بكرة بعد العصر حوالي ٤"). A calendar cannot work from that, and
 * guessing at it would put the wrong visit in her day, so the command now takes
 * an explicit date and time:
 *
 *     تم 12 150 17/12 16:00
 *     تم 12 150 2026-12-17 16:00
 *
 * Without a time it confirms exactly as before, with no event. Everything here
 * is pure: it parses text and converts a wall-clock time in Cairo to an instant,
 * including the two DST switches a year.
 */

import { addMinutes, overlaps, type CalendarClient } from './calendar';
import type { ProviderConfig } from './config';
import { messages } from './messages';

export interface VisitTime {
  /** UTC instant of the visit start, ISO 8601. */
  startIso: string;
  /** How it reads back to her, in her own timezone. */
  label: string;
}

export interface ConfirmCommand {
  id: number;
  /** Whatever was left after the time was taken out: the price and any note. */
  note: string;
  visit?: VisitTime;
}

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const DIGIT_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/** Arabic-Indic digits are what her phone types in Arabic; parse them all the same. */
export function toLatinDigits(text: string): string {
  return text.replace(ARABIC_DIGITS, (digit) => DIGIT_MAP[digit] ?? digit);
}

/** Minutes east of UTC that `timeZone` is at that instant. Handles DST by asking Intl. */
export function offsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const rounded = Math.floor(date.getTime() / 1000) * 1000;
  return (asUtc - rounded) / 60000;
}

/**
 * A wall-clock time in `timeZone` to the instant it happens. The second pass is
 * what makes it correct on the two days a year when the offset changes: the
 * first guess can land on the other side of the switch.
 */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  const second = guess - offsetMinutes(new Date(first), timeZone) * 60000;
  return new Date(second);
}

export function formatVisitLabel(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

const DATE_TIME =
  /(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?)[^\d]{0,8}(\d{1,2}):(\d{2})/;

export interface ParseTimeOptions {
  timeZone: string;
  /** Injected in tests so "this year" is not the wall clock. */
  now?: Date;
}

/**
 * Pull one date and time out of free text. Returns null when there is none, so a
 * plain `تم 12 150` keeps working exactly as it does today.
 */
export function parseVisitTime(
  text: string,
  options: ParseTimeOptions,
): (VisitTime & { rest: string }) | null {
  const latin = toLatinDigits(text);
  const match = DATE_TIME.exec(latin);
  if (!match) return null;

  const now = options.now ?? new Date();
  let year: number;
  let month: number;
  let day: number;

  if (match[1]) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    day = Number(match[4]);
    month = Number(match[5]);
    const stated = match[6];
    year = stated ? Number(stated.length === 2 ? `20${stated}` : stated) : Number(
      new Intl.DateTimeFormat('en-US', { timeZone: options.timeZone, year: 'numeric' }).format(now),
    );
  }

  const hour = Number(match[7]);
  const minute = Number(match[8]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  let start = zonedToUtc(year, month, day, hour, minute, options.timeZone);
  // A date with no year that already went by is next year, not a booking in the past.
  if (!match[1] && !match[6] && start.getTime() < now.getTime() - 24 * 60 * 60 * 1000) {
    start = zonedToUtc(year + 1, month, day, hour, minute, options.timeZone);
  }

  const rest = `${latin.slice(0, match.index)} ${latin.slice(match.index + match[0].length)}`
    .replace(/[\s،,\-–—]+/g, ' ')
    .trim();

  return { startIso: start.toISOString(), label: formatVisitLabel(start.toISOString(), options.timeZone), rest };
}

/** `تم <id> <price and notes> [<date> <time>]`, or null when the message is not a confirm. */
export function parseConfirmCommand(text: string, options: ParseTimeOptions): ConfirmCommand | null {
  const latin = toLatinDigits(text.trim());
  const match = /^تم\s+(\d+)\s*([\s\S]*)$/.exec(latin);
  if (!match) return null;

  const id = Number(match[1]);
  if (!Number.isFinite(id) || id <= 0) return null;

  const tail = (match[2] ?? '').trim();
  const parsed = parseVisitTime(tail, options);
  const note = (parsed ? parsed.rest : tail).trim();
  return parsed ? { id, note, visit: { startIso: parsed.startIso, label: parsed.label } } : { id, note };
}

/** The request row the confirm command is about, as far as the calendar cares. */
export interface ConfirmRequest {
  id: number;
  wa_id: string;
  service: string | null;
  name: string | null;
  area: string | null;
  phone: string | null;
  address: string | null;
}

export interface ConfirmContext {
  request: ConfirmRequest;
  calendar: CalendarClient;
  config: ProviderConfig;
  /** How long the visit blocks the calendar. */
  visitMinutes: number;
}

export interface ConfirmOutcome {
  /** What the provider is told. */
  replies: string[];
  /** True when the request should be marked confirmed. */
  confirm: boolean;
  /** Set when the visit reached the calendar, so the row can keep the event. */
  visit?: { startIso: string; eventId: string; eventLink?: string };
}

/**
 * Everything a `تم` command does, with the calendar injected, so the whole path
 * is testable without Google, D1 or a network.
 *
 * The rules, in order: no time means confirm and stop; the calendar is checked
 * before anything is written; a slot that is already booked is refused, and the
 * refusal says only that, with nothing about the other booking in it; a calendar
 * that cannot be read or written confirms nothing, because a half-done booking
 * is worse than a retry.
 */
export async function confirmWithCalendar(
  command: ConfirmCommand,
  ctx: ConfirmContext,
): Promise<ConfirmOutcome> {
  const { id, note, visit } = command;
  if (!visit || ctx.calendar.mode === 'off') {
    return { replies: [messages.confirmAck(id, note)], confirm: true };
  }

  const endIso = addMinutes(visit.startIso, ctx.visitMinutes);
  const busy = await ctx.calendar.busy(visit.startIso, endIso).catch(() => null);
  if (busy === null) return { replies: [messages.calendarFailed(id)], confirm: false };

  const clash = busy.find((slot) => overlaps(visit.startIso, endIso, slot.start, slot.end));
  if (clash) {
    // Nothing about the other booking goes into the reply: not its title, not
    // its time, not the fact that it is a visit. The slot is taken, that is all.
    return { replies: [messages.slotBusy(id, visit.label)], confirm: false };
  }

  const request = ctx.request;
  const created = await ctx.calendar
    .create({
      requestId: id,
      waId: request.wa_id,
      summary: `${request.service ?? 'زيارة منزلية'} — ${request.name ?? request.wa_id}`,
      description: [
        `طلب #${id}`,
        note ? `السعر والملاحظات: ${note}` : '',
        request.area ? `المنطقة: ${request.area}` : '',
        request.phone ? `التليفون: ${request.phone}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      location: request.address ?? undefined,
      startIso: visit.startIso,
      endIso,
      timeZone: ctx.config.timezone,
    })
    .catch(() => null);

  if (!created) return { replies: [messages.calendarFailed(id)], confirm: false };

  return {
    replies: [messages.confirmAckWithEvent(id, note, visit.label, created.htmlLink)],
    confirm: true,
    visit: { startIso: visit.startIso, eventId: created.id, eventLink: created.htmlLink },
  };
}
