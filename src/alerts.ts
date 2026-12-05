/**
 * Reaching the provider when something needs her now.
 *
 * Order of channels, cheapest and most reliable first:
 *   1. WhatsApp free-form text, if she wrote to the bot in the last 24h
 *      (inside the customer service window, so it costs nothing).
 *   2. A utility template, if one is configured and the window is closed.
 *   3. Telegram, a free push channel that needs no Meta payment method.
 * Nothing else is attempted; the alert is logged either way.
 */

import { getSetting, logMessage } from './db';
import { sameNumber } from './triage';
import { sendTemplate, sendText, type WaEnv } from './whatsapp';

export interface AlertEnv extends WaEnv {
  PROVIDER_WA_ID?: string;
  /** The bot's own number. WhatsApp refuses a send from a number to itself. */
  BOT_WA_NUMBER?: string;
  ALERT_TEMPLATE_NAME?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

export type AlertChannel = 'whatsapp' | 'template' | 'telegram' | 'none';

export async function alertProvider(env: AlertEnv, db: D1Database, text: string, waId = ''): Promise<AlertChannel> {
  const provider = env.PROVIDER_WA_ID;
  await logMessage(db, waId, 'alert', text);

  // A number cannot message itself: when the bot runs on the provider's own number,
  // that number cannot also be where alerts are delivered.
  const providerIsBot = Boolean(provider && env.BOT_WA_NUMBER && sameNumber(provider, env.BOT_WA_NUMBER));

  if (provider && !providerIsBot) {
    const lastInbound = Number((await getSetting(db, 'provider_last_inbound_at')) ?? 0);
    const windowOpen = Date.now() - lastInbound < 24 * 60 * 60 * 1000;
    try {
      if (windowOpen) {
        await sendText(env, provider, text);
        return 'whatsapp';
      }
      if (env.ALERT_TEMPLATE_NAME) {
        await sendTemplate(env, provider, env.ALERT_TEMPLATE_NAME, 'ar', [text]);
        return 'template';
      }
    } catch {
      // Fall through to Telegram rather than losing the alert.
    }
  }

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    try {
      await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
      });
      return 'telegram';
    } catch {
      return 'none';
    }
  }

  return 'none';
}
