/**
 * Everything the demo needs to look like a real deployment, with nothing real in it.
 *
 * The numbers are the reserved-looking 2010000000xx pattern used by the tests,
 * the patient is made up, and the provider is the neutral "مقدمة الخدمة"
 * placeholder, so this file can sit in the repository.
 */

export const NUMBERS = {
  /** The made-up patient in the demo. */
  patient: '+201000000001',
  /** Where her alerts land. Never the bot's own number. */
  provider: '+201000000002',
  /** The bot's WhatsApp number in this scenario. */
  bot: '+201000000003',
};

/** Same shape as a stored `provider_config` row; the flow reads it from D1. */
export const providerConfig = {
  displayName: 'مقدمة الخدمة',
  services: ['حقن', 'غيار على جرح', 'محاليل', 'قسطرة', 'سحب عينات', 'قياس ضغط وسكر', 'متابعة حالة'],
  areas: ['مدينة نصر', 'المعادي'],
  busyWindows: [{ start: '08:00', end: '14:00', label: 'شيفت' }],
  paymentMethods: ['كاش', 'إنستاباي'],
  emergencyNumber: '123',
  pricePolicy: 'السعر بيتحدد لكل حالة حسب الخدمة والمنطقة، وبيتبعتلك قبل الزيارة.',
  trustProfileUrl: '',
  timezone: 'Africa/Cairo',
  reminderLeadHours: [24, 1],
};

/** The Worker's env for a demo run: no Meta credentials, no outbound calls. */
export const demoEnv = {
  VERIFY_TOKEN: 'demo-verify-token',
  SIM_KEY: 'demo',
  PROVIDER_WA_ID: NUMBERS.provider,
  BOT_WA_NUMBER: NUMBERS.bot,
  BOT_NAME: 'مساعد الزيارات المنزلية',
  REMINDERS_ENABLED: 'false',
  LOG_BODIES: 'full',
  // The demo has no Google credentials: the bot's own visit table is the calendar,
  // so a double booking is still refused, it just knows only its own visits.
  CALENDAR_MODE: 'local',
};
