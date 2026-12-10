/**
 * Message triage: emergency vs. bookable request vs. question.
 *
 * Rules are deliberately conservative. Any doubt resolves to "emergency":
 * a false alarm costs the provider one WhatsApp message, a missed emergency
 * can cost a patient their life. The LLM layer (llm.ts) only ever adds
 * emergencies on top of the keyword pass; it can never downgrade one.
 */

export type Intent = 'emergency' | 'booking' | 'price' | 'question' | 'cancel' | 'thanks' | 'other';

export interface TriageResult {
  intent: Intent;
  emergency: boolean;
  /** Why it was flagged, for the provider's alert and for the logs. */
  matched: string[];
  source: 'keywords' | 'llm' | 'both';
}

/** Arabic normalisation: unify alef/ya/ta-marbuta, drop diacritics and tatweel. */
export function normalizeArabic(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // diacritics + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keep digits only, so +20 100 000 0001 and 01000000001 can be compared. */
export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) return digits.slice(2);
  return digits;
}

/** Compare two numbers on their last 9 digits (enough for Egyptian mobiles). */
export function sameNumber(a: string, b: string): boolean {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const len = Math.min(9, na.length, nb.length);
  return na.slice(-len) === nb.slice(-len);
}

const DELETE_HINTS = ['امسح بياناتي', 'احذف بياناتي', 'امسحوا بياناتي', 'احذفوا بياناتي', 'مسح بياناتي', 'امسحي بياناتي'];

/** A patient asking for their own data to be deleted. */
export function isDeleteRequest(raw: string): boolean {
  const text = normalizeArabic(raw);
  return DELETE_HINTS.some((hint) => text.includes(normalizeArabic(hint)));
}

/**
 * Emergency phrases. Kept as stems where Arabic conjugation varies, so
 * "مش قادر يتنفس" and "مش قادرة تتنفس" both hit.
 */
const EMERGENCY_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /مش قادر(ه|ة)? (يتنفس|تتنفس)/, label: 'صعوبة تنفس' },
  { pattern: /مش بيتنفس/, label: 'توقف تنفس' },
  { pattern: /ضيق (في )?النفس|ضيق نفس/, label: 'ضيق نفس' },
  { pattern: /نزيف/, label: 'نزيف' },
  { pattern: /اغماء|اغمي عليه|مغمي عليه|فقد الوعي/, label: 'فقدان وعي' },
  { pattern: /الم (في )?(الصدر|القلب)|وجع (في )?(الصدر|القلب)/, label: 'ألم صدر' },
  { pattern: /تشنج|تشنجات|صرع/, label: 'تشنج' },
  { pattern: /سخونيه عاليه|حراره عاليه|سخونه عاليه|سخونية شديدة/, label: 'حرارة عالية' },
  { pattern: /بيشرق|شرقان|غصه|غصة|اتخنق/, label: 'شرقة' },
  { pattern: /غرق/, label: 'غرق' },
  { pattern: /سقط|وقع من|وقعت من|كسر/, label: 'سقوط/كسر' },
  { pattern: /جرعه زياده|زياده الجرعه|اخد جرعه كبيره/, label: 'جرعة زائدة' },
  { pattern: /حاولت انتحر|انتحار|بلع سم|تسمم|(^|\s)سم(\s|$)/, label: 'تسمم/إيذاء' },
  { pattern: /ولد بيولد|بتولد|طلق/, label: 'ولادة' },
  { pattern: /نبضه سريع|النبض سريع|قلبه وقف/, label: 'نظم قلب' },
  { pattern: /مش حاسس بحاجه|شلل|مش قادر يتحرك/, label: 'أعراض عصبية' },
];

/** Words that flip a phrase back to "not an emergency" when they precede it. */
const NEGATIONS = ['مفيش', 'مافيش', 'لا يوجد', 'من غير', 'بدون', 'مش فيه', 'مش عنده', 'ولا'];

/** Emergency intent should not fire on "مفيش نزيف" or "من غير تشنج". */
function isNegated(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 18), index);
  return NEGATIONS.some((n) => before.includes(n));
}

export function detectEmergency(raw: string): string[] {
  const text = normalizeArabic(raw);
  const hits: string[] = [];
  for (const { pattern, label } of EMERGENCY_PATTERNS) {
    const match = pattern.exec(text);
    if (match && match.index !== undefined && !isNegated(text, match.index)) {
      hits.push(label);
    }
  }
  return hits;
}

const BOOKING_HINTS = [
  'عايز', 'عاوز', 'محتاج', 'محتاجه', 'محتاجة', 'ممكن', 'ابعت', 'تعالي', 'تجي', 'تيجي',
  'حجز', 'احجز', 'زياره', 'زيارة', 'حقه', 'حقنه', 'ابره', 'محلول', 'غيار', 'قسطره', 'عينه',
  'بكرة', 'بكره', 'النهارده', 'دلوقتي', 'بعد الضهر', 'بعد العصر', 'المغرب', 'الصبح',
];

const PRICE_HINTS = ['بكام', 'السعر', 'سعر', 'تمن', 'الثمن', 'التكلفه', 'التكلفة', 'كام'];

const CANCEL_HINTS = ['الغاء', 'إلغاء', 'الغيت', 'ألغيت', 'مش هينفع', 'مش هقدر', 'اجل', 'أجل', 'تأجيل'];

const THANKS_HINTS = ['شكرا', 'شكراً', 'تسلم', 'ربنا يكرمك', 'جزاك الله'];

export function keywordTriage(raw: string): TriageResult {
  const emergency = detectEmergency(raw);
  if (emergency.length > 0) {
    return { intent: 'emergency', emergency: true, matched: emergency, source: 'keywords' };
  }
  const text = normalizeArabic(raw);
  const has = (list: string[]) => list.filter((w) => text.includes(normalizeArabic(w)));
  if (has(CANCEL_HINTS).length) return { intent: 'cancel', emergency: false, matched: has(CANCEL_HINTS), source: 'keywords' };
  if (has(PRICE_HINTS).length) return { intent: 'price', emergency: false, matched: has(PRICE_HINTS), source: 'keywords' };
  if (has(BOOKING_HINTS).length) return { intent: 'booking', emergency: false, matched: has(BOOKING_HINTS), source: 'keywords' };
  if (has(THANKS_HINTS).length) return { intent: 'thanks', emergency: false, matched: has(THANKS_HINTS), source: 'keywords' };
  if (text.includes('?')) return { intent: 'question', emergency: false, matched: [], source: 'keywords' };
  return { intent: 'other', emergency: false, matched: [], source: 'keywords' };
}

/**
 * Combine the keyword pass with the optional LLM pass.
 * The LLM may raise an emergency; it may never clear one.
 */
export function combineTriage(keyword: TriageResult, llm?: { intent: Intent; emergency: boolean } | null): TriageResult {
  if (!llm) return keyword;
  if (keyword.emergency) return keyword;
  if (llm.emergency) {
    return { intent: 'emergency', emergency: true, matched: [...keyword.matched, 'llm'], source: 'llm' };
  }
  // Trust the keyword intent when it is specific; otherwise take the LLM's.
  const keywordIsSpecific = keyword.intent !== 'other' && keyword.intent !== 'question';
  return {
    intent: keywordIsSpecific ? keyword.intent : llm.intent,
    emergency: false,
    matched: keyword.matched,
    source: 'both',
  };
}

/** Fuzzy area match: normalised substring either way. */
export function areaMatch(area: string, covered: string[]): string | null {
  const a = normalizeArabic(area);
  if (!a) return null;
  for (const candidate of covered) {
    const c = normalizeArabic(candidate);
    if (!c) continue;
    if (a.includes(c) || c.includes(a)) return candidate;
  }
  return null;
}
