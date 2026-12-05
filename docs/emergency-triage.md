# Emergency triage

## Principle

A false alarm costs the provider one WhatsApp message. A missed emergency can cost a patient their life.
The bot errs towards alarm, and it never diagnoses, never books and never reassures.

## Two layers

1. **Keyword and pattern rules** (`src/triage.ts`). Always on, instant, no network. Arabic is normalised
   first: alef/ya/ta-marbuta unified, diacritics and tatweel removed, punctuation stripped.
2. **Optional LLM pass** (`src/llm.ts`, Groq free tier). Catches phrasing the rules miss. It can only add
   an emergency, never clear one the rules flagged. Four-second timeout, then the rules stand alone.

## What counts as an emergency

Breathing difficulty or stopping, chest pain, bleeding, fainting or loss of consciousness, seizure,
very high fever in an infant, choking, drowning, a serious fall, an overdose, poisoning or self-harm,
labour, stroke-like symptoms (numbness, a limb that will not move).

## Negation

"مفيش نزيف", "من غير تشنج", "لا يوجد" and similar within 18 characters before the word cancel the match.
A patient describing yesterday's scare should not raise an alarm; "مش قادر يتنفس" still does.

## What the patient gets

> الحالة دي محتاجة تدخل فوري.
> ببلغ مقدمة الخدمة حالاً، وهي هتتواصل معاك في أسرع وقت.
> ولو الحالة بتسوء، اتصل بالإسعاف على 123 فوراً ومتستناش.

## What the provider gets

A WhatsApp message (or Telegram when the 24-hour window is closed and no template is configured) with the
patient's number, the original text and the indicators that fired.

## The three-minute rule

Every emergency is written to `emergencies`. The cron sweep finds rows still unacknowledged after three
minutes, tells the patient again to call 123, and alerts the provider a second time. `escalated_at` stops
it looping. Acknowledging is done by the provider replying in the chat.

## Known limits

- Voice notes are not transcribed, so an emergency sent as audio is missed. The bot asks for text.
- A photo of a prescription is not read.
- Dialects outside Egypt may phrase things the patterns miss; the LLM layer is the mitigation, so turn it
  on for production.
