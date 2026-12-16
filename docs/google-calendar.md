# Google Calendar

A confirmed visit becomes an event on the provider's calendar, and a slot that already has something in
it is refused instead of booked twice.

![A confirmed visit in the calendar, and a second visit refused for the same slot](images/demo-calendar.png)

## The confirm command changed

The bot has never confirmed a time by itself - she does. That command now takes the time:

| she writes | what happens |
|---|---|
| `تم 12 150 17/12 16:00` | request 12 confirmed, visit written to the calendar |
| `تم 12 150 2026-12-17 16:00` | the same, with a full date |
| `تم 12 150` | confirmed exactly as before, no event |

`dd/mm` without a year means this year, or next year when the day has already gone by. Arabic-Indic
digits work: `تم ١٢ ١٥٠ ١٧/١٢ ١٦:٠٠`.

Everything before the date is the note: the price she quoted, anything she wants on the request. It
travels into the event description.

The time is read as the provider's own timezone (`provider_config.timezone`, default `Africa/Cairo`),
including both DST switches, and the reply reads back the way she thinks about it:
`الزيارة اتسجلت في الكالندر: الخميس، ١٧ ديسمبر في ٤:٠٠ م`.

## What it refuses, and why

Before anything is written, the bot asks that one calendar whether the window is already busy, with
`freeBusy`:

- **A clash** - the slot is refused, she is asked for another time, and the refusal says nothing about
  the booking that is already there: not its title, not its time, not the patient.
  `الميعاد الخميس، ١٧ ديسمبر في ٤:٣٠ م مشغول.` The calendar holds other people's visits and this reply
  leaves the Worker, so `freeBusy` is used on purpose: it returns intervals, never titles.
- **A calendar that cannot be read or written** - nothing is confirmed, because a booking that half
  happened is worse than a retry. The reply offers the escape hatch: `تم 12 150` with no time, which
  confirms the request without an event.

`freeBusy` already ignores cancelled events and events marked "free". An all-day entry on this calendar
does block that whole day, which is the honest answer for a calendar only the bot writes to.

The visit length is `VISIT_MINUTES`, default 60, clamped to 15-240.

## Setting it up

Free, no card, no paid tier. The credential is a **service account**: a robot Google account that can
only see the one calendar she shares with it.

1. **A Google Cloud project.** <https://console.cloud.google.com/projectcreate>, any name. A project
   needs no billing account for this.
2. **Enable the API.** APIs & Services -> Library -> "Google Calendar API" -> Enable.
3. **Create the service account.** APIs & Services -> Credentials -> Create credentials -> Service
   account. No roles needed; skip the optional steps.
4. **Make a key.** Open the service account -> Keys -> Add key -> Create new key -> JSON. The file
   downloads once.
5. **Share her calendar with it.** In Google Calendar, on the calendar she wants visits in: Settings and
   sharing -> Share with specific people -> add the service account's address
   (`something@project.iam.gserviceaccount.com`) with **Make changes to events**.
6. **Give the Worker the two values.** The key JSON goes in as a secret, from her own machine:
   ```bash
   npx wrangler secret put GOOGLE_SA_JSON      # paste the whole JSON file
   npx wrangler secret put GOOGLE_CALENDAR_ID  # her calendar id, usually her gmail address
   ```
   Neither value is ever written to a file in the repository, and the key file she downloaded should be
   deleted after this step.

`GOOGLE_CALENDAR_ID` is the address in that calendar's settings, the same one she shared with the
service account. For a secondary calendar it looks like
`abc123@group.calendar.google.com`.

## Configuration

| name | where | meaning |
|---|---|---|
| `GOOGLE_SA_JSON` | secret | the service account key, as JSON |
| `GOOGLE_CALENDAR_ID` | secret | the calendar she shared with that service account |
| `CALENDAR_MODE` | var | `auto` (default), `google`, `local`, `off` |
| `VISIT_MINUTES` | var | how long a visit blocks the calendar, default 60 |

`CALENDAR_MODE=auto` means: Google when both values are set, otherwise the bot's own visit table,
otherwise off. `local` is what the demo runs on - it only knows visits the bot booked itself, which still
stops the bot booking the same slot twice, but it cannot see what she added by hand.

`/health` reports which one is live:

```json
"calendar": { "mode": "google", "google_configured": true }
```

## What it reads and writes

- **Reads** the events in that one calendar inside the window it is about to book, to see what is there.
  It reads their titles so a refusal can name the visit.
- **Writes** one event per confirmed visit: the service as the title, the address as the location, and
  the request id, price and phone number in the description.
- **Never** edits or deletes an existing event, never touches another calendar, and never sends anything
  to the patient from the calendar side.

## Free tier, and the date it changes

The Calendar API's default **Standard Tier** is enabled by default at no cost with a limit of 5,000
requests a day per project. A confirmation costs two requests (one read, one write), so a busy pilot uses
a few dozen a day. Standard Tier usage "never produces charges on a Google Cloud bill"
([quotas](https://developers.google.com/workspace/calendar/api/guides/quota)).

Two things to re-check before a paid launch, both from that same page:

- **April 1, 2027:** projects that are not enrolled in the paid Scaled Tier revert to the Standard Tier
  limits, and Scaled Tier Calendar API charges begin after a daily no-charge allowance of 1,000,000
  requests. At this volume that allowance is not a constraint, but the policy is Google's to change.
- **February 1, 2027:** Google says external AI agents or similar access tools calling Workspace data
  must use Workspace MCP servers or `gwscli`. A bot writing one appointment into the calendar its owner
  shared with it is an application, not a personal agent, but if that reading is ever challenged the
  change is to route the calendar calls through the Calendar MCP server rather than the REST API.

Nothing in the code assumes either date: the calendar sits behind `CalendarClient` in `src/calendar.ts`,
so the transport can change without touching the flow.

## Failure behaviour

| what fails | what happens |
|---|---|
| no credentials | `auto` falls back to the bot's own visit table; `google` mode behaves as `off` |
| token request refused | nothing confirmed, `calendarFailed` reply, she can retry or confirm without a time |
| reading the day fails | same: nothing confirmed |
| creating the event fails | same: nothing confirmed, and the request stays `new` |
| a second confirm for the same slot | refused, naming the visit already there |

The request row keeps `visit_at`, `event_id` and `event_link`, so the bot knows the visit time without
asking Google again. Reminders use `visit_at` when it is set and fall back to the confirmation time when
it is not - that is what makes a 24-hour reminder mean 24 hours before the visit.
