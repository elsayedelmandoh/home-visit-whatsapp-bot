/**
 * Optional LLM layer.
 *
 * Used only to understand messy Arabic and to catch an emergency phrased in a
 * way the keyword list misses. It is optional on purpose: without a key the bot
 * still works on rules alone, and a failed or slow call degrades to rules
 * instead of blocking the reply.
 */

import type { Intent } from './triage';

export interface LlmTriage {
  intent: Intent;
  emergency: boolean;
}

const ALLOWED: Intent[] = ['emergency', 'booking', 'price', 'question', 'cancel', 'thanks', 'other'];

const SYSTEM_PROMPT = `أنت مصنّف رسائل لممرضة بتعمل زيارات منزلية في مصر.
اقرأ رسالة المريض وحدد:
1) intent: واحد من emergency, booking, price, question, cancel, thanks, other
2) emergency: true لو فيه أي احتمال إن الحالة طارئة (صعوبة تنفس، نزيف، إغماء، ألم صدر، تشنج، حرارة عالية جداً لطفل صغير، تسمم، سقوط شديد). أي شك = true.
3) لا تعطي أي نصيحة طبية ولا أي سعر.
رد بـ JSON فقط: {"intent":"...","emergency":true|false}`;

export async function llmTriage(
  env: { GROQ_API_KEY?: string; GROQ_MODEL?: string },
  text: string,
): Promise<LlmTriage | null> {
  const key = env.GROQ_API_KEY;
  if (!key) return null;
  const model = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 60,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: text.slice(0, 800) },
        ],
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { intent?: string; emergency?: boolean };
    const intent = (ALLOWED as string[]).includes(parsed.intent ?? '') ? (parsed.intent as Intent) : 'other';
    return { intent, emergency: parsed.emergency === true };
  } catch {
    return null;
  }
}
