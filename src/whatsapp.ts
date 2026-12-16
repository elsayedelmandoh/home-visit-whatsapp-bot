/**
 * Thin WhatsApp Cloud API client: send text, send a template, mark read,
 * and verify Meta's webhook signature.
 */

export interface WaEnv {
  WHATSAPP_TOKEN: string;
  PHONE_NUMBER_ID: string;
  APP_SECRET?: string;
}

const GRAPH = 'https://graph.facebook.com/v21.0';

async function post(env: WaEnv, body: unknown): Promise<unknown> {
  const res = await fetch(`${GRAPH}/${env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.WHATSAPP_TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WhatsApp send failed ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/** Free-form text. Only allowed inside the 24h customer service window. */
export async function sendText(env: WaEnv, to: string, body: string): Promise<void> {
  await post(env, {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { preview_url: false, body: body.slice(0, 4096) },
  });
}

/** Utility template, for reaching someone whose 24h window is closed. */
export async function sendTemplate(
  env: WaEnv,
  to: string,
  name: string,
  lang = 'ar',
  params: string[] = [],
): Promise<void> {
  await post(env, {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name,
      language: { code: lang },
      components: params.length
        ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: p.slice(0, 200) })) }]
        : [],
    },
  });
}

/** Blue ticks, and it keeps the provider's phone quiet on repeat sends. */
export async function markRead(env: WaEnv, messageId: string): Promise<void> {
  try {
    await post(env, { messaging_product: 'whatsapp', status: 'read', message_id: messageId });
  } catch {
    // Never fail a turn over a read receipt.
  }
}

/**
 * A voice note arrives as an id, not as audio. Resolving it takes two hops: the
 * id becomes a short-lived url, and that url answers with the bytes.
 *
 * Nothing is stored: the bytes go straight to the transcriber and are dropped.
 * The size cap is the free plan's: WhatsApp itself allows 16 MB, and no voice
 * note a patient sends a provider who visits them is close to that.
 */
export async function downloadMedia(
  env: WaEnv,
  mediaId: string,
  options: { maxBytes?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const doFetch = options.fetchImpl ?? fetch;
  const headers = { authorization: `Bearer ${env.WHATSAPP_TOKEN}` };

  const metaRes = await doFetch(`${GRAPH}/${mediaId}`, { headers });
  if (!metaRes.ok) throw new Error(`media lookup failed ${metaRes.status}: ${(await metaRes.text()).slice(0, 200)}`);
  const meta = (await metaRes.json()) as { url?: unknown; mime_type?: unknown; file_size?: unknown };
  if (typeof meta.url !== 'string' || !meta.url) throw new Error('media lookup returned no url');
  if (typeof meta.file_size === 'number' && meta.file_size > maxBytes) {
    throw new Error(`media too large: ${meta.file_size} bytes`);
  }

  const res = await doFetch(meta.url, { headers });
  if (!res.ok) throw new Error(`media download failed ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error(`media too large: ${bytes.byteLength} bytes`);
  return { bytes, mimeType: typeof meta.mime_type === 'string' ? meta.mime_type : 'audio/ogg' };
}

/** Length-safe comparison for the verify token. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Meta signs the raw body with the app secret (X-Hub-Signature-256).
 * Fails closed: with no app secret configured nothing is accepted, because an
 * open webhook lets anyone who finds the URL inject messages.
 */
export async function verifySignature(
  appSecret: string | undefined,
  rawBody: string,
  header: string | null,
): Promise<boolean> {
  if (!appSecret) return false;
  if (!header || !header.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return safeEqual(expected, header.slice('sha256='.length));
}
