# Data and privacy

The bot handles health-adjacent conversations for real people. This is what is stored, where, and for
how long.

## What is stored

| table | content | why |
|---|---|---|
| `sessions` | WhatsApp number, current question, answers so far | so a restart never loses a half-finished request |
| `requests` | service, area, address, phone, wanted time, status | the visit request itself |
| `muted_numbers` | numbers the bot must ignore | family and friends stay unanswered |
| `settings` | provider config, the pause switch, last provider message time | configuration, not patient data |
| `message_log` | text of messages, both directions, capped at 1000 chars | debugging and disputes |
| `emergencies` | number, text, timestamps | the 3-minute escalation |

Not stored: photos, documents, voice notes, location pins. A photo is acknowledged in the conversation
and then dropped; only the text of the message is kept.

## Where

Cloudflare D1, in the account's region, encrypted at rest by Cloudflare. The Worker has no other
persistence: no logs shipped anywhere else, no analytics, no third-party database.

## Who can see it

Whoever holds the Cloudflare account and the D1 console. For the pilot that is the provider's own account
holder. The Meta side sees the messages as any business number does.

## Retention

There is no automatic deletion yet. For the pilot, the rule is: clear `message_log` monthly, keep
`requests` while they are useful for the provider's records, and delete a patient's rows on request.
A `DELETE` by number is enough because every table is keyed on `wa_id`:

```sql
DELETE FROM sessions WHERE wa_id = ?;
DELETE FROM requests WHERE wa_id = ?;
DELETE FROM message_log WHERE wa_id = ?;
```

## Rules the code enforces

- No medical advice and no diagnosis in any reply.
- No price and no confirmation invented by the bot.
- Muted numbers get no reply at all, not even a greeting.
- The provider's own number is treated as an operator, never as a patient.

## Before real patients use it

1. Tell the provider exactly what is stored and who can read it.
2. Decide the retention rule with her and write it down.
3. Turn on the LLM layer only if the data-processing terms of that provider are acceptable; the bot works
   without it.
