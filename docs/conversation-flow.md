# Conversation flow

The flow is a home-visit intake: service, area, address, phone, preferred time. It is not a clinic
reception flow - no appointment desk, no queue, no rooms. The clinic case is a different repo,
[small-business-whatsapp-bot](https://github.com/elsayedelmandoh/small-business-whatsapp-bot).

## States

| state | what the bot asks | what it stores |
|---|---|---|
| `idle` | greeting, or the first question | resets `data`, moves to `service` |
| `service` | "الخدمة إيه؟" | `service` |
| `area` | "المنطقة إيه؟" | `area`, matched to the covered list |
| `outside_confirm` | offers to log the request anyway | `notes` when the patient says "سجّل" |
| `address` | building, floor, flat, patient name | `address` |
| `phone` | contact number, or "نفس الرقم" | `phone` |
| `time` | preferred time | `wantedTime`, then the request is sent |

Five questions, short, one at a time. Any of them can be interrupted by an emergency.

## Branches out of idle

| patient wrote | what happens |
|---|---|
| something that reads like an emergency | emergency reply, provider alert, no booking |
| a price question ("بكام؟") | the price policy sentence plus an invitation to send details |
| a booking hint ("عايزة حقنة بكرة") | flow starts at `service` |
| "إلغاء" | acknowledged, draft dropped |
| "شكراً" | short thanks |
| a voice note | asks for text, because audio is not transcribed |
| anything else | fallback explaining what to write |

## Human takeover

When the provider replies to a patient from her own WhatsApp (coexistence echoes, field
`smb_message_echoes`), the bot pauses that contact for 24 hours: no replies, no questions, no nudging.

When the number is registered for the API without coexistence, she has no WhatsApp app on it, so the same
pause is triggered by her own command: `رد <id> <text>` sends her words to that patient and pauses the bot on
that contact for 24 hours.
Emergencies still alert her and still tell the patient to call 123.

Global switch: "إيقاف" pauses every contact, "تشغيل" resumes. Operator commands:

| command | effect |
|---|---|
| `تم <id>` | marks the request confirmed, the only way it becomes confirmed |
| `الغاء <id>` | marks it cancelled |
| `حظر <number>` | adds the number to the mute list |
| anything else | replies with the command list |

## The last message

It confirms receipt, says the provider will send the price and the time on this same chat, and links the
trust page when one is configured. It never says the appointment is booked, because it is not.

## Editing the wording

Every string is in `src/messages.ts`; changing them never touches the flow. Tests assert behaviour
(state transitions, no prices), not exact sentences, except two anchors: the confirmation line and the
ambulance number.
