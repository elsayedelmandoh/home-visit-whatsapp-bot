# Deployment

Everything here is on free plans and needs no card.

## 1. Cloudflare account

One account, free plan. Worker, D1 and the cron all live on it.

## 2. Database

```bash
npx wrangler login                       # or export CLOUDFLARE_API_TOKEN=...
npx wrangler d1 create home-visit-bot    # copy database_id into wrangler.toml
npx wrangler d1 execute home-visit-bot --remote --file=./migrations/0001_init.sql
```

## 3. Worker

```bash
npm install
npx wrangler deploy
```

The deploy prints the URL, `https://home-visit-bot.<account>.workers.dev`.
`GET /health` answers `{"ok":true}` when it is alive.

## 4. Meta app and WhatsApp

1. developers.facebook.com -> create a Business app -> add the WhatsApp product.
2. On API Setup note the test number, the temporary access token and the phone number id.
3. Add test recipients: Meta's free test number can only message up to five verified numbers, so the
   pilot starts with the provider's phone and one other.
4. Webhook URL `https://home-visit-bot.<account>.workers.dev/webhook`, verify token = `VERIFY_TOKEN`,
   subscribe to `messages`. For coexistence also subscribe to `smb_message_echoes`, `account_update`,
   `history` and `smb_app_state_sync`.
5. Set the secrets listed in configuration.md. Two of them matter before a real patient writes:
   - `APP_SECRET` (App settings -> Basic): without it the signature check is skipped and anyone who finds
     the webhook URL can inject messages. Set it before the number goes live.
   - `WHATSAPP_TOKEN`: the temporary token from API Setup expires in 24 hours. For a permanent one, create a
     system user in Business settings, give it the app's assets, and generate a token with
     `whatsapp_business_messaging` and `whatsapp_business_management`.

## 5. Going live on the provider's own number

A number registered for Cloud API cannot stay in the normal WhatsApp app. Coexistence keeps both: the
number stays on the WhatsApp Business app, which keeps working for one-to-one chats, while Cloud API sends
alongside it on the same number. Messages are mirrored between the two and up to six months of chat history
is synced.

What Meta's current doc says about it
([Onboard WhatsApp Business app users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)):

- the business's number must be on the WhatsApp Business app 2.24.17 or higher, not the normal WhatsApp app;
- the integrator must already be a **Solution Partner or Tech Provider** - coexistence runs through Embedded
  Signup with `featureType: whatsapp_business_app_onboarding`, so it is a partner feature, not a switch a
  business can flip in its own dashboard;
- throughput on a coexisting number is fixed at 20 messages per second;
- companion and linked devices are unlinked during onboarding and have to be re-linked;
- subscribe the webhook to `smb_message_echoes`, plus `account_update`, `history` and `smb_app_state_sync`;
- messages sent from the WhatsApp Business app stay free, Cloud API messages are billed, and the 24-hour
  customer service window applies only to Cloud API.

Two honest options:

- **Second number for the bot.** Free, simple, no risk to her current chats, works today on the self-serve
  Cloud API path.
- **Coexistence on her number.** One place for everything, but it needs a partner account, a move from
  WhatsApp to the WhatsApp Business app (take a chat backup first), and it unlinks her companion devices.

### The decision for this pilot: her own number

The bot runs on the client's own number. That has a consequence she has to hear before anything happens:
registering a number on the WhatsApp Business Platform takes it off the WhatsApp app on her phone, so normal
WhatsApp stops working on that number and she needs another line for her own chats. Coexistence would avoid
that, but it needs a partner account and her account is unverified, so it is out for the pilot.

Order of operations, and a hard rule:

1. she is told, in plain Arabic, that she loses normal WhatsApp on that number and needs another line;
2. the owner backs up her normal WhatsApp chats, on his side;
3. only then is the number registered on the API.

Until step 2 is confirmed, nothing touches that number: no registration, no test message, no template, no
webhook pointed at it. Meta's test number and the two test recipients are enough to finish the build and the
dry run.

### The operator channel needs its own number

Because the bot's number is her number, the alert and command channel cannot be that number: a number cannot
message itself, and no inbound message can arrive from the number the bot sends as. So the pilot needs a second
WhatsApp number for her - the line her personal WhatsApp moves to anyway - and that number goes into
`PROVIDER_WA_ID`. Until it exists, `PROVIDER_WA_ID` stays unset and `/health` reports
`alerts.provider_number: false`.

### Business verification

The client's WhatsApp account is not verified today, which settles the coexistence question for the pilot:
coexistence needs a partner account anyway, so the pilot runs on the self-serve path, on a dedicated number.

Verification is not a switch we can flip. It is done by the business itself, from Meta Business Suite /
Security Center, with its own documents, and it takes days. What it gates, per Meta's current
[messaging limits doc](https://developers.facebook.com/docs/whatsapp/messaging-limits):

- messaging limits are the number of unique users a business can reach in a rolling 24 hours *outside* the
  customer service window, set at the business portfolio level;
- a new portfolio starts at 250, and one of the paths to 2,000 is verifying the business (the others are a
  partner verifying it, or 2,000 delivered template messages with good quality); automatic scaling can go
  higher from there;
- messages a patient starts, and our free-form replies inside the 24-hour window, are not what the limit
  counts. The traffic that can hit it is an alert sent to the provider when her window is closed.

So for this pilot 250 is far above the volume, and going live does not depend on her verification. What
depends on it is headroom later, and any partner-only feature. Treat verification as her task, on her
timeline, and say so in the sign-off.

Development and testing happen on the test number, so this decision never blocks the build.

## 6. Smoke test

```bash
curl "https://home-visit-bot.<account>.workers.dev/webhook?hub.mode=subscribe&hub.verify_token=$VERIFY_TOKEN&hub.challenge=42"
# -> 42
```

Then from a verified recipient: "عايزة حقنة بكرة", answer the five questions, and check the provider alert.
Then "مش قادر يتنفس": expect the ambulance message, a provider alert, and no new request row.

### Dry run before the Meta app exists

`npx wrangler secret put SIM_KEY` turns on `POST /dev/simulate`, which runs the webhook handler and
returns the replies without sending them. It is how the flow is checked before a WhatsApp number is
available. Remove the secret (`npx wrangler secret delete SIM_KEY`) when the real number goes live.
Details: [simulator.md](simulator.md).

## 7. Rollback

`npx wrangler rollback` returns to the previous deployment. The schema is additive, so an older Worker
still runs against the current database.
