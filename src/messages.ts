/**
 * All patient- and provider-facing Arabic copy lives here.
 *
 * Egyptian Arabic, short sentences, no medical advice, no prices.
 * Editing wording never touches the flow logic.
 */

import type { ProviderConfig } from './config';
import type { RequestData } from './flow';

const line = (...parts: string[]) => parts.filter(Boolean).join('\n');

export const messages = {
  greeting(config: ProviderConfig, isNew: boolean): string {
    const intro = isNew
      ? `أهلاً بيك 🌿 معاك مساعد ${config.displayName} للزيارات المنزلية.`
      : `أهلاً بيك تاني 🌿`;
    return line(
      intro,
      'أنا برد على الواتساب على طول، وبوصل طلبك لـ' + config.displayName + ' وهي اللي بتحدد الميعاد والسعر.',
      '',
      'لو حد تعبان دلوقتي وحالته خطرة (مش قادر يتنفس، نزيف، إغماء، ألم في الصدر، تشنج) اكتب "طوارئ" على طول.',
      'ولو عايز زيارة، اكتب طلبك: الخدمة والمنطقة والميعاد اللي يناسبك.',
      '',
      'قبل ما نكمل: اللي بتكتبه بيوصل لـ' + config.displayName + ' عشان ترد عليك، وبنسجل الطلب لمدة محدودة.',
      'مش بنطلب تاريخ طبي ولا صور، وتقدر تكتب "امسح بياناتي" في أي وقت ونمسح كل حاجة عنك.',
    );
  },

  askService(): string {
    return 'الخدمة إيه؟ (حقنة، غيار على جرح، محلول، قسطرة، سحب عينات، قياس ضغط وسكر، متابعة)';
  },

  askArea(): string {
    return 'المنطقة إيه؟';
  },

  askAddress(): string {
    return 'العنوان بالتفصيل: العمارة والدور والشقة، واسم المريض.';
  },

  askPhone(waId: string): string {
    return `رقم تليفون للتواصل؟ لو هو نفس الرقم اللي بتبعت منه اكتب "نفس الرقم". (${waId})`;
  },

  askTime(config: ProviderConfig): string {
    const busy = config.busyWindows
      .map((w) => `${w.start}–${w.end}`)
      .join(' و');
    return busy
      ? `الميعاد اللي يناسبك إمتى؟ (ملحوظة: ${config.displayName} مش متاحة من ${busy}، إلا في الطوارئ)`
      : 'الميعاد اللي يناسبك إمتى؟';
  },

  outsideArea(config: ProviderConfig, area: string): string {
    const covered = config.areas.length ? config.areas.join('، ') : 'المناطق المتفق عليها';
    return line(
      `معلش، "${area}" بره المناطق اللي بنغطيها (${covered}).`,
      'لو حابب أسجل الطلب عشان تتواصل معاك لو النطاق اتوسّع، اكتب "سجّل".',
      'ولو عايز تكمل على منطقتك، اكتب "كمّل".',
    );
  },

  submitted(config: ProviderConfig): string {
    return line(
      'وصلني طلبك ✅',
      `هبعتلك السعر والميعاد من ${config.displayName} على نفس المحادثة دي.`,
      config.trustProfileUrl ? `تقدر تتطمن على البروفايل من هنا: ${config.trustProfileUrl}` : '',
    );
  },

  emergencyPatient(config: ProviderConfig): string {
    return line(
      '🚨 الحالة دي محتاجة تدخل فوري.',
      `ببلغ ${config.displayName} حالاً، وهي هتتواصل معاك في أسرع وقت.`,
      `ولو الحالة بتسوء، اتصل بالإسعاف على ${config.emergencyNumber} فوراً ومتستناش.`,
      '',
      'أنا مساعد آلي، مش بديل عن الطبيب أو الإسعاف، ومش بشخّص ولا بوصف علاج.',
      'لو تقدر، اكتبلي رقمك والعنوان بسرعة عشان نوصل أسرع.',
    );
  },

  emergencyEscalation(config: ProviderConfig): string {
    return line(
      `مفيش رد من ${config.displayName} لحد دلوقتي.`,
      `لو الحالة خطرة، اتصل بالإسعاف على ${config.emergencyNumber} فوراً.`,
    );
  },

  priceAnswer(config: ProviderConfig): string {
    return line(config.pricePolicy, 'ابعتلي تفاصيل الحالة والمنطقة وأنا أوصلها للسعر.');
  },

  cancelAck(): string {
    return 'تمام، بلغت بإلغاء الطلب. لو حابب تحجز تاني اكتب طلبك في أي وقت.';
  },

  deleteAck(): string {
    return line(
      'تم مسح كل البيانات المسجلة عنك ✅',
      'مفيش عندنا أي رسائل أو طلبات باسمك دلوقتي. لو حبيت تحجز تاني في أي وقت، ابعت طلبك وهنبدأ من الأول.',
    );
  },

  thanks(): string {
    return 'العفو 🌿 تحت أمرك في أي وقت.';
  },

  fallback(config: ProviderConfig): string {
    return line(
      'مش فهمت طلبك بالظبط.',
      'اكتب الخدمة اللي محتاجها والمنطقة، أو اكتب "طوارئ" لو الحالة خطرة.',
      `وللتواصل المباشر: ${config.displayName} بترد على نفس الرقم ده.`,
    );
  },

  /** A voice note the bot understood: it repeats what it heard before acting on it. */
  voiceHeard(text: string): string {
    return line(`فهمت: «${text}»`, 'لو مش كده، اكتبهالي كتابة وأنا أعدلها.');
  },

  /** No transcriber, or nothing intelligible in the audio. Same answer as before voice notes. */
  voiceFailed(): string {
    return 'معلش مش سمعت الرسالة الصوتية كويس. اكتبلي طلبك كتابة وأنا أوصله على طول.';
  },

  /** Confirmed, with the price and notes she sent, and nothing else. */
  confirmAck(id: number, note: string): string {
    return `الطلب #${id} اتأكد${note ? ` (${note})` : ''}.`;
  },

  /** Confirmed and written into the calendar. */
  confirmAckWithEvent(id: number, note: string, label: string, link?: string): string {
    return line(
      `الطلب #${id} اتأكد${note ? ` (${note})` : ''}.`,
      `الزيارة اتسجلت في الكالندر: ${label} ✅`,
      link ?? '',
    );
  },

  /**
   * The slot she asked for is already taken.
   *
   * Deliberately says nothing about what is in it: no title, no other time, no
   * patient. The calendar holds other people's visits, and this reply leaves the
   * Worker.
   */
  slotBusy(id: number, label: string): string {
    return line(
      `الميعاد ${label} مشغول.`,
      'مش هسجل زيارتين في نفس الوقت.',
      `ابعتلي ميعاد تاني بنفس الشكل، مثال: "تم ${id} 150 18/12 10:00"`,
    );
  },

  /** The calendar could not be read or written, so nothing was confirmed. */
  calendarFailed(id: number): string {
    return line(
      'مش قادر أتأكد من الكالندر دلوقتي، فمسجلتش الميعاد.',
      `جرّب تاني بعد شوية، أو اكتب "تم ${id} 150" من غير ميعاد لو مش عايزة تستني.`,
    );
  },

  /** Sent to the provider for every new request. */
  providerRequest(r: RequestData, waId: string, id: number): string {
    return line(
      `🔔 طلب زيارة جديد #${id}`,
      `الخدمة: ${r.service ?? '-'}`,
      `المنطقة: ${r.area ?? '-'}`,
      `العنوان: ${r.address ?? '-'}`,
      `الاسم: ${r.name ?? '-'}`,
      `التليفون: ${r.phone ?? waId}`,
      `الميعاد المطلوب: ${r.wantedTime ?? '-'}`,
      r.notes ? `ملاحظات: ${r.notes}` : '',
      '',
      'محتاج السعر والميعاد منك. للرد: اكتب "تم ' + id + ' والسعر" أو كلم المريض على نفس المحادثة.',
    );
  },

  /** Emergency alert sent to the provider. */
  providerEmergency(waId: string, text: string, labels: string[]): string {
    return line(
      '🚨 حالة طارئة',
      `الرقم: ${waId}`,
      `الرسالة: ${text}`,
      labels.length ? `المؤشرات: ${labels.join('، ')}` : '',
      '',
      'البوت مش بيحجز حالات طارئة. اتصل بالمريض حالاً.',
    );
  },

  reminder24(config: ProviderConfig, r: RequestData): string {
    return line(
      `تذكير: زيارة ${config.displayName} بكرة.`,
      `${r.service ?? 'زيارة منزلية'} — ${r.address ?? ''}`,
      'لو الميعاد مش مناسب، اكتب "إلغاء".',
    );
  },

  reminder1(config: ProviderConfig, r: RequestData): string {
    return line(`تذكير: زيارة ${config.displayName} بعد ساعة.`, `${r.service ?? 'زيارة منزلية'} — ${r.address ?? ''}`);
  },

  providerHelp(): string {
    return line(
      'أوامر التشغيل:',
      'إيقاف — يوقف البوت عن الرد (الطوارئ بس تفضل شغالة)',
      'تشغيل — يرجّع البوت',
      'تم <رقم الطلب> <سعر> <اليوم/الشهر> <الساعة> — يأكد الطلب ويسجله في الكالندر',
      'تم <رقم الطلب> <سعر> — يأكد الطلب من غير ميعاد في الكالندر',
      'رد <رقم الطلب> <النص> — يبعت ردك للمريض على نفس المحادثة',
      'الغاء <رقم الطلب> — يلغي الطلب',
      'حظر <رقم> — ميردش على الرقم ده تاني',
      'امسح <رقم> — يمسح كل بيانات الرقم ده',
    );
  },
};
