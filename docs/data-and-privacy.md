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
| `message_log` | metadata only by default (`[text 42]`), not the patient's words; `LOG_BODIES=full` keeps the text | debugging |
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

Automatic, in the cron sweep (`purgeOldData`), every 10 minutes:

| table | default | change with |
|---|---|---|
| `message_log` | 30 days | `RETENTION_DAYS_LOG` |
| `emergencies` | 90 days | `RETENTION_DAYS_EMERGENCY` |
| `requests` (confirmed or cancelled) | 365 days | `RETENTION_DAYS_REQUEST` |

Sessions are removed when the flow finishes, when the patient asks, or by the provider's delete command.

## Deletion

- Patient: writes "امسح بياناتي" -> every row keyed on their number is deleted, and the bot confirms it.
- Provider: writes "امسح <number>" -> the same, from her side.
- Operator: `DELETE FROM ... WHERE wa_id = ?` per table, or `db.deleteNumber` in code.

Every table is keyed on `wa_id`, so one delete per table removes everything about a person.

## Rules the code enforces

- The webhook only accepts payloads signed with the app secret; with no secret configured it accepts
  nothing (see `docs/production-checklist.md`).
- No medical advice, no diagnosis, no claim that a case is safe, in any reply.
- No price and no confirmation invented by the bot.
- Muted numbers get no reply at all, not even a greeting.
- The provider's own number is treated as an operator, never as a patient.

## Before real patients use it

1. Tell the provider exactly what is stored and who can read it.
2. Decide the retention rule with her and write it down.
3. Turn on the LLM layer only if the data-processing terms of that provider are acceptable; the bot works
   without it.

`docs/production-checklist.md` is the gate: the bot stays on the test number with synthetic cases until
every line there is cleared and the client signs off.
