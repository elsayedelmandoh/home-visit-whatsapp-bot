import { describe, expect, it } from 'vitest';
import { verifySignature } from '../src/whatsapp';

const SECRET = 'app-secret-for-tests';

/** The same HMAC Meta computes: sha256 over the raw body, hex, prefixed. */
async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `sha256=${hex}`;
}

const payload = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { messages: [{ from: '201000000001', text: { body: 'عايزة حقنة' } }] } }] }],
});

describe('verifySignature', () => {
  it('accepts a body signed with the app secret', async () => {
    expect(await verifySignature(SECRET, payload, await sign(SECRET, payload))).toBe(true);
  });

  it('rejects a tampered body carrying a signature for the original', async () => {
    const header = await sign(SECRET, payload);
    const tampered = payload.replace('عايزة حقنة', 'عايزة حقنة وكمان محلول');
    expect(tampered).not.toBe(payload);
    expect(await verifySignature(SECRET, tampered, header)).toBe(false);
  });

  it('rejects a signature made with a different secret', async () => {
    expect(await verifySignature(SECRET, payload, await sign('some-other-secret', payload))).toBe(false);
  });

  it('rejects a missing, empty or malformed header', async () => {
    expect(await verifySignature(SECRET, payload, null)).toBe(false);
    expect(await verifySignature(SECRET, payload, '')).toBe(false);
    expect(await verifySignature(SECRET, payload, 'sha1=abc')).toBe(false);
    expect(await verifySignature(SECRET, payload, 'sha256=')).toBe(false);
  });

  it('fails closed when no app secret is configured', async () => {
    expect(await verifySignature(undefined, payload, await sign('anything', payload))).toBe(false);
    expect(await verifySignature('', payload, await sign('x', payload))).toBe(false);
  });
});
