# Home-visit WhatsApp bot

An Arabic WhatsApp bot for a home-visit health provider (nurse, doctor, physiotherapist, home lab).
It answers patients the moment they write, sorts emergencies from ordinary requests, collects a
complete visit request in five short questions, and hands it to the provider so she can price and
schedule it herself.

Built as a pilot for a home-visit provider and written to be reused: the engine is generic, and a
provider's services, areas, hours, prices and wording live in configuration, not in code.

**What it is, and what it is not.** The person it serves visits clients at home. The bot collects a
home-visit request - the service, the area, the address, a phone number and the time the patient
wants - and hands it to her to price and schedule. It is **not** a clinic reception desk and **not** an
appointment-desk bot: there is no clinic schedule, no queue, no rooms and no front-desk handoff. For the
clinic booking case there is a separate repo:
[small-business-whatsapp-bot](https://github.com/elsayedelmandoh/small-business-whatsapp-bot).

**Live demo:** [elsayedelmandoh-home-visit-bot-demo.static.hf.space](https://elsayedelmandoh-home-visit-bot-demo.static.hf.space/)
— the real handler running in your browser, with SQLite in WebAssembly. No WhatsApp number and no signup.

![The bot collecting a visit request](docs/images/demo-booking.png)

![The two phones side by side: the five questions answered in Arabic, and the finished request arriving on the provider's phone](docs/images/home-visit-bot-card.png)

```
patient ──WhatsApp──▶ Cloud API webhook ──▶ Worker ──▶ D1 (state, requests, log)
                                              │
                                              ├─ triage: emergency / booking / price / other
                                              ├─ request capture (5 short questions)
                                              └─ alert to the provider (WhatsApp / Telegram)
```

## Demo

Also on YouTube: [Home-visit booking bot — WhatsApp demo](https://youtu.be/Pw0ArebG30o).

## Where it stands

The bot is complete and it runs: the engine, the flow, the alerts, the storage, 41 tests, and a
demo that drives the same handler without WhatsApp. What it does not have is a phone number.

**A number is the one thing missing, and it is the provider's decision.** A provider usually wants
the bot on the WhatsApp number patients already know, but a number connected to the Cloud API cannot
also be used in the WhatsApp app, so putting the bot there would take that WhatsApp away. The
alternatives are a second number for the bot, or a Meta partner arrangement (coexistence) that keeps
both on one number. Nothing has been registered and no number has been touched, so the bot runs in
dry run only.
See [The open question: the number](#the-open-question-the-number).

## What it does

- **Answers 24/7 in Egyptian Arabic**, in the provider's name, for anyone asking about work,
  including new numbers.
- **Triages every message.** Anything that sounds like an emergency is never booked: the patient gets
  an immediate "this needs urgent care" message with the ambulance number, and the provider gets an
  alert with the number and the original message. Any doubt counts as an emergency.
- **Captures a visit request** in five questions: service, area, address, phone, preferred time.
- **Checks the coverage area** and offers to log out-of-area requests instead of refusing them.
- **Never quotes a price and never confirms an appointment.** The request goes to the provider; she
  replies with the price and the time. That is her decision, not the bot's.
- **Lets her answer through the bot.** She writes `رد <id> <text>` and the bot sends it to the patient
  on the same conversation, then goes quiet on that contact for 24 hours.
- **Never answers family and friends.** A mute list holds the numbers it must ignore.
- **Tells patients what happens to their data** before asking anything, and deletes everything about
  them on the words "امسح بياناتي".
- **Reminds patients** of a confirmed visit 24 hours and 1 hour before (off by default; see
  [Configuration](docs/configuration.md)).

## What it never does

- It does not give medical advice or a diagnosis.
- It does not invent a price, a time or a confirmation.
- It does not answer a muted number.
- It does not keep media. Photos a patient sends are acknowledged; the bot stores text only.
- It does not diagnose, advise treatment or call a case safe. Its emergency keywords are a safety net
  that can miss cases, never a triage service.

## The conversation, question by question

The order is fixed, because it is the order a provider needs to price and plan a visit: what, where,
who, how to reach them, when.

| # | The bot says | The patient answers | What happens |
|---|---|---|---|
| 0 | Greeting: who it is, that the provider sets the price and time, the emergency instruction, and what happens to their data | anything that reads like a request | only on the first message from a number |
| 1 | `الخدمة إيه؟ (حقنة، غيار على جرح، محلول، قسطرة، سحب عينات، قياس ضغط وسكر، متابعة)` | `حقنة عضل` | free text, stored as-is |
| 2 | `المنطقة إيه؟` | `نصر` | matched against the covered areas, see [out of area](#out-of-area) |
| 3 | `العنوان بالتفصيل: العمارة والدور والشقة، واسم المريض.` | `شارع النيل، عمارة ١٢، الدور التالت، شقة ٥، الاسم محمود` | the name is pulled out of the address answer when the patient writes it |
| 4 | `رقم تليفون للتواصل؟ لو هو نفس الرقم اللي بتبعت منه اكتب "نفس الرقم". (+2010…)` | `نفس الرقم` or a number | digits are kept, anything else is stripped |
| 5 | `الميعاد اللي يناسبك إمتى؟ (ملحوظة: … مش متاحة من 08:00–14:00، إلا في الطوارئ)` | `بكرة بعد العصر حوالي ٤` | free text, stored as-is |
| 6 | `وصلني طلبك ✅` + `هبعتلك السعر والميعاد من … على نفس المحادثة دي.` | | the request is saved and the provider is alerted |

The patient can leave at any point: `إلغاء` drops the draft and acknowledges. A message that reads
like an emergency jumps the queue from any of these steps.

The questions are asked one at a time, and only the current one is accepted: a patient who writes
three things in one message gets asked the first question again, not a guess.

## The pricing rule

The bot has no price list and no price logic. `pricePolicy` is one sentence of configuration and it is
the whole answer to any price question:

> السعر بيتحدد لكل حالة حسب الخدمة والمنطقة، وبيتبعتلك قبل الزيارة.

followed by `ابعتلي تفاصيل الحالة والمنطقة وأنا أوصلها للسعر.` — that is, "send me the details and I
will get you the price". The provider sets the price per case, because she is the one who knows the
case, the distance and her own time. A test asserts that the reply to `الحقنة بكام؟` contains no
number followed by a currency.

![A price question answered with the rule, not a number](docs/images/demo-price.png)

## Emergencies

Anything that matches the emergency list stops the flow, from any state, including mid-booking.

- **The patient is told** the case needs immediate attention, that the provider is being told now, and
  to call the ambulance on `123` if it gets worse. The message says plainly that the bot is not a
  doctor and not a substitute for the ambulance.
- **The provider is alerted** at once with the number, the original message and which symptoms fired.
- **The request is not booked.** An emergency is not an appointment.
- **Negations are understood**: `مفيش نزيف` is not a bleed, `من غير تشنج` is not a seizure.
- **It keeps working when the bot is off.** A paused bot still answers emergencies: the pause means a
  human is present, not that nobody is.
- **Silence escalates.** If the provider has not acknowledged after three minutes, the patient is told
  again to call `123` and the provider is alerted a second time by the cron sweep.

The keyword list covers breathing difficulty, bleeding, fainting, chest pain, seizure, very high fever
in an infant, choking, drowning, a fall, an overdose, poisoning and labour. The optional LLM layer can
add an emergency the keywords missed; it can never clear one. Details and the wording rules:
[docs/emergency-triage.md](docs/emergency-triage.md).

![An emergency: ambulance instruction to the patient, alert to her](docs/images/demo-emergency.png)

## Out of area

The covered areas are configuration. Matching is fuzzy on purpose (`نصر` matches `مدينة نصر`, and
Arabic spelling variants are normalised first), because patients do not type a list entry.

If the area does not match, the bot says so, names the covered areas, and offers two ways forward:

> معلش، "الإسكندرية" بره المناطق اللي بنغطيها (مدينة نصر، المعادي).
> لو حابب أسجل الطلب عشان تتواصل معاك لو النطاق اتوسّع، اكتب "سجّل".
> ولو عايز تكمل على منطقتك، اكتب "كمّل".

`سجّل` keeps the request and marks it `خارج النطاق` in the notes, so the provider sees the demand
outside her area. `كمّل` continues the normal flow. Either way the patient is not left at a dead end.

![Out of area, with a way to log the request anyway](docs/images/demo-outside.png)

## How she answers through the bot

On a number connected to the Cloud API, the provider cannot use the WhatsApp app on that number. So
she works from her own phone through the bot, by writing commands to it:

| She writes | What happens |
|---|---|
| `تم 12 150 جنيه` | request 12 is marked confirmed with her note; the reminder window opens |
| `رد 12 السعر 150 جنيه والميعاد بكرة ٤` | her words go to the patient on the same conversation, and the bot goes quiet on that contact for 24 hours |
| `الغاء 12` | the request is cancelled |
| `حظر 01000000000` | that number is never answered again |
| `امسح 01000000000` | everything stored about that number is deleted |
| `ايقاف` / `تشغيل` | the bot stops answering (emergencies still get through) and starts again |

If she replies to a patient from the WhatsApp app instead (coexistence mode), the echo webhook sees
it and pauses the bot on that contact the same way. The Arabic guide written for her is
[docs/provider-guide-ar.md](docs/provider-guide-ar.md).

![The organised request as it reaches her phone](docs/images/demo-provider.png)

## Architecture

| Piece | Choice | Why |
|---|---|---|
| Runtime | Cloudflare Workers | Free tier, always on, no server and no card |
| Storage | D1 (SQLite) | Same free plan, one binding, no external database |
| Channel | WhatsApp Cloud API | Where the patients already are |
| Understanding | Keyword rules + optional Groq LLM | Rules never fail; the model only adds emergencies, never removes one |
| Alerts | WhatsApp (24h window) → utility template → Telegram | Cheapest working channel first, free push as the fallback |
| Scheduling | Cron trigger every 10 minutes | Reminders and the 3-minute emergency escalation |

The code is split so the interesting part has no I/O:

- `src/flow.ts` — the state machine. Pure: session in, replies and the next session out. This is what
  the tests drive and what the demo runs.
- `src/triage.ts` — Arabic normalisation, emergency detection, intent, area matching. Pure.
- `src/messages.ts` — every Arabic string the bot says, in one place, so wording never touches logic.
- `src/index.ts` — the plumbing: verify the signature, parse the payload, load the session, act, store.
- `src/db.ts` — every SQL statement the bot uses.
- `src/whatsapp.ts`, `src/alerts.ts`, `src/llm.ts` — the three outbound edges.
- `src/sim.ts` — the dry-run route, which is also what the demo drives.

Sessions live in D1, one row per number, so a cold start never loses where a patient was. Requests,
emergencies, the message log and the settings are their own tables
([migrations/0001_init.sql](migrations/0001_init.sql)).

Deeper: [docs/architecture.md](docs/architecture.md).

## Demo mode: the bot without WhatsApp

The bot cannot be tested end to end until a number exists. The demo exists so the engine can be shown,
and tested, before that.

```bash
npm install
npm run demo          # -> http://localhost:8787
```

That starts a local server which loads `src/index.ts` — the same entry point Cloudflare runs — and
calls its `fetch` handler with `POST /dev/simulate`, the dry-run route the deployed Worker already
exposes. The replies on the page are the ones the real handler produced, and the requests it saves go
through the same SQL.

Only two things are replaced:

- **D1 becomes a local SQLite file** (`demo/d1.mjs` implements the handful of D1 methods the bot uses).
- **Nothing is sent to WhatsApp.** The dry-run route writes into a sink instead of calling the Cloud
  API, so no message can leave, and no Meta credentials are needed.

The page has two phones: the patient's chat and the provider's, so a request can be seen arriving on
both ends at once. The provider is set up as `مقدمة الخدمة` with her services, areas, hours and pricing
rule in `demo/config.mjs`, and both chats are wired to the numbers in that same file.

| Command | What it does |
|---|---|
| `npm run demo` | the interactive demo: type as the patient on the right, or send her commands from the left |
| `npm run demo:shots` | replays five scenes and writes the screenshots in `docs/images/` |
| `npm run demo:record` | records the whole scripted demo to `demo/out/home-visit-bot-demo.mp4` |
| `npm run demo:static` | builds the server-free demo (the live one above) into `demo/browser/out` |

The live demo is the same handler with no server at all: `demo/browser/bridge.ts` bundles
`src/index.ts` for the page, `demo/d1.mjs`'s job is done by `demo/browser/d1-sqljs.ts` over sql.js, and
`npm run demo:static` writes a folder of plain files that any static host can serve.

The recording is a real screen capture of the page (Chrome's screencast), not a re-render:
[docs/images/home-visit-bot-demo.mp4](docs/images/home-visit-bot-demo.mp4).

The same dry run works against the deployed Worker with a `SIM_KEY` secret, which is how the
production flow was exercised before any number existed. See [docs/simulator.md](docs/simulator.md).

## Run it locally

Requires Node 22 or newer (the demo uses `node:sqlite`).

```bash
npm install
npm test            # 41 tests
npm run typecheck
npm run demo        # the demo above
```

To run the Worker itself, with the real webhook route and a local D1:

```bash
cp .dev.vars.example .dev.vars      # then fill it in
npm run db:local                    # apply migrations to the local D1
npm run dev                         # wrangler dev
```

With no `APP_SECRET` set, `POST /webhook` answers `503`: the bot fails closed rather than accept a
payload it cannot prove came from Meta. `GET /webhook` still answers the verification handshake with
the right `VERIFY_TOKEN`.

## Deploy

```bash
npx wrangler d1 create home-visit-bot      # paste the database_id into wrangler.toml
npm run db:remote                          # apply migrations
npx wrangler secret put VERIFY_TOKEN
npx wrangler secret put APP_SECRET
npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put PHONE_NUMBER_ID
npx wrangler secret put PROVIDER_WA_ID     # where her alerts go - not the bot's own number
npm run deploy
```

Then point the Meta app's webhook at `https://<worker>/webhook` with the same verify token, and
subscribe to the `messages` field. The click path, in Egyptian Arabic, is
[docs/meta-app-setup-ar.md](docs/meta-app-setup-ar.md); the gate list is
[docs/production-checklist.md](docs/production-checklist.md).

`GET /health` reports what is wired: whether the database answers, whether an alert has a channel that
works outside the 24-hour window, and whether the provider number is accidentally the bot's own.

## Tests

```bash
npm test
```

41 tests in four files, all on the pure parts:

- `test/triage.test.ts` — normalisation, emergency phrases, negations, intents, area and phone matching.
- `test/flow.test.ts` — the five questions, the out-of-area branch, cancelling, the emergency jump,
  name extraction, and that no price is ever quoted.
- `test/whatsapp.test.ts` — signature verification, including the case where no secret is configured.
- `test/sim.test.ts` — the dry-run guard and the reset.

CI runs `npm ci`, `npm run typecheck` and `npm test` on every push and pull request
([.github/workflows/ci.yml](.github/workflows/ci.yml)).

## Repo layout

```
src/            the Worker: flow, triage, copy, db, whatsapp, alerts, llm, sim
test/           unit tests (vitest)
migrations/     D1 schema
demo/           the local demo: D1 shim, server, page, screenshot and recording scripts
docs/           architecture, flow, triage, configuration, deployment, privacy, checklist, images
site/           trust page template (placeholders only) + fill script
```

## Configuration

Everything client-specific is a `provider_config` row in `settings`, not a file:

```json
{
  "displayName": "مقدمة الخدمة",
  "services": ["حقن", "غيار على جرح", "محاليل"],
  "areas": ["مدينة نصر", "المعادي"],
  "busyWindows": [{ "start": "08:00", "end": "14:00", "label": "شيفت" }],
  "paymentMethods": ["كاش", "إنستاباي"],
  "emergencyNumber": "123",
  "pricePolicy": "السعر بيتحدد لكل حالة حسب الخدمة والمنطقة، وبيتبعتلك قبل الزيارة.",
  "timezone": "Africa/Cairo"
}
```

That is what makes the engine reusable: a new client is a new row, not a new fork. The full list,
the defaults, and how to set it on a deployment are in [docs/configuration.md](docs/configuration.md).

## Privacy

- The audit log keeps metadata by default (who, direction, length), not the patient's words.
- Requests are kept for a year, emergencies for 90 days, the log for 30 days, and all of it is
  configurable.
- A patient can write `امسح بياناتي` at any time and every row about them is deleted.
- No medical history and no images are collected. Photos are acknowledged and dropped.
- The trust page is filled from a gitignored file, so the provider's name, photo and number never
  enter the tracked files. Details: [docs/data-and-privacy.md](docs/data-and-privacy.md).

## What is deliberately not built yet

- **No appointment confirmation.** The bot never promises a time. She confirms with `تم <id> <price>`.
- **No calendar.** Nothing is written to her calendar; the confirmed request lives in the bot's table.
- **No payments.** Cash and InstaPay are named in the trust page; nothing is collected in the chat.
- **No medical content.** No symptom triage, no dosage, no advice — by design, and by the line the
  bot repeats to patients.
- **No dashboard.** She works from WhatsApp. An admin view would be the next thing to build.
- **No multi-client mode.** One deployment serves one provider; the config makes reuse cheap, but
  there is no tenant layer, no shared database and no billing.
- **No media handling.** Voice notes get a fixed "write it please" reply; images are acknowledged and
  dropped rather than stored.
- **Reminders are off** until a confirmed visit time is stored (`REMINDERS_ENABLED`).
- **No automatic language detection.** Arabic only; a message in English gets the Arabic fallback.

## The open question: the number

This is the one thing blocking a launch, and it is not a technical decision.

A WhatsApp number can be connected to the Cloud API, or used in the WhatsApp app, but not both. A
provider who has answered patients on one number for years is unlikely to want to give it up, and
that is reasonable: it is the number on her business cards.

The options, as they stand:

1. **A second number for the bot.** She keeps her number and her WhatsApp exactly as they are; patients
   reach the bot on a new number. Cheapest and safest, but the bot is not where her patients already
   are, so it has to be promoted.
2. **Her number moves to the bot.** The bot answers on the number everyone knows. She loses WhatsApp
   on that number and would work from the bot's commands, or from another app. This is the one that
   needs her chats backed up first.
3. **Coexistence through a Meta partner.** Her number stays in the app while the API answers on the
   same number. Meta only enables this for some accounts and only through a partner provider, which
   costs a monthly fee that does not fit this price point.

Nothing has been registered and no Meta app has been pointed at a real account. The bot runs in dry
run only. When a provider decides, the work is: back up her chats, register the chosen number, set
`PROVIDER_WA_ID` to a number that is not the bot's own, and
clear [docs/production-checklist.md](docs/production-checklist.md).

## Licence and status

A working pilot, published as part of [Elsayed Elmandoh's portfolio](https://elsayedelmandoh.github.io/).
It runs in dry run only: no WhatsApp number is registered, nothing is sent to Meta, and every reply in
the live demo comes from the same handler against a local database.

MIT. See [LICENSE](LICENSE).

## Author

Elsayed Elmandoh — NLP/LLM Engineer — [elsayedelmandoh.github.io](https://elsayedelmandoh.github.io/)
