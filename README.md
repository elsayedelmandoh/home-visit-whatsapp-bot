# Home-visit WhatsApp bot

A WhatsApp bot for a home-visit health provider (nurse, doctor, physiotherapist, home lab).
It answers patients the moment they write, sorts emergencies from ordinary requests,
collects a complete visit request, and hands it to the provider so she can price and
schedule it herself.

Built for one real pilot client and written to be reused: the engine is generic, the
client's services, areas, hours and prices live in configuration, not in code.

```
patient ──WhatsApp──▶ Cloud API webhook ──▶ Worker ──▶ D1 (state, requests, log)
                                              │
                                              ├─ triage: emergency / booking / price / other
                                              ├─ request capture (5 short questions)
                                              └─ alert to the provider (WhatsApp / Telegram)
```

## What it does

- **Answers 24/7 in Egyptian Arabic**, in the provider's name, for anyone asking about work, including new numbers.
- **Triages every message.** Anything that sounds like an emergency is never booked: the patient gets an
  immediate "this needs urgent care" message with the ambulance number, and the provider gets an alert
  with the number and the original message. Any doubt counts as an emergency.
- **Captures a visit request** in five questions: service, area, address, phone, preferred time.
- **Checks the coverage area** and offers to log out-of-area requests instead of refusing them.
- **Never quotes a price and never confirms an appointment.** The request goes to the provider; she replies
  with the price and the time. That is her decision, not the bot's.
- **Lets her answer through the bot.** On a number registered for the API she cannot use the WhatsApp app,
  so she writes `رد <id> <text>` and the bot sends it to the patient on the same conversation and goes quiet
  on that contact for 24 hours. If the number runs in coexistence instead, her own reply in the app pauses
  the bot the same way.
- **Never answers family and friends.** A mute list holds the numbers it must ignore.
- **Tells patients what happens to their data** before asking anything, and deletes everything about them
  on the words "امسح بياناتي".
- **Reminds patients** of a confirmed visit 24 hours and 1 hour before (off by default; see Configuration).

## What it never does

- It does not give medical advice or a diagnosis.
- It does not invent a price, a time or a confirmation.
- It does not answer a muted number.
- It does not keep media. Photos a patient sends are acknowledged; the bot stores text only.
- It does not diagnose, advise treatment or call a case safe. Its emergency keywords are a safety net that
  can miss cases, never a triage service.

## How a conversation goes

> **Patient:** مساء الخير، عايزة حقنة لبابا بكرة بعد العصر
> **Bot:** الخدمة إيه؟ (حقنة، غيار على جرح، محلول، قسطرة، سحب عينات، قياس ضغط وسكر، متابعة)
> **Patient:** حقنة عضل
> **Bot:** المنطقة إيه؟
> **Patient:** المنطقة
> **Bot:** العنوان بالتفصيل: العمارة والدور والشقة، واسم المريض.
> **Patient:** شارع الجيش، عمارة ٥، الدور التاني، شقة ٧، الاسم محمد
> **Bot:** رقم تليفون للتواصل؟ لو هو نفس الرقم اللي بتبعت منه اكتب "نفس الرقم".
> **Patient:** نفس الرقم
> **Bot:** الميعاد اللي يناسبك إمتى؟ (ملحوظة: مقدمة الخدمة مش متاحة من 08:00–14:00، إلا في الطوارئ)
> **Patient:** بكرة بعد العصر حوالي ٤
> **Bot:** وصلني طلبك ✅ هبعتلك السعر والميعاد من مقدمة الخدمة على نفس المحادثة دي.

The provider then receives the same request as a structured message with an id, and answers
"تم 12 150 جنيه" to mark it confirmed.

## Emergency rules

The keyword list covers the usual killers: breathing difficulty, bleeding, fainting, chest pain,
seizure, very high fever in an infant, choking, drowning, a fall, an overdose, poisoning, labour.
Negations are understood, so "مفيش نزيف" does not raise an alarm.

- Emergency → no booking, patient told to call 123, provider alerted at once.
- Still no acknowledgement after three minutes → the patient is told to call 123 again and the provider
  is alerted a second time (the cron sweep does this).
- The rules keep working when the bot is paused or switched off: a human being present is not a reason
  for a patient in trouble to get silence.

See [docs/emergency-triage.md](docs/emergency-triage.md).

## Architecture

| Piece | Choice | Why |
|---|---|---|
| Runtime | Cloudflare Workers | Free tier, always on, no server and no card |
| Storage | D1 (SQLite) | Same free plan, one binding, no external database |
| Channel | WhatsApp Cloud API | Where the patients already are |
| Understanding | Keyword rules + optional Groq LLM | Rules never fail; the model only adds emergencies, never removes one |
| Alerts | WhatsApp (24h window) → utility template → Telegram | Cheapest working channel first, free push as the fallback |
| Scheduling | Cron trigger every 10 minutes | Reminders and the 3-minute emergency escalation |

Details: [docs/architecture.md](docs/architecture.md).

## Repo layout

```
src/
  index.ts      webhook, routing, handlers, cron sweep
  flow.ts       conversation state machine (pure, no I/O)
  triage.ts     Arabic normalisation, emergency detection, intent, area matching
  messages.ts   every Arabic string the bot says
  config.ts     client configuration and defaults
  db.ts         D1 queries
  whatsapp.ts   Cloud API client + webhook signature check
  alerts.ts     provider alert channels
  llm.ts        optional Groq classification
  sim.ts        dry-run endpoint helpers (try the flow with no WhatsApp number)
migrations/     D1 schema
site/           trust page template (placeholders only) + fill script
test/           unit tests (vitest)
docs/           architecture, flow, triage, configuration, deployment, privacy, checklist
```

## Try it without WhatsApp

The Meta app and the test number are not needed to see the bot work. With a `SIM_KEY` secret set on the
worker, `POST /dev/simulate` runs the same handler the webhook runs and returns the replies instead of
sending them, so the conversation, the saved request, the emergency path and the provider alert can all be
checked against the real deployed database.

```bash
curl -s https://home-visit-bot.<subdomain>.workers.dev/dev/simulate \
  -H "x-sim-key: $SIM_KEY" -H 'content-type: application/json' \
  -d '{"from":"+201000000001","text":"مساء الخير عايزة حقنة لبابا بكرة"}'
```

`/dev/reset` deletes the rows a dry run created. Both routes answer `404` unless the key is set and sent.
See [docs/simulator.md](docs/simulator.md).

## Trust page

Patients get a link with their confirmation to a page that says who is coming: photo, qualification,
experience, services, areas, payment methods. `site/index.html` is a template with placeholders only and
`node site/fill.mjs provider.json` writes the filled page into gitignored `site/out/`, so the client's name,
photo and number never enter the repository. Publishing, wiring and the honesty rules:
[docs/trust-page.md](docs/trust-page.md).

## Tests

```bash
npm install
npm test          # 41 unit tests: triage, area matching, phone matching, the flow, the webhook
                  # signature, the dry-run guard
npm run typecheck
```

## Status

Pilot build, deployed and running.

- Live: Cloudflare Worker `home-visit-bot` on the free plan at
  `https://home-visit-bot.elsayedelmandoh.workers.dev`, D1 `home-visit-bot`
  (`e745e081-8f0d-4f02-abc6-4500a882b2e9`, WNAM), HTTPS, `GET /health`, a 10-minute cron sweep, and the
  dry-run endpoint for testing without WhatsApp.
- Secrets on the worker: `VERIFY_TOKEN`, `SIM_KEY`, `BOT_WA_NUMBER`.
- Secrets still missing: `APP_SECRET`, `WHATSAPP_TOKEN`, `PHONE_NUMBER_ID`, `PROVIDER_WA_ID`, and optionally
  `ALERT_TEMPLATE_NAME` or `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.
- Tested: 41 unit tests plus typecheck in CI, and a full dry-run conversation against the deployed worker.
- Gated: the bot stays on Meta's test number with synthetic cases until `docs/production-checklist.md` is
  cleared and the client signs it. Until `APP_SECRET` is set, every webhook POST answers `503` by design.

What is pending, in order:

1. The Meta app: `docs/meta-app-setup-ar.md` is the click path; it yields the test number, the phone number
   id, the permanent token and the app secret.
2. A second WhatsApp number for the provider, for alerts and operator commands - her own number is the bot's
   number and cannot message itself (`docs/architecture.md`, "Who the operator is").
3. The owner's backup of her WhatsApp chats, before her number is registered at all.
4. An approved utility template or Telegram, so an alert can leave the 24-hour window.
5. The client sign-off block in `docs/production-checklist.md`.

## Licence

Private pilot code. Not for redistribution.

## Author

Elsayed Elmandoh - NLP/LLM Engineer - [elsayedelmandoh.github.io](https://elsayedelmandoh.github.io/)
