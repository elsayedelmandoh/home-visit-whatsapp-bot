/**
 * Worker entry point: webhook, routing and the request handlers.
 *
 * The flow logic lives in flow.ts (pure) and the copy in messages.ts, so this
 * file stays about plumbing: verify, parse, load state, act, store.
 */

import { alertProvider, type AlertEnv } from './alerts';
import { calendarFor, visitMinutes } from './calendar';
import { mergeConfig, type ProviderConfig } from './config';
import { confirmWithCalendar, parseConfirmCommand } from './confirm';
import * as db from './db';
import { newSession, step, type Session } from './flow';
import { llmTriage } from './llm';
import { messages } from './messages';
import { json as jsonResponse, parseSim, resetNumber, simAllowed, type Sink } from './sim';
import { chooseProvider, transcribe, type AudioInput, type SttAi, type Transcription } from './stt';
import { isDeleteRequest, keywordTriage, sameNumber } from './triage';
import { downloadMedia, markRead, sendText, verifySignature } from './whatsapp';

export interface Env extends AlertEnv {
  DB: D1Database;
  VERIFY_TOKEN: string;
  /** Turns on the dry-run endpoint. Unset it to make the route disappear. */
  SIM_KEY?: string;
  /** "full" keeps inbound text in the audit log. Off by default: metadata only. */
  LOG_BODIES?: string;
  RETENTION_DAYS_LOG?: string;
  RETENTION_DAYS_EMERGENCY?: string;
  RETENTION_DAYS_REQUEST?: string;
  /** The bot's own WhatsApp number, used to catch a provider number that is the bot itself. */
  BOT_WA_NUMBER?: string;
  BOT_NAME?: string;
  REMINDERS_ENABLED?: string;
  GROQ_MODEL?: string;
  GROQ_API_KEY?: string;
  /** Voice notes: auto | groq | workers-ai | off. See src/stt.ts. */
  STT_PROVIDER?: string;
  STT_MODEL?: string;
  /** The Workers AI binding, when the deployment has one. */
  AI?: SttAi;
  /** Calendar: auto | google | local | off. See src/calendar.ts. */
  CALENDAR_MODE?: string;
  GOOGLE_SA_JSON?: string;
  GOOGLE_CALENDAR_ID?: string;
  /** How long a visit blocks her calendar. Default 60 minutes. */
  VISIT_MINUTES?: string;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Webhook verification handshake.
    if (request.method === 'GET' && url.pathname === '/webhook') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge') ?? '';
      if (mode === 'subscribe' && token && token === env.VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response('forbidden', { status: 403 });
    }

    // Inbound messages. Answer 200 fast; do the work in the background so Meta
    // never retries a message we already accepted.
    if (request.method === 'POST' && url.pathname === '/webhook') {
      // Fail closed: no app secret means no way to prove a payload came from Meta.
      if (!env.APP_SECRET) return new Response('app secret not configured', { status: 503 });
      const raw = await request.text();
      const ok = await verifySignature(env.APP_SECRET, raw, request.headers.get('x-hub-signature-256'));
      if (!ok) return new Response('bad signature', { status: 401 });
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        return new Response('bad json', { status: 400 });
      }
      ctx.waitUntil(handleWebhook(env, payload));
      return new Response('ok', { status: 200 });
    }

    // Dry run: the same handler the webhook runs, with the replies collected
    // instead of sent. 404 unless SIM_KEY is set and presented.
    if (request.method === 'POST' && (url.pathname === '/dev/simulate' || url.pathname === '/dev/reset')) {
      if (!simAllowed(env, request)) return new Response('not found', { status: 404 });
      const input = await parseSim(request);
      if (!input) return jsonResponse({ error: 'from is required' }, 400);

      if (url.pathname === '/dev/reset') {
        await resetNumber(env.DB, input.from);
        return jsonResponse({ reset: true, from: input.from });
      }

      if (!input.text && !input.voice) return jsonResponse({ error: 'text is required' }, 400);
      const sink: Sink = { replies: [], alerts: [], outbox: [] };
      // `voice` is a voice note whose transcription is already known: the demo has
      // no audio file and no speech model, and everything after the transcription
      // is the real handler.
      const message: WaMessage = input.voice
        ? { type: 'audio', audio: { id: 'simulated' } }
        : { type: 'text', text: { body: input.text } };
      await handleInbound(env, input.from, input.name, message, sink, {
        transcribe: async () => ({ ok: true, text: input.voice, provider: 'groq' }),
      });
      const session = await db.getSession(env.DB, input.from);
      return jsonResponse({
        from: input.from,
        text: input.voice || input.text,
        voice: Boolean(input.voice),
        state: session?.state ?? 'idle',
        data: session?.data ?? {},
        replies: sink.replies,
        alerts: sink.alerts,
        outbox: sink.outbox ?? [],
      });
    }

    if (url.pathname === '/health') {
      // Touch the database too: a Worker that answers but cannot read D1 is not healthy.
      let dbOk = false;
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        dbOk = true;
      } catch {
        dbOk = false;
      }
      // Alert channels, so it is obvious before go-live whether an alert can reach
      // the provider when her own 24-hour window is closed.
      const alerts = {
        provider_number: Boolean(env.PROVIDER_WA_ID),
        provider_is_bot_number: Boolean(
          env.PROVIDER_WA_ID && env.BOT_WA_NUMBER && sameNumber(env.PROVIDER_WA_ID, env.BOT_WA_NUMBER),
        ),
        template: Boolean(env.ALERT_TEMPLATE_NAME),
        telegram: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
        independent_of_window: Boolean(env.ALERT_TEMPLATE_NAME || (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)),
      };
      // What the two new capabilities are actually wired to, so a dry run can
      // tell "no voice notes" from "voice notes with the wrong provider".
      const stt = { provider: chooseProvider(env) };
      const calendar = {
        mode: calendarFor(env).mode,
        google_configured: Boolean(env.GOOGLE_SA_JSON && env.GOOGLE_CALENDAR_ID),
      };
      const body = { ok: dbOk, db: dbOk, bot: env.BOT_NAME ?? 'service-provider-assistant', alerts, stt, calendar };
      return new Response(JSON.stringify(body), { status: dbOk ? 200 : 503, headers: JSON_HEADERS });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runSweep(env));
  },
};

interface WaMessage {
  from?: string;
  to?: string;
  id?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  image?: { caption?: string };
  document?: { caption?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  location?: unknown;
}

interface WaPayload {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: { display_phone_number?: string; phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: WaMessage[];
      };
    }>;
  }>;
}

function extractText(m: WaMessage): string {
  if (m.text?.body) return m.text.body;
  if (m.button?.text) return m.button.text;
  if (m.interactive?.button_reply?.title) return m.interactive.button_reply.title;
  if (m.interactive?.list_reply?.title) return m.interactive.list_reply.title;
  if (m.image?.caption) return m.image.caption;
  if (m.document?.caption) return m.document.caption;
  if (m.image) return '[صورة]';
  if (m.audio) return '[رسالة صوتية]';
  if (m.location) return '[موقع]';
  return '';
}

async function handleWebhook(env: Env, payload: unknown): Promise<void> {
  const data = payload as WaPayload;
  for (const entry of data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;

      // The provider answered a patient from her own phone (coexistence echo):
      // that is the human takeover signal.
      if (change.field === 'smb_message_echoes') {
        for (const echo of value.messages ?? []) {
          const patient = echo.to;
          if (patient) await db.pauseSession(env.DB, patient, Date.now() + 24 * 60 * 60 * 1000);
        }
        continue;
      }

      if (change.field !== 'messages') continue;
      const name = value.contacts?.[0]?.profile?.name ?? '';
      for (const message of value.messages ?? []) {
        if (!message.from) continue;
        await handleInbound(env, message.from, name, message);
      }
    }
  }
}

async function loadConfig(env: Env): Promise<ProviderConfig> {
  return mergeConfig(await db.getSetting(env.DB, 'provider_config'));
}

async function reply(env: Env, to: string, bodies: string[], sink?: Sink): Promise<void> {
  for (const body of bodies) {
    if (!body.trim()) continue;
    if (sink) {
      sink.replies.push(body);
      sink.outbox?.push({ to, text: body });
    } else await sendText(env, to, body);
    await db.logMessage(env.DB, to, 'out', body);
  }
}

/** One place for provider alerts, so a dry run can capture them instead of sending. */
async function alert(env: Env, text: string, waId: string, sink?: Sink): Promise<void> {
  if (sink) {
    sink.alerts.push(text);
    await db.logMessage(env.DB, waId, 'alert', text);
    return;
  }
  await alertProvider(env, env.DB, text, waId);
}

/**
 * The audit log keeps metadata only by default: who wrote, which direction, how
 * long the message was. The patient's words live in the request and emergency
 * rows, which have their own retention. LOG_BODIES=full keeps the text, for
 * debugging a deployment.
 */
async function logInbound(env: Env, waId: string, text: string, type: string | undefined): Promise<void> {
  const body = env.LOG_BODIES === 'full' ? text : `[${type ?? 'text'} ${text.length}]`;
  await db.logMessage(env.DB, waId, 'in', body);
}

/** Replaces the download and the speech model in a dry run; everything after it is real. */
interface InboundDeps {
  transcribe?: (env: Env, config: ProviderConfig, audio: AudioInput) => Promise<Transcription>;
}

async function handleInbound(
  env: Env,
  waId: string,
  contactName: string,
  message: WaMessage,
  sink?: Sink,
  deps: InboundDeps = {},
): Promise<void> {
  let text = extractText(message);
  const isVoice = Boolean(message.audio);
  if (message.id) await markRead(env, message.id);
  await logInbound(env, waId, text, message.type);

  // The provider talking to the bot is an operator, not a patient.
  if (env.PROVIDER_WA_ID && sameNumber(waId, env.PROVIDER_WA_ID)) {
    await db.setSetting(env.DB, 'provider_last_inbound_at', String(Date.now()));
    await handleProviderCommand(env, await loadConfig(env), text, sink);
    return;
  }

  // Family and friends are never answered.
  if (await db.isMuted(env.DB, waId)) return;

  // A patient can ask for their data to be deleted at any time.
  if (isDeleteRequest(text)) {
    await db.deleteNumber(env.DB, waId);
    await reply(env, waId, [messages.deleteAck()], sink);
    return;
  }

  const config = await loadConfig(env);
  const existing = await db.getSession(env.DB, waId);
  const session: Session = existing ?? newSession(waId);
  const paused = session.pausedUntil !== null && session.pausedUntil > Date.now();
  const globallyPaused = (await db.getSetting(env.DB, 'bot_paused')) === '1';

  // A voice note becomes text before anything else looks at it, so the same
  // rules apply to it as to a written message. The emergency check runs on the
  // transcript first, and the bot repeats what it heard before it acts on it.
  if (isVoice) {
    const heard = await hearVoiceNote(env, config, message, deps);
    if (!heard.ok) {
      await reply(env, waId, [messages.voiceFailed()], sink);
      return;
    }
    text = heard.text;
    await logInbound(env, waId, text, 'transcript');

    const voiceKeyword = keywordTriage(text);
    if (voiceKeyword.emergency) {
      await handleEmergency(env, config, waId, `${text}\n(رسالة صوتية)`, voiceKeyword.matched, sink);
      if (!existing) await db.saveSession(env.DB, session);
      return;
    }
    // Paused means a human is present: no echo, and no flow.
    if (paused || globallyPaused) return;
    await reply(env, waId, [messages.voiceHeard(text)], sink);
  }

  // Emergencies are handled even while the bot is paused or switched off: the
  // point of the pause is that a human is present, not that nobody is.
  const keyword = keywordTriage(text);
  if (keyword.emergency) {
    await handleEmergency(env, config, waId, text, keyword.matched, sink);
    if (!existing) await db.saveSession(env.DB, session);
    return;
  }

  if (paused || globallyPaused) return;

  const llm = await llmTriage(env, text);
  const out = step({ session, text, config, llmTriage: llm, isNewContact: !existing });

  await db.saveSession(env.DB, out.session);
  await reply(env, waId, out.replies, sink);

  if (out.alert?.kind === 'emergency') {
    await handleEmergency(env, config, waId, text, out.alert.triage.matched, sink);
    return;
  }

  if (out.request) {
    const id = await db.createRequest(env.DB, waId, { ...out.request, name: out.request.name ?? contactName });
    await alert(env, messages.providerRequest(out.request, waId, id), waId, sink);
  }
}

/**
 * The audio half of a voice note: resolve the media id, fetch the bytes, ask the
 * transcriber. A dry run supplies its own transcriber and never touches Meta.
 */
async function hearVoiceNote(
  env: Env,
  config: ProviderConfig,
  message: WaMessage,
  deps: InboundDeps,
): Promise<Transcription> {
  const runner = deps.transcribe ?? transcribe;
  if (deps.transcribe) return runner(env, config, { bytes: new Uint8Array() });

  const mediaId = message.audio?.id;
  if (!mediaId) return { ok: false, provider: chooseProvider(env), reason: 'audio message with no media id' };

  let audio: AudioInput;
  try {
    const media = await downloadMedia(env, mediaId);
    audio = { bytes: media.bytes, mimeType: media.mimeType };
  } catch (error) {
    return {
      ok: false,
      provider: chooseProvider(env),
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  return runner(env, config, audio);
}

async function handleEmergency(
  env: Env,
  config: ProviderConfig,
  waId: string,
  text: string,
  labels: string[],
  sink?: Sink,
): Promise<void> {
  await reply(env, waId, [messages.emergencyPatient(config)], sink);
  await alert(env, messages.providerEmergency(waId, text, labels), waId, sink);
  await env.DB.prepare('INSERT INTO emergencies (wa_id, body, created_at) VALUES (?, ?, ?)')
    .bind(waId, text.slice(0, 1000), Date.now())
    .run();
}

async function handleProviderCommand(env: Env, config: ProviderConfig, text: string, sink?: Sink): Promise<void> {
  const t = text.trim();
  const lower = t.toLowerCase();
  const provider = env.PROVIDER_WA_ID as string;

  if (lower.startsWith('ايقاف') || lower.startsWith('إيقاف')) {
    await db.setSetting(env.DB, 'bot_paused', '1');
    await reply(env, provider, ['البوت اتوقف. هيفضل يبعتلك الطوارئ بس. اكتب "تشغيل" لما ترجع.'], sink);
    return;
  }
  if (lower.startsWith('تشغيل')) {
    await db.setSetting(env.DB, 'bot_paused', '0');
    await reply(env, provider, ['البوت رجع شغال ✅'], sink);
    return;
  }
  // `تم <id> <price> [<date> <time>]`. With a time, the visit goes into the
  // calendar and a slot that already has an event is refused; without one it
  // confirms exactly as it did before the calendar existed.
  const confirm = parseConfirmCommand(t, { timeZone: config.timezone });
  if (confirm) {
    const request = await db.getRequest(env.DB, confirm.id);
    if (!request) {
      await reply(env, provider, [`مفيش طلب بالرقم #${confirm.id}. راجع الأرقام في الرسائل اللي وصلك.`], sink);
      return;
    }
    const outcome = await confirmWithCalendar(confirm, {
      request,
      calendar: calendarFor(env),
      config,
      visitMinutes: visitMinutes(env),
    });
    if (outcome.confirm) await db.setRequestStatus(env.DB, confirm.id, 'confirmed');
    if (outcome.visit) await db.setRequestVisit(env.DB, confirm.id, outcome.visit);
    await reply(env, provider, outcome.replies, sink);
    return;
  }
  const cancel = /^الغاء\s+(\d+)$/.exec(t);
  if (cancel) {
    const id = Number(cancel[1]);
    if (!(await db.getRequest(env.DB, id))) {
      await reply(env, provider, [`مفيش طلب بالرقم #${id}.`], sink);
      return;
    }
    await db.setRequestStatus(env.DB, id, 'cancelled');
    await reply(env, provider, [`الطلب #${id} اتلغى.`], sink);
    return;
  }
  const block = /^حظر\s+(\+?[\d\s]+)$/.exec(t);
  if (block) {
    await db.muteNumber(env.DB, (block[1] ?? '').trim(), 'provider request');
    await reply(env, provider, ['الرقم ده مش هيرد عليه البوت تاني.'], sink);
    return;
  }
  // She answers the patient through the bot: on a number registered for the API she
  // cannot use the WhatsApp app, so this is her only way to reply from her phone.
  const send = /^(?:رد|قول)\s+(\d+)\s+([\s\S]+)$/.exec(t);
  if (send) {
    const id = Number(send[1]);
    const body = (send[2] ?? '').trim();
    const request = await db.getRequest(env.DB, id);
    if (!request) {
      await reply(env, provider, [`مفيش طلب بالرقم #${id}.`], sink);
      return;
    }
    try {
      await reply(env, request.wa_id, [body], sink);
    } catch {
      // Outside the 24-hour window Cloud API refuses free-form text.
      await reply(
        env,
        provider,
        [`مش قادر أبعت للمريض (طلب #${id}): المحادثة بقالها أكتر من 24 ساعة. كلميه بالتليفون.`],
        sink,
      );
      return;
    }
    await db.pauseSession(env.DB, request.wa_id, Date.now() + 24 * 60 * 60 * 1000);
    await reply(env, provider, [`اتبعت للمريض (طلب #${id})، والبوت هيسكت عنه 24 ساعة.`], sink);
    return;
  }
  const erase = /^(?:امسح|احذف)\s+(\+?[\d\s]+)$/.exec(t);
  if (erase) {
    await db.deleteNumber(env.DB, (erase[1] ?? '').trim());
    await reply(env, provider, ['تم مسح كل بيانات الرقم ده.'], sink);
    return;
  }
  await reply(env, provider, [messages.providerHelp()], sink);
}

/** Retention: a short audit log, longer emergencies, requests for a year. */
async function purgeOldData(env: Env): Promise<void> {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const days = (value: string | undefined, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  await env.DB.prepare('DELETE FROM message_log WHERE created_at < ?')
    .bind(now - days(env.RETENTION_DAYS_LOG, 30) * day)
    .run();
  await env.DB.prepare('DELETE FROM emergencies WHERE created_at < ?')
    .bind(now - days(env.RETENTION_DAYS_EMERGENCY, 90) * day)
    .run();
  await env.DB.prepare("DELETE FROM requests WHERE created_at < ? AND status IN ('confirmed', 'cancelled')")
    .bind(now - days(env.RETENTION_DAYS_REQUEST, 365) * day)
    .run();
}

/** Cron: reminder sweep plus escalation of unacknowledged emergencies. */
async function runSweep(env: Env): Promise<void> {
  const now = Date.now();
  const config = await loadConfig(env);

  await purgeOldData(env);

  // 1. Emergencies still open three minutes after the alert.
  const stale = await env.DB.prepare(
    'SELECT id, wa_id FROM emergencies WHERE acknowledged = 0 AND escalated_at IS NULL AND created_at < ?',
  )
    .bind(now - 3 * 60 * 1000)
    .all<{ id: number; wa_id: string }>();

  for (const row of stale.results ?? []) {
    await reply(env, row.wa_id, [messages.emergencyEscalation(config)]);
    await alertProvider(env, env.DB, `🚨 لسه مفيش رد على حالة طارئة من ${row.wa_id}`, row.wa_id);
    await env.DB.prepare('UPDATE emergencies SET escalated_at = ? WHERE id = ?').bind(now, row.id).run();
  }

  // 2. Visit reminders, only for confirmed requests and only when enabled.
  if (env.REMINDERS_ENABLED !== 'true') return;
  for (const lead of config.reminderLeadHours) {
    const column = lead >= 12 ? 'reminded_24h' : 'reminded_1h';
    const due = await db.dueReminders(env.DB, new Date(now + lead * 3600 * 1000).toISOString(), column);
    for (const request of due) {
      const data = { service: request.service ?? undefined, address: request.address ?? undefined };
      await reply(env, request.wa_id, [lead >= 12 ? messages.reminder24(config, data) : messages.reminder1(config, data)]);
      await db.markReminded(env.DB, request.id, column);
    }
  }
}
