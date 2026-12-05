# Architecture

## Shape

```
Meta Cloud API
   |  POST /webhook  (signed with the app secret)
   v
Cloudflare Worker
   |  verify signature, answer 200 immediately
   |  ctx.waitUntil(...) does the real work
   v
handleWebhook
   |- field "messages"            -> handleInbound(patient)
   |- field "smb_message_echoes"  -> provider answered in her app (coexistence)
   |- provider command "رد <id>"  -> she answers through the bot (API number, no app)
                                     -> pause that contact for 24h

handleInbound
   1. mark read
   2. muted number?            -> stop
   3. provider's own number?   -> operator command
   4. keyword emergency?       -> alert + "call 123" (no booking)
   5. paused / switched off?   -> stop (emergencies already handled)
   6. optional LLM triage
   7. flow.step() -> replies, next state, request?
   8. send replies, save state, save request, alert provider

Cron (every 10 minutes)
   1. emergencies unacknowledged for 3+ minutes -> escalate
   2. confirmed visits due a reminder -> send (only when enabled)
```

## Why a Worker and not a workflow tool

The pilot has to run free and unattended. A Worker plus D1 is always on, costs nothing at this volume and
deploys in seconds. A sleeping free instance (Render, for example) misses webhooks and reminders, and a
missed reminder is exactly the failure a patient feels.

n8n stays a prototyping tool on a laptop. Nothing in production depends on it.

## State

One row per contact in `sessions`:

| column | meaning |
|---|---|
| `state` | idle, service, area, outside_confirm, address, phone, time |
| `data` | JSON of what has been collected |
| `paused_until` | epoch ms, set when the provider answers the patient herself |

A finished flow becomes a row in `requests`: new -> confirmed / cancelled -> done. The bot never writes
`confirmed`; only the provider's "تم <id>" does.

## Alert delivery

An alert has to reach the provider even when she has not written to the bot recently, because Cloud API only
allows free-form messages inside a 24-hour window she opens by messaging first. The chain is:

1. free-form WhatsApp, when her window is open (free);
2. an approved utility template, when one is configured (works any time, billed, counts against the
   messaging limit);
3. Telegram, when a bot token and her chat id are configured (free, no window, no limit).

`GET /health` reports which of these exist and whether at least one works without her window
(`alerts.independent_of_window`). That has to be `true` before go-live; see
`docs/production-checklist.md` gate 8b.

## Failure behaviour

- WhatsApp send fails: logged, turn ends, the patient's next message resumes from the stored state.
- LLM fails or takes over 4 seconds: the keyword rules answer alone.
- No alert channel works: the alert is logged and the emergency stays open in `emergencies`, so the next
  cron sweep retries.
- Cold start or redeploy: state lives in D1, so nothing is lost mid-conversation.
