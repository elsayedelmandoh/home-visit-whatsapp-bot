# Creating the Meta app (the owner's five minutes)

Everything below is done by the account owner in the browser, signed in as himself. It is written as a
click-path so it takes minutes, and it stops before anything touches the client's number.

The one thing this unlocks: a WhatsApp test number, a permanent token and the app secret, which is what the
worker needs before any real message can arrive.

## 1. Create the app

1. <https://developers.facebook.com/apps> -> **Create app**.
2. Use case: **Other** -> type: **Business**.
3. App name: anything recognisable, for example `Home Visit Bot`. Contact email: his own.
4. Business portfolio: pick his (create one if it asks; it is free).

## 2. Add WhatsApp

1. In the app dashboard, **Add product** -> **WhatsApp** -> **Set up**.
2. **API Setup** shows the free test number Meta gives every app. Note:
   - the **Phone number ID** (a long number, not the phone number itself);
   - the **WhatsApp Business Account ID**;
   - the test number itself, which is what test recipients see.
3. Under **To**, add the test recipients (up to five verified numbers). For this pilot: the two test numbers
   the owner gave.

Do not add the client's number here. It stays untouched until her chats are backed up.

## 3. A permanent token

The token shown on API Setup expires in 24 hours. The permanent one comes from a system user:

1. <https://business.facebook.com/settings> -> **Users** -> **System users** -> **Add**.
2. Name: `home-visit-bot`, role: **Admin** (Employee is enough if assets are assigned explicitly).
3. **Add assets** -> **Apps** -> the app above -> full control.
4. **Generate new token** -> pick the app -> permissions:
   `whatsapp_business_messaging`, `whatsapp_business_management`.
5. Copy the token. It is shown once.

## 4. The app secret

App dashboard -> **App settings** -> **Basic** -> **App secret** -> **Show**. Copy it.

## 5. Webhook

App dashboard -> **WhatsApp** -> **Configuration**:

- Callback URL: `https://home-visit-bot.<account>.workers.dev/webhook`
- Verify token: the same string as the worker's `VERIFY_TOKEN` secret.
- **Verify and save**, then subscribe to the **messages** field.

If the verification fails, the worker's `VERIFY_TOKEN` and the string typed here differ, or the worker is not
answering `GET /webhook`.

## 6. Getting the two secrets to the worker

Neither goes into a chat message. Two routes:

- **Owner does the app himself**: he saves each one into the vault through a link the agent sends, and the agent
  writes it from there into the worker as a Cloudflare secret.
- **Agent creates the app** (only if the owner accepts the risk of an automated Facebook session): the values go
  straight from the Meta page into `wrangler secret put`, and never appear anywhere else.

Either way, after they are set:

```bash
curl -s https://home-visit-bot.<account>.workers.dev/health
# {"ok":true,"db":true,...,"alerts":{...}}
```

and an unsigned `POST /webhook` should answer `401` instead of `503` - that is the proof the app secret landed.

## What is still blocked after this

- Her number: registration waits for her chat backup (see `docs/deployment.md`).
- Alerts outside her 24-hour window: an approved utility template, or Telegram (gate 8b).
