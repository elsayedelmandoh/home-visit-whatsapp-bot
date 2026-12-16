# Production checklist

The bot stays on Meta's test number, with synthetic cases only, until every line below is cleared.
"Cleared" means the item is implemented, verified in the deployed worker, and, where it touches a patient
or the client, approved by the client. Nothing goes live on a real number before he signs the list.

Status at the last update: 6 of 12 cleared, 6 waiting on the client, on Meta or on the backup.

| # | Gate | Status | Evidence |
|---|---|---|---|
| 1 | Webhook verifies Meta's POST signature | Cleared | `src/whatsapp.ts` `verifySignature`, `src/index.ts` `/webhook`, `test/whatsapp.test.ts` (5 tests) |
| 2 | Privacy notice before the patient shares anything | Cleared in code, wording needs the client's approval | first message, `src/messages.ts` `greeting` |
| 3 | Only booking essentials collected | Cleared | request fields, `logInbound`, `docs/data-and-privacy.md` |
| 4 | Clear human handoff | Cleared | `رد <id> <text>` sends her reply to the patient and pauses the bot 24h; coexistence echo pauses it too |
| 5 | Explicit: no triage, no diagnosis, no medical advice | Cleared in code, limitation needs the client's acknowledgement | `src/messages.ts` `emergencyPatient`, "What the bot is not" below |
| 6 | Retention and deletion defined | Cleared | `purgeOldData`, patient `امسح بياناتي`, provider `امسح <رقم>` |
| 7 | Client approves routing, storage, and any public photo or qualification | **Waiting on the client** | sign-off block below |
| 8 | Business verification, done by the client | **Waiting on the client** - her task, her timeline; until she does it the account sits at the 250 unique-users limit | `docs/deployment.md`, Meta messaging-limits doc |
| 8b | An alert reaches the provider even when her own 24-hour window is closed | **Waiting on the Meta app** (approved utility template) or his Telegram token | `src/alerts.ts`, `/health` `alerts.independent_of_window` |
| 8c | A second WhatsApp number exists for alerts and operator commands (`PROVIDER_WA_ID`), different from the bot's number | **Waiting on the client** | `docs/architecture.md` "Who the operator is", `/health` `alerts.provider_number` |
| 9 | Her own number is only registered after the chat backup and after she is told she loses WhatsApp on it | **Waiting on him** (backup) and on her (being told) | `docs/deployment.md`, "The decision for this pilot" |
| 10 | Live number only after 1-9 | **In force** | test number only, test recipients only |

## 1. Signature validation

Meta signs every POST with the app secret: `X-Hub-Signature-256: sha256=<hex hmac of the raw body>`.

The worker:

1. refuses every POST with `503 app secret not configured` when `APP_SECRET` is unset, so a missing
   secret can never leave an open webhook;
2. reads the raw body before parsing it, because the signature covers the bytes, not the JSON;
3. computes `HMAC-SHA256(app secret, raw body)` and compares it to the header with a length-safe,
   constant-time comparison (`safeEqual`), so a wrong or partial signature cannot pass;
4. answers `401 bad signature` on any mismatch and does nothing else.

The GET handshake (`hub.verify_token`) is a separate thing and is only used to register the webhook.

What proves it:

- `test/whatsapp.test.ts` signs a payload the way Meta does and asserts: the correct signature passes;
  a tampered body with the original signature is rejected; a signature from another secret is rejected;
  a missing, empty or non-`sha256` header is rejected; and with no secret configured everything is
  rejected.
- Against the deployed worker, `POST /webhook` with no signature is refused (see "Verify the live worker").

## 2. Privacy notice

The first message tells the patient, before any question:

- that what they write reaches the provider so she can answer;
- that the request is recorded for a limited time;
- that no medical history and no photos are requested;
- that they can write "امسح بياناتي" at any time and everything about them is deleted.

The wording is a draft: the client approves the final Arabic before the number goes live, because the
notice is a promise made in her name.

## 3. Booking essentials only

Collected and stored: service, area, address, phone, preferred time, and the name the patient writes.
Nothing else is asked.

- No medical history, no symptoms questionnaire, no photos, no documents.
- The audit log keeps metadata by default (`[text 42]`), not the patient's words. `LOG_BODIES=full`
  turns the text back on for debugging a deployment and is off in production.
- The one place a patient's own words are kept is an emergency row, because the provider has to know what
  happened; it is deleted after 90 days.
- Media (photos, voice notes) is never downloaded or stored: an image is answered as `[صورة]`.

## 4. Human handoff

- The provider answers a patient from her own WhatsApp and the bot goes quiet on that contact for 24 hours
  (`smb_message_echoes`). No patient gets two answers at once.
- She can stop the whole bot with "ايقاف" and start it with "تشغيل". Emergencies keep working while it is
  stopped, on purpose.
- Every request reaches her with the number and a one-line "reply تم <id> <price>" instruction.
- Emergencies: she is alerted immediately, and if she has not acknowledged within three minutes the
  patient is told to call the ambulance again and she is alerted a second time.

## 5. No triage, no diagnosis, no medical advice

The bot does not diagnose, does not advise treatment, and never says a case is safe. What it does is a
keyword safety net: certain phrases (can't breathe, bleeding, chest pain, seizure, and similar) stop the
booking and send the patient to the ambulance number while alerting the provider. The emergency message
says plainly: "أنا مساعد آلي، مش بديل عن الطبيب أو الإسعاف، ومش بدي تشخيص ولا علاج."

Limits, stated in the repo and to the client:

- the keyword net can miss an emergency phrased unusually; the optional LLM pass can only add an
  emergency, never remove one;
- a missed emergency is answered as an ordinary request, which the provider then handles;
- the bot never replaces a human judgment about a patient's condition.

The client acknowledges this before go-live.

## 6. Retention and deletion

| table | kept | why |
|---|---|---|
| `message_log` | 30 days | debugging only; metadata by default |
| `emergencies` | 90 days | the provider may need to look back at what happened |
| `requests` | 365 days once confirmed or cancelled | her own record of visits |
| `sessions` | until the flow finishes or the patient asks for deletion | so a restart never loses a request |

The cron sweep deletes expired rows every 10 minutes (`purgeOldData`), and the values can be changed with
`RETENTION_DAYS_LOG`, `RETENTION_DAYS_EMERGENCY`, `RETENTION_DAYS_REQUEST`.

Deletion paths:

- patient: writes "امسح بياناتي" -> every row for that number is deleted and confirmed back;
- provider: writes "امسح <number>" -> same, from her side;
- operator: `DELETE FROM ... WHERE wa_id = ?` per table, documented in `docs/data-and-privacy.md`.

## 7. Client approval (waiting on him)

The client confirms, in writing, before a real number goes live:

- [ ] routing: which number receives the requests and the alerts;
- [ ] storage: what is stored, where, for how long, and who can read it (this document, in Arabic);
- [ ] the privacy notice wording patients will see;
- [ ] the emergency wording, and that the keyword net is a safety net, not a triage service;
- [ ] any photo, qualification, area list or service list published on the trust page;
- [ ] the mute list of family numbers.

## 8. Business verification (the client's step)

Her account is not verified, and that is her task, not ours: Meta Business Suite / Security Center, her own
documents, days rather than minutes.

What it does and does not gate, as Meta documents it today:

- it does **not** block going live: a new business portfolio can reach 250 unique users per rolling 24 hours
  outside the customer service window, which is far above this pilot's volume;
- it **does** cap growth: verification is one of the paths that raises the limit to 2,000, and automatic
  scaling goes up from there;
- it is also a precondition for partner-only features, coexistence included.

Patients start the conversation, so the bot's replies sit inside the 24-hour customer service window and are
not what the limit counts. The alert sent to the provider while her window is closed is the traffic that can.

## 8b. Alerts must not depend on her writing first

`src/alerts.ts` tries, in order: free-form WhatsApp while her own 24-hour window is open, then an approved
utility template, then Telegram. The first is free but only exists if she has written to the bot recently, so
the guarantee comes from one of the other two:

- **utility template**: created in the Meta app, approved by Meta, name put in `ALERT_TEMPLATE_NAME`. Costs a
  little per message outside the window and counts against the messaging limit, which is what the limit is for.
- **Telegram**: a bot token and her chat id in `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`. Free, no window, no
  limit, and works today.

`GET /health` reports `alerts.independent_of_window`; it must be `true` before go-live, and a first real
emergency alert should be watched end to end on the test number.

## 8c. Voice notes and the calendar, before patients use them

**Voice notes.** `/health` reports `stt.provider`. It must not be `none` on a deployment where patients
can send audio, and one real voice note on the test number should be checked end to end: the bot repeats
`فهمت: ...` with the right words, then asks the right question. Send one emergency as a voice note too and
confirm the provider alert carries the transcript plus `(رسالة صوتية)`. The daily caps are in
[docs/voice-notes.md](voice-notes.md); a single provider's pilot is nowhere near them.

**Calendar.** `/health` reports `calendar.mode` and `calendar.google_configured`. With Google configured,
two things are worth doing once by hand on the test number:

1. confirm one request with a time, and see the event appear on her calendar with the address and the
   request id in it;
2. confirm a second request into the same slot and see it refused, with the first visit named.

Then check the failure path on purpose: clear `GOOGLE_CALENDAR_ID`, confirm with a time, and confirm that
nothing is confirmed and she is told, and that `تم <id> <price>` without a time still works. The setup and
the free-tier terms are in [docs/google-calendar.md](google-calendar.md).

## 9. Her number, before it is touched

The bot runs on her own number, and registering a number on the WhatsApp Business Platform takes it off the
WhatsApp app on her phone: normal WhatsApp stops working there and she needs another line for her own chats.

Hard order:

1. she is told this in plain Arabic and says she is ready;
2. he backs up her normal WhatsApp chats;
3. only then is the number registered on the API.

Nothing touches that number before step 2 is confirmed: no registration, no test message, no template. Until
then the build and the dry run use Meta's test number and the test recipients.

## 10. How to verify the live worker

```bash
BASE=https://home-visit-bot.<account>.workers.dev

# no app secret configured yet: the webhook refuses everything
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/webhook -d '{}'          # 503
# once APP_SECRET is set: unsigned and wrongly signed payloads are refused
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/webhook \
  -H 'content-type: application/json' -d '{"entry":[]}'                         # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/webhook \
  -H 'x-hub-signature-256: sha256=deadbeef' -d '{"entry":[]}'                   # 401
# the GET handshake still answers the challenge for the right token
curl -s "$BASE/webhook?hub.mode=subscribe&hub.verify_token=$VERIFY_TOKEN&hub.challenge=42"   # 42
```

Then run the dry-run conversation (`docs/simulator.md`) and check that the first message carries the
privacy notice, that "امسح بياناتي" deletes and confirms, and that the provider's "امسح <number>" does the
same.

## Sign-off

Nothing on a real number until this is filled:

```
Pilot go-live sign-off
Client:            ______________________   Date: __________
Routing approved:  [ ]
Storage approved:  [ ]
Privacy wording:   [ ]
Emergency wording: [ ]
Trust page:        [ ]
Mute list:         [ ]
Her number: she was told she loses normal WhatsApp on it and needs another line. [ ]
Operator number: a second WhatsApp number for alerts and commands, given to us. [ ]
Her chats: backed up by him before registration. [ ]

Business verification: her own task, from her side (Meta Business Suite), her timeline.
Until she does it the account stays at the 250 unique-users limit. Acknowledged: [ ]
```
