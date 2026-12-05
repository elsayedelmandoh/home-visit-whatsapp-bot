/**
 * The conversation state machine.
 *
 * Pure: it takes the stored session and the incoming text, and returns the
 * replies to send plus the session to store. Nothing here touches WhatsApp,
 * D1 or the network, which is what makes the whole flow unit-testable.
 *
 * The bot never quotes a price and never confirms an appointment. It collects
 * the request, hands it to the provider, and says the provider will come back
 * with the price and the time.
 */

import type { ProviderConfig } from './config';
import { messages } from './messages';
import { areaMatch, combineTriage, keywordTriage, type Intent, type TriageResult } from './triage';

export type FlowState = 'idle' | 'service' | 'area' | 'outside_confirm' | 'address' | 'phone' | 'time';

export interface RequestData {
  service?: string;
  area?: string;
  address?: string;
  name?: string;
  phone?: string;
  wantedTime?: string;
  notes?: string;
}

export interface Session {
  waId: string;
  state: FlowState;
  data: RequestData;
  pausedUntil: number | null;
}

export interface StepInput {
  session: Session;
  text: string;
  config: ProviderConfig;
  /** Optional second opinion from the LLM layer. */
  llmTriage?: { intent: Intent; emergency: boolean } | null;
  /** True on the very first message from this number. */
  isNewContact?: boolean;
}

export interface StepOutput {
  replies: string[];
  session: Session;
  /** Present when the flow finished and a request should be saved. */
  request?: RequestData;
  /** Present when the patient must be handed to a human right now. */
  alert?: { kind: 'emergency'; triage: TriageResult };
}

const emptyData = (): RequestData => ({});

export function newSession(waId: string): Session {
  return { waId, state: 'idle', data: emptyData(), pausedUntil: null };
}

function reset(session: Session): Session {
  return { ...session, state: 'idle', data: emptyData() };
}

/**
 * The address answer usually carries the patient's name: "شارع الجيش، عمارة ٥،
 * الاسم محمد". Pull it out so the provider sees a name instead of a dash.
 */
export function extractName(text: string): string | undefined {
  const match = /(?:الاسم|اسم المريض|باسم)\s*[:：]?\s*([^\n،,.]{2,40})/.exec(text);
  const name = match?.[1]?.trim().replace(/[.،,]+$/, '').trim();
  return name ? name : undefined;
}

/** "نفس الرقم" / "نفسه" / "اه" all mean: use the WhatsApp number. */
function isSameNumber(text: string): boolean {
  const t = text.trim();
  return ['نفس الرقم', 'نفسه', 'نفس رقمي', 'اه', 'أيوه', 'ايوه', 'نعم'].some((w) => t.includes(w));
}

export function step(input: StepInput): StepOutput {
  const { session, text, config } = input;
  const triage = combineTriage(keywordTriage(text), input.llmTriage ?? null);
  const trimmed = text.trim();

  // 1. Emergencies jump the queue from any state, including mid-flow.
  if (triage.emergency) {
    return {
      replies: [messages.emergencyPatient(config)],
      session,
      alert: { kind: 'emergency', triage },
    };
  }

  // 2. Cancelling at any point drops the draft and acknowledges.
  if (triage.intent === 'cancel' && session.state !== 'idle') {
    return { replies: [messages.cancelAck()], session: reset(session) };
  }

  switch (session.state) {
    case 'idle': {
      if (triage.intent === 'price') {
        return { replies: [messages.priceAnswer(config)], session };
      }
      if (triage.intent === 'thanks') {
        return { replies: [messages.thanks()], session };
      }
      if (triage.intent === 'cancel') {
        return { replies: [messages.cancelAck()], session };
      }
      if (triage.intent === 'booking' || triage.intent === 'other' || triage.intent === 'question') {
        const greeting = input.isNewContact ? [messages.greeting(config, true)] : [];
        const next: Session = { ...session, state: 'service', data: { ...emptyData() } };
        return { replies: [...greeting, messages.askService()], session: next };
      }
      return { replies: [messages.fallback(config)], session };
    }

    case 'service': {
      const next: Session = { ...session, state: 'area', data: { ...session.data, service: trimmed } };
      return { replies: [messages.askArea()], session: next };
    }

    case 'area': {
      const matched = areaMatch(trimmed, config.areas);
      if (config.areas.length === 0) {
        // No areas configured yet: do not block patients on an empty list.
        const next: Session = { ...session, state: 'address', data: { ...session.data, area: trimmed } };
        return { replies: [messages.askAddress()], session: next };
      }
      if (!matched) {
        const next: Session = { ...session, state: 'outside_confirm', data: { ...session.data, area: trimmed } };
        return { replies: [messages.outsideArea(config, trimmed)], session: next };
      }
      const next: Session = { ...session, state: 'address', data: { ...session.data, area: matched } };
      return { replies: [messages.askAddress()], session: next };
    }

    case 'outside_confirm': {
      const t = trimmed.toLowerCase();
      if (t.includes('سجل') || t.includes('سجّل')) {
        const next: Session = {
          ...session,
          state: 'address',
          data: { ...session.data, notes: `خارج النطاق: ${session.data.area ?? ''}` },
        };
        return { replies: [messages.askAddress()], session: next };
      }
      if (t.includes('كمل') || t.includes('كمّل')) {
        const next: Session = { ...session, state: 'address' };
        return { replies: [messages.askAddress()], session: next };
      }
      return { replies: [messages.outsideArea(config, session.data.area ?? '')], session };
    }

    case 'address': {
      // The address message normally carries the patient's name too.
      const name = extractName(trimmed);
      const next: Session = {
        ...session,
        state: 'phone',
        data: { ...session.data, address: trimmed, ...(name ? { name } : {}) },
      };
      return { replies: [messages.askPhone(session.waId)], session: next };
    }

    case 'phone': {
      const phone = isSameNumber(trimmed) ? session.waId : trimmed.replace(/[^\d+]/g, '');
      const next: Session = { ...session, state: 'time', data: { ...session.data, phone: phone || session.waId } };
      return { replies: [messages.askTime(config)], session: next };
    }

    case 'time': {
      const request: RequestData = { ...session.data, wantedTime: trimmed };
      return {
        replies: [messages.submitted(config)],
        session: reset(session),
        request,
      };
    }

    default:
      return { replies: [messages.fallback(config)], session };
  }
}
