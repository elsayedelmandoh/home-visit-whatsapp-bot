import { describe, expect, it } from 'vitest';
import { defaultConfig, type ProviderConfig } from '../src/config';
import { biasPrompt, chooseProvider, cleanTranscript, toBase64, transcribe } from '../src/stt';
import { downloadMedia } from '../src/whatsapp';

const config: ProviderConfig = {
  ...defaultConfig,
  services: ['حقن', 'غيار على جرح', 'محاليل'],
  areas: ['مدينة نصر', 'المعادي'],
};

const audio = { bytes: new Uint8Array([79, 103, 103, 83]), mimeType: 'audio/ogg' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('chooseProvider', () => {
  it('prefers Groq when its key is set', () => {
    expect(chooseProvider({ GROQ_API_KEY: 'k' })).toBe('groq');
    expect(chooseProvider({ GROQ_API_KEY: 'k', AI: { run: async () => ({}) } })).toBe('groq');
  });

  it('falls back to Workers AI when only the binding is there', () => {
    expect(chooseProvider({ AI: { run: async () => ({}) } })).toBe('workers-ai');
  });

  it('is none with neither', () => {
    expect(chooseProvider({})).toBe('none');
  });

  it('honours an explicit choice', () => {
    expect(chooseProvider({ STT_PROVIDER: 'off', GROQ_API_KEY: 'k' })).toBe('none');
    expect(chooseProvider({ STT_PROVIDER: 'groq' })).toBe('none');
    expect(chooseProvider({ STT_PROVIDER: 'workers-ai', AI: { run: async () => ({}) } })).toBe('workers-ai');
  });
});

describe('biasPrompt', () => {
  it("uses the provider's own words and stays inside the API limit", () => {
    const prompt = biasPrompt(config);
    expect(prompt).toContain('حقن');
    expect(prompt).toContain('مدينة نصر');
    expect(prompt.length).toBeLessThanOrEqual(700);
  });

  it('works with no services or areas configured', () => {
    expect(biasPrompt({ ...config, services: [], areas: [] })).toContain('رسالة صوتية');
  });
});

describe('cleanTranscript', () => {
  it('drops stage directions and tidies the spacing', () => {
    expect(cleanTranscript('  عايزة [موسيقى] حقنة   بكرة ')).toBe('عايزة حقنة بكرة');
  });

  it('drops the quotation marks some models add', () => {
    expect(cleanTranscript('«عايزة حقنة»')).toBe('عايزة حقنة');
  });

  it('treats silence filler as nothing heard', () => {
    expect(cleanTranscript('شكرا للمشاهدة')).toBe('');
    expect(cleanTranscript('ترجمة نانسي قنقر')).toBe('');
  });

  it('refuses anything that is not text', () => {
    expect(cleanTranscript(undefined)).toBe('');
    expect(cleanTranscript(42)).toBe('');
  });
});

describe('toBase64', () => {
  it('encodes the bytes', () => {
    expect(toBase64(new Uint8Array([104, 105]))).toBe('aGk=');
  });
});

describe('transcribe', () => {
  it('sends the audio to Groq in the format WhatsApp uses', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), init };
      return jsonResponse({ text: ' عايزة حقنة بكرة ' });
    }) as unknown as typeof fetch;

    const result = await transcribe({ GROQ_API_KEY: 'k' }, config, audio, fetchImpl);
    expect(result).toEqual({ ok: true, text: 'عايزة حقنة بكرة', provider: 'groq' });
    expect(seen!.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(seen!.init?.headers).toMatchObject({ authorization: 'Bearer k' });

    const form = seen!.init?.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3');
    expect(form.get('language')).toBe('ar');
    expect(String(form.get('prompt'))).toContain('مدينة نصر');
    expect((form.get('file') as unknown as File).name).toBe('voice.ogg');
  });

  it('reports a rate limit instead of pretending it heard something', async () => {
    const fetchImpl = (async () => new Response('rate limited', { status: 429 })) as unknown as typeof fetch;
    const result = await transcribe({ GROQ_API_KEY: 'k' }, config, audio, fetchImpl);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain('429');
  });

  it('reports an empty transcript as a failure, so the patient is asked to write', async () => {
    const fetchImpl = (async () => jsonResponse({ text: '' })) as unknown as typeof fetch;
    const result = await transcribe({ GROQ_API_KEY: 'k' }, config, audio, fetchImpl);
    expect(result).toEqual({ ok: false, provider: 'groq', reason: 'nothing heard in the audio' });
  });

  it('uses the Workers AI binding when that is what is configured', async () => {
    const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
    const AI = {
      async run(model: string, input: Record<string, unknown>) {
        calls.push({ model, input });
        return { text: 'عايزة حقنة بكرة' };
      },
    };
    const result = await transcribe({ AI }, config, audio);
    expect(result).toEqual({ ok: true, text: 'عايزة حقنة بكرة', provider: 'workers-ai' });
    expect(calls[0]?.model).toBe('@cf/openai/whisper-large-v3-turbo');
    expect(calls[0]?.input.language).toBe('ar');
    expect(typeof calls[0]?.input.audio).toBe('string');
  });

  it('reports a Workers AI decode error rather than throwing', async () => {
    const AI = {
      async run() {
        throw new Error('3030: failed to decode audio');
      },
    };
    const result = await transcribe({ AI }, config, audio);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain('3030');
  });

  it('says so when nothing is configured', async () => {
    const result = await transcribe({}, config, audio);
    expect(result).toEqual({ ok: false, provider: 'none', reason: 'no speech-to-text provider configured' });
  });
});

describe('downloadMedia', () => {
  const env = { WHATSAPP_TOKEN: 'token', PHONE_NUMBER_ID: '1' };

  it('resolves the id, then fetches the bytes', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url));
      if (urls.length === 1) {
        return jsonResponse({ url: 'https://lookaside.example/media', mime_type: 'audio/ogg', file_size: 4 });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]));
    }) as unknown as typeof fetch;

    const media = await downloadMedia(env, 'media-1', { fetchImpl });
    expect(media.mimeType).toBe('audio/ogg');
    expect(Array.from(media.bytes)).toEqual([1, 2, 3, 4]);
    expect(urls[0]).toContain('/media-1');
    expect(urls[1]).toBe('https://lookaside.example/media');
  });

  it('refuses a file over the cap before downloading it', async () => {
    const fetchImpl = (async () =>
      jsonResponse({ url: 'https://lookaside.example/big', file_size: 9_000_000 })) as unknown as typeof fetch;
    await expect(downloadMedia(env, 'media-2', { fetchImpl })).rejects.toThrow(/too large/);
  });

  it('fails when the id cannot be resolved', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    await expect(downloadMedia(env, 'media-3', { fetchImpl })).rejects.toThrow(/404/);
  });
});
