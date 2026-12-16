# Configuration

## Where the client's data lives

Nothing about the client is in the repository. The bot reads a single JSON row from the `settings` table
under the key `provider_config`, merged on top of the defaults in `src/config.ts`.

```json
{
  "displayName": "مقدمة الخدمة",
  "services": ["حقن", "غيار على جرح", "محاليل", "قسطرة", "سحب عينات", "قياس ضغط وسكر", "متابعة حالة"],
  "areas": ["مدينة نصر", "المعادي"],
  "busyWindows": [{ "start": "08:00", "end": "14:00", "label": "شيفت" }],
  "paymentMethods": ["كاش", "إنستاباي"],
  "emergencyNumber": "123",
  "pricePolicy": "السعر بيتحدد حسب الحالة والمنطقة، وهنبعتلك السعر قبل الزيارة.",
  "trustProfileUrl": "",
  "timezone": "Africa/Cairo",
  "reminderLeadHours": [24, 1]
}
```

Write it once with:

```bash
npx wrangler d1 execute home-visit-bot --remote \
  --command "INSERT OR REPLACE INTO settings (key, value) VALUES ('provider_config', '<json>')"
```

or from the Cloudflare dashboard: D1 -> home-visit-bot -> Console -> the same statement.

## Changing services, areas or hours later

Edit that JSON. No deploy, no code change. The next message uses the new values.

- `areas` empty means "do not block anyone on the area": the bot collects the area and moves on.
- `busyWindows` only changes what the bot says when it asks for a time. The bot does not offer slots,
  so a busy window can never be booked by mistake.
- `pricePolicy` is the whole pricing behaviour. The bot has no other place to produce a number.
- `trustProfileUrl` empty removes the link from confirmations.
- `timezone` is what a confirmed visit time is read in, and what the calendar event is written in.

## Confirming a visit

She confirms with `تم <id> <price and notes> [<date> <time>]`. With a time the visit becomes a calendar
event and a slot that already has something in it is refused; without one it confirms the request and
nothing else. The format, the timezone rules and the calendar setup are in
[google-calendar.md](google-calendar.md).

## Environment variables and secrets

| name | where | meaning |
|---|---|---|
| `WHATSAPP_TOKEN` | secret | Cloud API access token |
| `PHONE_NUMBER_ID` | secret | the WhatsApp business phone number id |
| `VERIFY_TOKEN` | secret | the string you type into Meta's webhook setup |
| `APP_SECRET` | secret, **required** | Meta app secret. The webhook refuses every POST until it is set: no secret, no way to prove a payload came from Meta |
| `PROVIDER_WA_ID` | secret | the provider's own number, international form, digits only |
| `GROQ_API_KEY` | secret, optional | turns on the LLM triage pass, and on voice-note transcription when `STT_PROVIDER` is `auto` |
| `STT_PROVIDER` | var, optional | `auto` (default), `groq`, `workers-ai`, `off` — see [voice-notes.md](voice-notes.md) |
| `STT_MODEL` | var, optional | overrides the transcription model id |
| `GOOGLE_SA_JSON` | secret, optional | service account key for the calendar, as JSON — see [google-calendar.md](google-calendar.md) |
| `GOOGLE_CALENDAR_ID` | secret, optional | the calendar she shared with that service account |
| `CALENDAR_MODE` | var, optional | `auto` (default), `google`, `local`, `off` |
| `VISIT_MINUTES` | var, optional | how long a confirmed visit blocks the calendar, default 60 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | secret, optional | free push channel for alerts |
| `ALERT_TEMPLATE_NAME` | secret, optional | utility template used when the 24h window is closed |
| `REMINDERS_ENABLED` | var | `"true"` turns the reminder sweep on |
| `GROQ_MODEL` | var | defaults to `llama-3.3-70b-versatile` |
| `LOG_BODIES` | var | `"full"` keeps inbound text in the audit log; anything else keeps metadata only |
| `RETENTION_DAYS_LOG` | var | audit log retention, default 30 |
| `RETENTION_DAYS_EMERGENCY` | var | emergency rows, default 90 |
| `RETENTION_DAYS_REQUEST` | var | closed requests, default 365 |
| `SIM_KEY` | secret, optional | turns on the dry-run endpoint (`docs/simulator.md`) |

```bash
npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put PHONE_NUMBER_ID
npx wrangler secret put VERIFY_TOKEN
npx wrangler secret put APP_SECRET
npx wrangler secret put PROVIDER_WA_ID
```

## Mute list

Family and friends go into `muted_numbers`, matched on the last nine digits so `+2010...` and `010...`
are the same number:

```bash
npx wrangler d1 execute home-visit-bot --remote \
  --command "INSERT OR REPLACE INTO muted_numbers (number, reason, created_at) VALUES ('201000000000','family', 0)"
```

The provider can also add one herself by sending "حظر <number>" to the bot.
