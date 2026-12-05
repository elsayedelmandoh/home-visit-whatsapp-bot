import { describe, expect, it } from 'vitest';
import { areaMatch, detectEmergency, isDeleteRequest, keywordTriage, normalizeArabic, sameNumber } from '../src/triage';

describe('normalizeArabic', () => {
  it('unifies alef, ya and ta marbuta and drops diacritics', () => {
    expect(normalizeArabic('إغماء')).toBe('اغماء');
    expect(normalizeArabic('الدقى')).toBe('الدقي');
    expect(normalizeArabic('حَقنة')).toBe('حقنه');
  });
});

describe('detectEmergency', () => {
  const emergencies = [
    'الحقوني بابا مش قادر يتنفس',
    'في نزيف مش عارف أوقفه',
    'أمي وقعت ومغمي عليها',
    'عنده ألم في الصدر من ساعة',
    'الطفل عنده تشنج',
    'سخونية عالية جدا لطفل عنده شهر',
    'بلع سم بالغلط',
    'حصلت حادثة ووقع من الدور التالت',
  ];

  for (const message of emergencies) {
    it(`flags: ${message}`, () => {
      expect(detectEmergency(message).length).toBeGreaterThan(0);
    });
  }

  it('does not fire on a negated symptom', () => {
    expect(detectEmergency('مفيش نزيف الحمد لله، عايزة حقنة بس')).toHaveLength(0);
    expect(detectEmergency('من غير تشنج ولا حرارة')).toHaveLength(0);
  });

  it('does not fire on ordinary booking words', () => {
    expect(detectEmergency('عايزة حقنة بكرة بعد العصر')).toHaveLength(0);
    expect(detectEmergency('اسمي محمد، العنوان شارع الجيش')).toHaveLength(0);
  });
});

describe('keywordTriage', () => {
  it('classifies a price question', () => {
    expect(keywordTriage('الحقنة بكام؟').intent).toBe('price');
  });

  it('classifies a booking request', () => {
    expect(keywordTriage('محتاجة حقنة بكرة الصبح').intent).toBe('booking');
  });

  it('keeps emergencies on top of everything', () => {
    const result = keywordTriage('بكام الحقنة؟ ومش قادر يتنفس');
    expect(result.emergency).toBe(true);
    expect(result.intent).toBe('emergency');
  });
});

describe('areaMatch', () => {
  const areas = ['مدينة بيلا', 'سيدي سالم'];

  it('matches spelling variants', () => {
    expect(areaMatch('بيلا', areas)).toBe('مدينة بيلا');
    expect(areaMatch('مدينه بيلا', areas)).toBe('مدينة بيلا');
  });

  it('returns null outside the coverage', () => {
    expect(areaMatch('القاهرة', areas)).toBeNull();
  });
});

describe('sameNumber', () => {
  it('matches local and international forms', () => {
    expect(sameNumber('+201000000001', '01000000001')).toBe(true);
    expect(sameNumber('201000000001', '01000000001')).toBe(true);
  });

  it('does not match different numbers', () => {
    expect(sameNumber('+201000000001', '01000000002')).toBe(false);
  });
});

describe('isDeleteRequest', () => {
  it('recognises a patient asking for deletion', () => {
    expect(isDeleteRequest('امسح بياناتي')).toBe(true);
    expect(isDeleteRequest('ممكن تمسحوا بياناتي من عندكم؟')).toBe(false);
    expect(isDeleteRequest('احذف بياناتي')).toBe(true);
    expect(isDeleteRequest('مسح بياناتي لو سمحت')).toBe(true);
  });

  it('does not fire on ordinary messages', () => {
    expect(isDeleteRequest('عايزة حقنة بكرة')).toBe(false);
    expect(isDeleteRequest('الغاء الطلب')).toBe(false);
  });
});
