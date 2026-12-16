/**
 * Speech to text for voice notes.
 *
 * A patient can send a voice note; WhatsApp delivers it as ogg/opus. Two free
 * providers sit behind one function because they cost different things and fail
 * differently:
 *
 *   - Groq, whisper-large-v3. Free plan, no card: 20 requests a minute, 2,000 a
 *     day, 7,200 seconds of audio an hour and 28,800 a day, 25 MB a file. It
 *     takes ogg/opus exactly as WhatsApp sends it. Needs GROQ_API_KEY, the same
 *     key the optional LLM pass already reads.
 *   - Cloudflare Workers AI, whisper-large-v3-turbo. Free 10,000 Neurons a day
 *     (about 3.5 hours of audio at $0.000513 an audio minute), no key, on the
 *     Worker's own account. Its documented input is base64 audio and Cloudflare
 *     does not list the accepted containers, so opus is not guaranteed to decode.
 *
 * `STT_PROVIDER` picks: `auto` (default) uses Groq when the key is set and
 * Workers AI when it is not; `groq`, `workers-ai` and `off` force one.
 *
 * A failure here is never fatal. The caller falls back to asking the patient to
 * write the message, which is exactly what the bot did before voice notes
 * existed, so a misconfigured provider costs the feature and nothing else.
 */

import type { ProviderConfig } from './config';

export interface SttAi {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface SttEnv {
  GROQ_API_KEY?: string;
  STT_PROVIDER?: string;
  STT_MODEL?: string;
  /** The Workers AI binding, when the deployment has one. */
  AI?: SttAi;
}

export type SttProvider = 'groq' | 'workers-ai' | 'none';

export interface AudioInput {
  bytes: Uint8Array;
  mimeType?: string;
}

export type Transcription =
  | { ok: true; text: string; provider: SttProvider }
  | { ok: false; provider: SttProvider; reason: string };

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_MODEL = 'whisper-large-v3';
const WORKERS_AI_MODEL = '@cf/openai/whisper-large-v3-turbo';

/** The prompt is capped at 224 tokens by the API, so this stays short on purpose. */
const PROMPT_LIMIT = 700;

/** Whisper writes these on silence and on noise. They are not the patient talking. */
const NOISE_LINES = [
  'شكرا للمشاهدة',
  'اشترك في القناة',
  'ترجمة نانسي',
  'شكراً للمشاهدة',
  'thank you for watching',
  'subscribe to',
  'الموسيقى',
  'موسيقى هادئة',
];

export function chooseProvider(env: SttEnv): SttProvider {
  const wanted = (env.STT_PROVIDER ?? 'auto').trim().toLowerCase();
  if (wanted === 'off') return 'none';
  if (wanted === 'groq') return env.GROQ_API_KEY ? 'groq' : 'none';
  if (wanted === 'workers-ai' || wanted === 'workers_ai' || wanted === 'workersai') {
    return env.AI ? 'workers-ai' : 'none';
  }
  if (env.GROQ_API_KEY) return 'groq';
  if (env.AI) return 'workers-ai';
  return 'none';
}

/**
 * Whisper guesses spellings from context, so give it the provider's own words:
 * the services she offers and the areas she covers. Everything here is
 * configuration, never a patient's data.
 */
export function biasPrompt(config: ProviderConfig): string {
  const parts = [
    'رسالة صوتية لمريض بيحجز زيارة منزلية بالعامية المصرية.',
    config.services.length ? `الخدمات: ${config.services.join('، ')}.` : '',
    config.areas.length ? `المناطق: ${config.areas.join('، ')}.` : '',
    'كلمات متكررة: حقنة عضل، غيار على جرح، محلول، قسطرة، سحب عينات، قياس ضغط وسكر، بكرة، بعد العصر، جنيه، إنستاباي.',
  ];
  return parts.filter(Boolean).join(' ').slice(0, PROMPT_LIMIT);
}

/** Tidy what the model returned before the conversation sees it. */
export function cleanTranscript(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/[\u200b-\u200f\u202a-\u202e]/g, ' ');
  // Bracketed segments are stage directions ("[موسيقى]"), not speech.
  text = text.replace(/\[[^\]]{0,60}\]/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  text = text.replace(/^["'«»]+/, '').replace(/["'«»]+$/, '').trim();
  const lower = text.toLowerCase();
  if (NOISE_LINES.some((line) => lower.includes(line.toLowerCase()))) return '';
  return text.slice(0, 1000);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function extensionFor(mimeType: string | undefined): string {
  const type = (mimeType ?? '').toLowerCase();
  if (type.includes('ogg')) return 'ogg';
  if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
  if (type.includes('mp4') || type.includes('m4a')) return 'm4a';
  if (type.includes('wav')) return 'wav';
  if (type.includes('webm')) return 'webm';
  return 'ogg';
}

async function groqTranscribe(
  env: SttEnv,
  audio: AudioInput,
  prompt: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const mimeType = audio.mimeType ?? 'audio/ogg';
  const form = new FormData();
  form.append('file', new Blob([audio.bytes], { type: mimeType }), `voice.${extensionFor(mimeType)}`);
  form.append('model', env.STT_MODEL ?? GROQ_MODEL);
  form.append('language', 'ar');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (prompt) form.append('prompt', prompt);

  const res = await fetchImpl(GROQ_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.GROQ_API_KEY ?? ''}` },
    body: form,
  });
  if (!res.ok) throw new Error(`groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { text?: unknown };
  return cleanTranscript(data?.text);
}

async function workersAiTranscribe(env: SttEnv, audio: AudioInput, prompt: string): Promise<string> {
  if (!env.AI) throw new Error('no AI binding');
  const out = (await env.AI.run(env.STT_MODEL ?? WORKERS_AI_MODEL, {
    audio: toBase64(audio.bytes),
    task: 'transcribe',
    language: 'ar',
    vad_filter: true,
    ...(prompt ? { initial_prompt: prompt } : {}),
  })) as { text?: unknown };
  return cleanTranscript(out?.text);
}

/** Transcribe one voice note. Never throws: a failure comes back as `ok: false`. */
export async function transcribe(
  env: SttEnv,
  config: ProviderConfig,
  audio: AudioInput,
  fetchImpl: typeof fetch = fetch,
): Promise<Transcription> {
  const provider = chooseProvider(env);
  if (provider === 'none') return { ok: false, provider, reason: 'no speech-to-text provider configured' };
  if (!audio.bytes.byteLength) return { ok: false, provider, reason: 'empty audio' };

  const prompt = biasPrompt(config);
  try {
    const text =
      provider === 'groq'
        ? await groqTranscribe(env, audio, prompt, fetchImpl)
        : await workersAiTranscribe(env, audio, prompt);
    if (!text) return { ok: false, provider, reason: 'nothing heard in the audio' };
    return { ok: true, text, provider };
  } catch (error) {
    return { ok: false, provider, reason: error instanceof Error ? error.message : String(error) };
  }
}
