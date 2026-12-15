# Dry run without WhatsApp

The bot needs a Meta app, a WhatsApp number and a token before a real patient can write to it.
That is the slowest part of the setup, and nothing else has to wait for it.

The worker exposes a small dry-run endpoint that runs **the same handler the webhook runs** and returns
what the bot would have said, without sending anything to WhatsApp or Telegram. It writes to the real
database, so the conversation state, the saved request, the emergency row and the provider alert are
all exercised for real.

## Turn it on

```bash
# a long random value, kept as a worker secret
npx wrangler secret put SIM_KEY
```

With no `SIM_KEY` set, both routes answer `404` and the feature does not exist.

## Send a message

```bash
curl -s https://home-visit-bot.<your-subdomain>.workers.dev/dev/simulate \
  -H "x-sim-key: $SIM_KEY" \
  -H 'content-type: application/json' \
  -d '{"from":"+201000000001","text":"مساء الخير عايزة حقنة لبابا بكرة"}'
```

The answer carries the reply text, the new state, the collected request data and any provider alert:

```json
{
  "from": "+201000000001",
  "state": "service",
  "data": {},
  "replies": ["أهلاً بيك 🌿 ...", "الخدمة إيه؟ ..."],
  "alerts": [],
  "outbox": [{ "to": "+201000000001", "text": "أهلاً بيك 🌿 ..." }]
}
```

`outbox` is the same replies with the number each one was addressed to. It matters once the provider
is the one writing: `رد 12 السعر 150` produces two messages, one to the patient and one back to her,
and `replies` alone cannot tell them apart.

Send the next message from the same `from` number to continue the same conversation. `state` tells you
where the flow is (`idle`, `service`, `area`, `outside_confirm`, `address`, `phone`, `time`).

An emergency ends up in `alerts`:

```bash
curl -s .../dev/simulate -H "x-sim-key: $SIM_KEY" -H 'content-type: application/json' \
  -d '{"from":"+201000000001","text":"الحقوني مش قادر يتنفس"}'
```

A voice note is simulated with a `voice` field carrying the transcript the audio would have produced. The
download and the speech model are the only parts skipped; the emergency check, the "فهمت: ..." reply and
the flow are the real handler:

```bash
curl -s .../dev/simulate -H "x-sim-key: $SIM_KEY" -H 'content-type: application/json' \
  -d '{"from":"+201000000001","voice":"عايزة غيار على جرح لبنتي في المعادي بكرة الصبح"}'
```

## Clean up

```bash
curl -s .../dev/reset -H "x-sim-key: $SIM_KEY" -H 'content-type: application/json' \
  -d '{"from":"+201000000001"}'
```

That deletes the sessions, requests, log rows, emergencies and calendar visit rows for that number, so the
test number can be reused and the pilot database stays clean.

## The local demo runs on this route

`npm run demo` starts a server that loads the Worker's entry point and calls it with
`/dev/simulate`, so the demo page shows the same output this `curl` does - with no Worker deployed
and no account. See the "Demo mode" section of the [README](../README.md#demo-mode-the-bot-without-whatsapp).

## What it cannot do

- It never sends a real WhatsApp message, so it does not test the Cloud API token, the template or the
  24-hour window. Those need the Meta app.
- It bypasses the webhook signature check, which is why it needs its own key.
- It does not touch a muted number's behaviour from the provider side; use the provider number as `from`
  to exercise the `تم <id>`, `ايقاف` and `تشغيل` commands.

## Turn it off

```bash
npx wrangler secret delete SIM_KEY
```

Both routes go back to `404`. Do this once the real number is live and the pilot starts.
