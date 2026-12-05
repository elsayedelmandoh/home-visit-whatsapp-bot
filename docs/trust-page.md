# Trust page

Patients ask a fair question before letting someone into their home: who is this? The spec's answer is a
single public page with the provider's photo, qualification, experience, services, areas and payment
methods. The bot links it in the confirmation message when `trustProfileUrl` is set.

## Why the template carries no real data

The repository is private, but a public page is public. The client's name, photo and phone number stay out
of the repository entirely: `site/index.html` holds `{{PLACEHOLDER}}` tokens only, and the filled page is
generated at deploy time into `site/out/`, which is gitignored.

## Fill it

```bash
cp provider.example.json provider.json   # then edit it
node site/fill.mjs provider.json
```

`provider.json` (also gitignored) needs:

```json
{
  "providerName": "…",
  "role": "ممرضة زيارات منزلية",
  "qualification": "…",
  "experienceYears": "… سنين",
  "photoUrl": "https://…/photo.jpg",
  "services": ["حقن", "غيار على جرح"],
  "areas": ["مدينة بيلا", "بيلا"],
  "paymentMethods": ["كاش", "إنستاباي"],
  "pricePolicy": "السعر بيتحدد لكل حالة، وهنبلغك قبل الزيارة.",
  "emergencyNumber": "123",
  "whatsappNumber": "201000000000"
}
```

The script refuses to run on a missing field, a number without a country code, or a template token it
could not fill. `whatsappNumber` is digits only and becomes the `wa.me` link.

## Publish it

Cloudflare Pages, free plan, no card, and it works with a private repository:

```bash
node site/fill.mjs provider.json
npx wrangler pages deploy site/out --project-name home-visit-trust
```

The first deploy prints the `*.pages.dev` address. The API token needs Cloudflare's Pages permission, and
creating the project the first time also asks for User > Memberships > Read; if the token does not carry
them, create the Pages project once in the Cloudflare dashboard and deploy into it afterwards. Point a custom domain at it later if the provider has
one. GitHub Pages is the other option, but it needs the repository to be public, which this one is not.

## Wire it to the bot

```bash
npx wrangler d1 execute home-visit-bot --remote --command \
  "UPDATE settings SET value = json_set(value, '$.trustProfileUrl', 'https://…') WHERE key = 'provider_config'"
```

An empty `trustProfileUrl` removes the link from the confirmation message, so the bot never sends patients
to a page that is not there.

## What the page must not claim

No invented reviews, no fake badges, no medical promises. If a section has nothing true to put in it
(ratings, for example), leave it out. The page is a trust signal, and a made-up one is worse than none.
