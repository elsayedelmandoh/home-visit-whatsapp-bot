# Voice notes

A patient can send a WhatsApp voice note instead of typing. WhatsApp delivers it as `ogg/opus` audio,
the bot transcribes it in Egyptian Arabic, and the conversation continues exactly as if the patient had
written the words.

![A voice note, and the bot repeating what it heard](images/demo-voice.png)

## What the patient sees

1. She sends the voice note.
2. The bot replies with what it understood: `فهمت: «عايزة غيار على جرح لبنتي في المعادي بكرة الصبح»`
   plus `لو مش كده، اكتبهالي كتابة وأنا أعدلها.`
3. The same question it would have asked a typing patient comes next.

Repeating the transcript is the point. Speech recognition mishears dialect words and place names, and a
patient who can see what the bot heard can correct it in one line instead of discovering the mistake
when the provider calls.

## How it works

```
webhook (message.type = "audio")
  -> GET graph.facebook.com/<media-id>        the id resolves to a short-lived url
  -> GET <url>                                the bytes, capped at 8 MB
  -> transcribe()                             Groq or Workers AI, language "ar"
  -> emergency keywords on the transcript     ambulance reply first, no echo
  -> reply "فهمت: ..."                         only then the flow acts on it
  -> flow.step(transcript)                    the normal five questions
```

Three rules the code holds to:

- **The emergency check runs on the transcript before anything else.** A voice note saying `نزيف` gets
  the same ambulance reply as the typed word, and the provider's alert carries the transcript plus
  `(رسالة صوتية)` so she knows it was spoken.
- **Nothing is stored.** The audio bytes are used once and dropped: no bucket, no attachment, no media
  table. The transcript is logged like any other inbound message (metadata only unless `LOG_BODIES=full`),
  and it is what lands in a request or an emergency row if the flow gets that far.
- **A failure asks for text.** If no transcriber is configured, the download fails, the model returns
  nothing usable, or the API rate-limits, the patient gets the message the bot has always sent:
  `معلش مش سمعت الرسالة الصوتية كويس. اكتبلي طلبك كتابة...`. The feature can be missing; it can never
  half-work.

## Which transcriber

`STT_PROVIDER` picks one:

| value | what it does |
|---|---|
| `auto` (default) | Groq when `GROQ_API_KEY` is set, otherwise Workers AI when the `AI` binding exists, otherwise off |
| `groq` | Groq `whisper-large-v3`; needs `GROQ_API_KEY` |
| `workers-ai` | Cloudflare `@cf/openai/whisper-large-v3-turbo`; needs the `AI` binding |
| `off` | no transcription: voice notes get the "write it please" reply |

`STT_MODEL` overrides the model id for whichever provider is chosen.

### Groq (recommended when the key exists)

Free plan, no card, and it takes WhatsApp's `ogg` as it arrives:

- 20 requests a minute, 2,000 requests a day;
- 7,200 seconds of audio an hour and 28,800 a day (2 h/h, 8 h/day);
- 25 MB a file, 10 seconds minimum billed;
- limits are per model and per organisation, so a second key does not add quota.

Source: [Groq rate limits](https://console.groq.com/docs/rate-limits) and
[speech to text](https://console.groq.com/docs/speech-to-text). A home-visit provider sends a handful of
voice notes a day; the daily cap is three orders of magnitude above that.

The same key already turns on the optional LLM triage pass, so one secret covers both.

### Cloudflare Workers AI (no key at all)

Free with the Worker's own account: 10,000 Neurons a day, and `whisper-large-v3-turbo` is priced at
$0.000513 an audio minute, which is roughly 3.5 hours of audio a day
([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). It needs an `AI` binding:

```toml
[ai]
binding = "AI"
```

**Its container support is the open question.** Cloudflare documents the input as base64 audio but does
not list the accepted containers, and a production write-up of this exact pipeline reports error `3030`
("failed to decode audio") on opus containers. If a voice note fails that way, the patient gets the
"write it please" reply and `/health` still reports the provider as configured, so the fix is a Groq key,
not a bug hunt. The code reports the provider's own error string in the log for exactly this reason.

### Why not something else

- ElevenLabs has a free plan (10k credits a month) but publishes no credits-per-audio-minute figure, so
  it is not a base to build a daily-use bot on.
- Google Speech-to-Text needs a billing account for its free monthly minutes.
- Local Whisper does not run in a Worker.

## Configuration

```bash
npx wrangler secret put GROQ_API_KEY     # only if you want Groq
```

`/health` answers with what is actually wired:

```json
"stt": { "provider": "groq" }
```

`provider` is `none` when nothing is configured, which is the same behaviour the bot had before voice
notes existed.

## Trying it without audio

The dry-run route accepts a `voice` field: the transcript the audio would have produced. Everything
after the transcription - the emergency check, the echo, the flow - is the real handler.

```bash
curl -s .../dev/simulate -H "x-sim-key: $SIM_KEY" -H 'content-type: application/json' \
  -d '{"from":"+201000000001","voice":"عايزة غيار على جرح لبنتي في المعادي بكرة الصبح"}'
```

The demo page has a voice button for the same thing, and `docs/images/demo-voice.png` is a still of it.

## Limits worth knowing

- An 8 MB cap in `downloadMedia`, well under WhatsApp's 16 MB, so one absurd recording cannot burn a
  Worker's memory or a free tier's quota.
- One transcription per message, no retries: a retry inside a webhook risks a duplicate reply, and the
  patient is already being asked to write instead.
- Egyptian dialect is the hard case for every Whisper model: they are trained mostly on MSA. The
  `prompt` (Groq) or `initial_prompt` (Workers AI) carries the provider's services and areas, which
  helps with the words that matter most - the service and the neighbourhood - and the echo covers the
  rest.
- A voice note arriving while the bot is paused is still transcribed, so an emergency in it is still
  caught. The bot then stays quiet, because a pause means a human is there.
