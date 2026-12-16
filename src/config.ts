/**
 * Client configuration.
 *
 * Everything that belongs to the person the bot works for (services, areas,
 * working hours, payment methods, price policy, trust page) lives here and is
 * overridden at runtime from the `settings` table under the key
 * `provider_config`. That way the same engine serves any provider who visits clients at home,
 * and the pilot client's real data never has to sit in a public file.
 */

export interface BusyWindow {
  /** "HH:MM" in the provider's timezone. */
  start: string;
  /** "HH:MM" in the provider's timezone. */
  end: string;
  label?: string;
}

export interface ProviderConfig {
  /** How the bot introduces the provider. Set per client at deploy time. */
  displayName: string;
  /** Home services the provider offers. Free text, shown when asked. */
  services: string[];
  /** Covered areas. Matching is fuzzy: see normalizeArabic in triage.ts. */
  areas: string[];
  /** Windows the provider is not available in, e.g. a hospital shift. */
  busyWindows: BusyWindow[];
  /** Payment methods actually accepted. Never list one the provider does not take. */
  paymentMethods: string[];
  /** Emergency number given to patients. Egypt: 123. */
  emergencyNumber: string;
  /** One sentence on how pricing works. The bot never invents a number. */
  pricePolicy: string;
  /** Public trust page, if one is set up. Empty string disables the link. */
  trustProfileUrl: string;
  /** IANA timezone used for hours and reminders. */
  timezone: string;
  /** Send reminders this many hours before a confirmed visit. */
  reminderLeadHours: number[];
}

export const defaultConfig: ProviderConfig = {
  displayName: 'مقدمة الخدمة',
  services: ['حقن', 'غيار على جرح', 'محاليل', 'قسطرة', 'سحب عينات', 'قياس ضغط وسكر', 'متابعة حالة'],
  areas: [],
  busyWindows: [{ start: '08:00', end: '14:00', label: 'شيفت' }],
  paymentMethods: ['كاش', 'إنستاباي'],
  emergencyNumber: '123',
  pricePolicy: 'السعر بيتحدد حسب الحالة والمنطقة، وهنبعتلك السعر قبل الزيارة.',
  trustProfileUrl: '',
  timezone: 'Africa/Cairo',
  reminderLeadHours: [24, 1],
};

/** Merge a stored JSON override on top of the defaults. */
export function mergeConfig(stored: string | null): ProviderConfig {
  if (!stored) return defaultConfig;
  try {
    const parsed = JSON.parse(stored) as Partial<ProviderConfig>;
    return { ...defaultConfig, ...parsed };
  } catch {
    return defaultConfig;
  }
}
