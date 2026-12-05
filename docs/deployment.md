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
