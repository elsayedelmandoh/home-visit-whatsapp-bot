import { describe, expect, it } from 'vitest';
import { parseSim, resetNumber, simAllowed } from '../src/sim';

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://bot.example/dev/simulate', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('simAllowed', () => {
  it('stays off when no key is configured', () => {
    expect(simAllowed({}, post({ from: '+201000000000', text: 'hi' }))).toBe(false);
  });

  it('rejects a wrong or missing key', () => {
    const env = { SIM_KEY: 'k3y' };
    expect(simAllowed(env, post({}, { 'x-sim-key': 'nope' }))).toBe(false);
    expect(simAllowed(env, post({}))).toBe(false);
  });

  it('accepts the configured key', () => {
    expect(simAllowed({ SIM_KEY: 'k3y' }, post({}, { 'x-sim-key': 'k3y' }))).toBe(true);
  });
});

describe('parseSim', () => {
  it('reads from, text and name', async () => {
    const input = await parseSim(post({ from: ' +201000000000 ', text: ' عايزة حقنة ', name: 'منى' }));
    expect(input).toEqual({ from: '+201000000000', text: 'عايزة حقنة', name: 'منى', voice: '' });
  });

  it('accepts a missing text for reset', async () => {
    expect(await parseSim(post({ from: '+201000000000' }))).toEqual({
      from: '+201000000000',
      text: '',
      name: '',
      voice: '',
    });
  });

  it('returns null on a missing number or broken json', async () => {
    expect(await parseSim(post({ text: 'hi' }))).toBeNull();
    expect(await parseSim(post('not json'))).toBeNull();
  });
});

describe('resetNumber', () => {
  it('deletes the test number from every table it can write to', async () => {
    const seen: string[] = [];
    const fake = {
      prepare(sql: string) {
        return { bind: (value: string) => ({ sql, value }) };
      },
      async batch(statements: unknown[]) {
        for (const s of statements) seen.push((s as { sql: string }).sql);
      },
    } as unknown as D1Database;

    await resetNumber(fake, '+201000000000');

    expect(seen).toHaveLength(5);
    for (const table of ['sessions', 'requests', 'message_log', 'emergencies', 'visits']) {
      expect(seen.some((sql) => sql.includes(`FROM ${table}`))).toBe(true);
    }
  });
});
