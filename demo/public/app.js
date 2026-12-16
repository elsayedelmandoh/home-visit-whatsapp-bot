/**
 * Demo driver.
 *
 * Every reply on screen comes from POST /api/send, which runs the real Worker
 * handler. Nothing here decides what the bot says: this file only types,
 * waits, and renders whatever came back.
 */

const PATIENT_FROM = '+201000000001';
const PROVIDER_FROM = '+201000000002';

const params = new URLSearchParams(location.search);
const SCENE = params.get('scene');
const PLAY = params.get('play') === '1';
const SPEED = Math.max(0.2, Number(params.get('speed') ?? 1));
const INSTANT = SPEED > 50;

const patientChat = document.getElementById('patient-chat');
const providerChat = document.getElementById('provider-chat');
const patientComposer = document.getElementById('patient-composer');
const providerComposer = document.getElementById('provider-composer');
const badge = document.getElementById('provider-badge');

let alertCount = 0;

/* ---------- timing ---------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, INSTANT ? 0 : ms / SPEED));

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const typingMs = (text) => clamp(250 + text.length * 2.5, 350, 950);
const holdMs = (text) => clamp(800 + text.length * 9, 900, 3400);
const patientTypingMs = (text) => clamp(text.length * 14, 260, 450);

/* ---------- rendering ---------- */

function clock() {
  return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function scrollDown(chat) {
  chat.scrollTop = chat.scrollHeight;
}

function addBubble(chat, side, text, kind = '') {
  const row = document.createElement('div');
  row.className = `row ${side}`;

  const bubble = document.createElement('div');
  bubble.className = `bubble ${kind}`.trim();

  const body = document.createElement('div');
  body.textContent = text;
  bubble.appendChild(body);

  const time = document.createElement('div');
  time.className = 'time';
  time.textContent = clock();
  bubble.appendChild(time);

  row.appendChild(bubble);
  chat.appendChild(row);
  scrollDown(chat);
  return bubble;
}

function addTyping(chat) {
  const row = document.createElement('div');
  row.className = 'row in';
  const bubble = document.createElement('div');
  bubble.className = 'bubble typing';
  bubble.innerHTML = '<i></i><i></i><i></i>';
  row.appendChild(bubble);
  chat.appendChild(row);
  scrollDown(chat);
  return row;
}

async function showTyping(chat, text) {
  const row = addTyping(chat);
  await sleep(typingMs(text));
  row.remove();
}

function pingProvider(danger) {
  const phone = document.getElementById('phone-provider');
  const cls = danger ? 'ping-danger' : 'ping';
  phone.classList.add(cls);
  setTimeout(() => phone.classList.remove(cls), 900);
}

function bumpBadge(danger) {
  alertCount += 1;
  badge.textContent = String(alertCount);
  badge.classList.add('show');
  pingProvider(danger);
}

/* ---------- API ---------- */

async function api(path, body) {
  // The static build (demo/browser) answers these in the page, with no server.
  if (window.__demoBridge) return window.__demoBridge.handle(path, body);

  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!response.ok) throw new Error(`${path} failed: ${await response.text()}`);
  return response.json();
}

/* ---------- one exchange ---------- */

/** Render every reply the handler produced, addressed to the right phone. */
async function renderReplies(data, from) {
  const outbox =
    data.outbox && data.outbox.length ? data.outbox : (data.replies ?? []).map((text) => ({ to: from, text }));

  for (const message of outbox) {
    const toProvider = message.to === PROVIDER_FROM;
    const chat = toProvider ? providerChat : patientChat;
    await showTyping(chat, message.text);
    addBubble(chat, 'in', message.text);
    await sleep(holdMs(message.text));
  }

  for (const alert of data.alerts ?? []) {
    const emergency = alert.includes('طارئة');
    const bubble = addBubble(providerChat, 'in', alert, emergency ? 'emergency' : 'request');
    bubble.dataset.kind = emergency ? 'emergency' : 'request';
    bumpBadge(emergency);
    await sleep(emergency ? 1500 : 1400);
  }
}

async function sendFrom(from, text, voice = '') {
  const data = await api('/api/send', { from, text, voice });
  await renderReplies(data, from);
  return data;
}

async function typeInto(composer, text, totalMs) {
  composer.textContent = '';
  composer.classList.add('active');
  const perChar = Math.max(6, totalMs / Math.max(text.length, 1));
  for (const char of text) {
    composer.textContent += char;
    await sleep(perChar);
  }
  await sleep(180);
  composer.textContent = '';
  composer.classList.remove('active');
}

/** A person on one of the two phones writes a message. */
async function say(phone, text) {
  const isProvider = phone === 'provider';
  const chat = isProvider ? providerChat : patientChat;
  const composer = isProvider ? providerComposer : patientComposer;
  const from = isProvider ? PROVIDER_FROM : PATIENT_FROM;

  await typeInto(composer, text, isProvider ? text.length * 14 : patientTypingMs(text));
  addBubble(chat, 'out', text);
  await sleep(200);
  return sendFrom(from, text);
}

/**
 * A voice note. The bubble shows audio, not words: the only place the transcript
 * appears is the bot repeating what it heard, which is the point of the feature.
 */
async function sayVoice(text) {
  const row = document.createElement('div');
  row.className = 'row out';
  const bubble = document.createElement('div');
  bubble.className = 'bubble voice';
  bubble.textContent = '▶ رسالة صوتية';
  row.appendChild(bubble);
  patientChat.appendChild(row);
  scrollDown(patientChat);
  await sleep(320);
  return sendFrom(PATIENT_FROM, '', text);
}

/* ---------- caption ---------- */

async function caption(number, text) {
  const bar = document.getElementById('caption');
  bar.classList.add('swapping');
  await sleep(160);
  document.getElementById('caption-num').textContent = number;
  document.getElementById('caption-text').textContent = text;
  bar.classList.remove('swapping');
  await sleep(220);
}

/* ---------- the script ---------- */

const BOOKING = [
  'مساء الخير، عايزة حقنة لبابا بكرة بعد العصر',
  'حقنة عضل',
  'نصر',
  'شارع النيل، عمارة ١٢، الدور التالت، شقة ٥، الاسم تجريبي',
  'نفس الرقم',
  'بكرة بعد العصر حوالي ٤',
];

async function runBooking() {
  for (const text of BOOKING) await say('patient', text);
}

async function runPrice() {
  await say('patient', 'طيب الحقنة بكام؟');
}

async function runOutside() {
  await say('patient', 'عايزة زيارة لبنتي في الإسكندرية');
  await say('patient', 'حقنة');
  await say('patient', 'الإسكندرية');
  // The bot offers to register the out-of-area request anyway. She says yes and
  // finishes it, which is what the caption promises ("ويسجله لو حب") and what
  // lets the conversation end clean instead of the next scene talking into a
  // half-finished request.
  await say('patient', 'سجّل');
  await say('patient', 'شارع ٢٧، عمارة ٤، الدور الأول، الاسم تجريبي');
  await say('patient', 'نفس الرقم');
  await say('patient', 'بكرة الضهر');
}

async function runEmergency() {
  await say('patient', 'بابا مش قادر يتنفس وعنده ألم في الصدر');
}

function focusRequest() {
  const target = [...providerChat.querySelectorAll('.bubble')].reverse().find((b) => b.dataset.kind === 'request');
  if (!target) return;
  target.classList.add('focus');
  target.scrollIntoView({ block: 'center' });
  document.getElementById('phone-patient').style.opacity = '0.55';
  document.getElementById('phone-patient').style.transition = 'opacity .6s';
}

async function play() {
  await sleep(500);

  await caption('١', 'البوت بيجمع الطلب سؤال ورا سؤال: خدمة، منطقة، عنوان، رقم، ميعاد');
  await runBooking();

  await caption('٢', 'سؤال عن السعر: بيرد بقاعدة السعر، ومش بيخترع رقم');
  await runPrice();

  await caption('٣', 'طلب بره المنطقة: بيقولها بوضوح، ويسجله لو حب');
  await runOutside();

  await caption('٤', 'حالة طارئة: تعليمات الإسعاف فوراً وتنبيه ليها، ومفيش حجز');
  await runEmergency();

  await caption('٥', 'رسالة صوتية: البوت يسمعها، يقول فهم إيه، ويكمل بنفس الأسئلة');
  await runVoiceBooking();

  await caption('٦', 'التأكيد بميعاد: الزيارة تتسجل في الكالندر، ونفس الميعاد ميتحجزش مرتين');
  await runCalendar();

  await caption('٧', 'الطلب المنظم اللي بيوصلها على واتساب');
  await sleep(300);
  focusRequest();
  await sleep(2200);
  // End on the refusal itself: the request panel is what she sees, and the last
  // thing the bot said is that the second time is taken.
  scrollDown(providerChat);
  await sleep(2600);

  window.__demoDone = true;
}

/** A second patient books the same evening, starting with a voice note. */
const VOICE_BOOKING = [
  null,
  'غيار على جرح',
  'المعادي',
  'شارع ٩، عمارة ٣، الدور الأول، الاسم تجريبي',
  'نفس الرقم',
  'بكرة الصبح',
];

async function runVoiceBooking() {
  for (const text of VOICE_BOOKING) {
    if (text === null) await sayVoice('عايزة غيار على جرح لبنتي في المعادي بكرة الصبح');
    else await say('patient', text);
  }
}

async function runCalendar() {
  // The request numbers come from the bubbles the bot actually sent, so the
  // script cannot drift out of step with the conversation.
  const ids = [...providerChat.querySelectorAll('.bubble[data-kind="request"]')]
    .map((bubble) => /#(\d+)/.exec(bubble.textContent ?? '')?.[1])
    .filter(Boolean);
  const first = ids[0];
  const last = ids[ids.length - 1];
  await say('provider', `تم ${first} 150 17/12 16:00`);
  await sleep(400);
  // The same hour again: the bot refuses it and says only that the slot is
  // taken. Nothing about the visit already there reaches this chat.
  await say('provider', `تم ${last} 150 17/12 16:30`);
}

/* ---------- scenes for stills ---------- */

const scenes = {
  async booking() {
    await caption('١', 'البوت بيجمع الطلب سؤال ورا سؤال: خدمة، منطقة، عنوان، رقم، ميعاد');
    await runBooking();
  },
  async price() {
    await caption('٢', 'سؤال عن السعر: بيرد بقاعدة السعر، ومش بيخترع رقم');
    await runBooking();
    await runPrice();
  },
  async outside() {
    await caption('٣', 'طلب بره المنطقة: بيقولها بوضوح، ويسجله لو حب');
    await runBooking();
    await runOutside();
  },
  async voice() {
    await caption('٦', 'رسالة صوتية: البوت يسمعها، يقول فهم إيه، وبعدين يكمل بنفس الأسئلة');
    await runBooking();
    await sayVoice('عايزة غيار على جرح لبنتي في المعادي بكرة الصبح');
  },
  async calendar() {
    await caption('٧', 'التأكيد بميعاد بيسجل الزيارة في الكالندر، ونفس الميعاد ميتحجزش مرتين');
    await runBooking();
    await runVoiceBooking();
    await runCalendar();
  },
  async emergency() {
    await caption('٤', 'حالة طارئة: تعليمات الإسعاف فوراً وتنبيه ليها، ومفيش حجز');
    await runBooking();
    await runEmergency();
  },
  async provider() {
    await caption('٥', 'الطلب المنظم اللي بيوصلها على واتساب');
    await runBooking();
    await runOutside();
    await runEmergency();
    focusRequest();
  },
};

/* ---------- interactive mode ---------- */

function wireComposer(composer, phone) {
  composer.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    const text = composer.textContent.trim();
    if (!text) return;
    composer.textContent = '';
    const chat = phone === 'provider' ? providerChat : patientChat;
    addBubble(chat, 'out', text);
    try {
      await sendFrom(phone === 'provider' ? PROVIDER_FROM : PATIENT_FROM, text);
    } catch (error) {
      addBubble(chat, 'in', `خطأ: ${error.message}`, 'emergency');
    }
  });
}

async function boot() {
  if (window.__demoBridge) await window.__demoBridge.ready;
  await api('/api/reset');

  if (SCENE) {
    await scenes[SCENE]?.();
    window.__demoDone = true;
    return;
  }

  wireComposer(patientComposer, 'patient');
  wireComposer(providerComposer, 'provider');

  if (PLAY) {
    await play();
  } else {
    document.getElementById('caption-num').textContent = '↩';
    document.getElementById('caption-text').textContent =
      'اكتب رسالة من الموبايل اليمين، أو أمر من موبايل الطلبات الشمال';
  }
}

boot();
