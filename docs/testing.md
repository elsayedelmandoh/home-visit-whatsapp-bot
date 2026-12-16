# Testing

## Unit tests

```bash
npm test
npm run typecheck
```

102 tests, no network, no WhatsApp, no database:

- `test/triage.test.ts` (20): Arabic normalisation, eight emergency phrasings, negations
  ("مفيش نزيف", "من غير تشنج"), ordinary booking words that must not alarm, price vs booking intent,
  area matching with spelling variants, phone matching across local and international forms.
- `test/flow.test.ts` (9): a full booking from first message to request, the price question never
  producing a number, out-of-area logging, cancelling mid-flow, an emergency interrupting a booking,
  a negated symptom continuing as a normal booking, name extraction from the address answer.
- `test/sim.test.ts` (7): the dry-run key guard and the reset deleting every table a run writes to.
- `test/whatsapp.test.ts` (5): the signature check.
- `test/stt.test.ts` (20): which transcriber is chosen, the bias prompt, transcript cleanup (stage
  directions, quotation marks, the lines Whisper invents on silence), the Groq request the Worker sends,
  a 429, an empty transcript, the Workers AI path and its decode error, and the two-hop media download
  with its size cap.
- `test/confirm.test.ts` (20): the `تم` command with and without a time, Arabic-Indic digits, the year
  rollover, Cairo time in July and December (both DST sides), and every calendar outcome: free slot,
  clash refused with nothing about the other booking in the reply, calendar unreadable, event creation
  refused, calendar off.
- `test/calendar.test.ts` (20): service-account parsing, the JWT claims and its RS256 signature (checked
  against the public key), reading her day, the event body, overlap edges, the Google client over a fake
  `fetch`, that `fetch` is called without a receiver (workerd rejects a method call with "Illegal
  invocation"), the local visit table and the mode selection.

The flow is pure, which is why the whole dialogue is testable in milliseconds.

## Webhook signature

`test/whatsapp.test.ts` signs a payload the way Meta does and asserts that the correct signature passes
while a tampered body, another secret's signature, a missing header and a missing app secret are all
rejected. The deployed worker is checked separately: an unsigned POST answers `401` once `APP_SECRET` is
set, and `503` before that.

## Dry run against the deployed worker

Before the Meta app exists, the deployed handler can be driven with `POST /dev/simulate` (see
[simulator.md](simulator.md)). It returns the replies, the new state and the provider alerts, and it
writes the real rows, so it checks the handler, the SQL and the copy together.

## Manual smoke test on the Meta test number

1. "عايزة حقنة بكرة", answer the five questions: confirmation line plus a structured alert on the
   provider's phone with an id.
2. "بكام الحقنة؟": price policy sentence, no number.
3. "الحقوني مش قادر يتنفس": ambulance message, provider alert, no new request.
4. "مفيش نزيف، عايزة حقنة بكرة": a normal booking, not an alarm.
5. "القاهرة" as the area: out-of-area message with the "سجّل" option.
6. Provider replies to a patient in her app: the bot goes quiet on that contact.
7. Provider sends "تم 1": confirmation reply, row status changes.
8. An emergency left unacknowledged for three minutes: escalation to the patient and a second alert.

## Not covered yet

- No integration test against a fake Cloud API; the client is thin and the logic is unit-tested.
- No test calls the real Groq or Google endpoints: the shapes are asserted against fakes, and a
  provider's own error is surfaced rather than swallowed, so a wrong shape shows up as the "write it
  please" reply and a line in the log.
- No tests for the D1 queries (plain SQL, reviewed by hand).
- No load test; pilot volume is a handful of messages a day.
