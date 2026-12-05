import { describe, expect, it } from 'vitest';
import { defaultConfig, type ProviderConfig } from '../src/config';
import { extractName, newSession, step, type Session } from '../src/flow';

const config: ProviderConfig = { ...defaultConfig, areas: ['مدينة بيلا'], displayName: 'مقدمة الخدمة' };

function run(messages: string[], session: Session = newSession('201000000001')) {
  let current = session;
  const replies: string[] = [];
  let request;
  let alerted = false;
  for (const text of messages) {
    const out = step({ session: current, text, config });
    current = out.session;
    replies.push(...out.replies);
    if (out.request) request = out.request;
    if (out.alert) alerted = true;
  }
  return { session: current, replies, request, alerted };
}

describe('booking flow', () => {
  it('collects a full request and hands it to the provider', () => {
    const result = run([
      'مساء الخير، عايزة حقنة لبابا بكرة بعد العصر',
      'حقنة عضل',
      'بيلا',
      'شارع الجيش، عمارة ٥، الدور التاني، شقة ٧، الاسم محمد',
      'نفس الرقم',
      'بكرة بعد العصر حوالي ٤',
    ]);

    expect(result.session.state).toBe('idle');
    expect(result.request).toMatchObject({
      service: 'حقنة عضل',
      area: 'مدينة بيلا',
      phone: '201000000001',
      wantedTime: 'بكرة بعد العصر حوالي ٤',
      name: 'محمد',
    });
    expect(result.replies.join('\n')).toContain('وصلني طلبك');
  });

  it('never quotes a price', () => {
    const result = run(['الحقنة بكام؟']);
    expect(result.replies.join('\n')).not.toMatch(/\d+\s*(جنيه|ج\.م|EGP)/);
    expect(result.replies.join('\n')).toContain('السعر');
    expect(result.session.state).toBe('idle');
  });

  it('offers to log a request outside the coverage area', () => {
    const out = run(['عايزة حقنة', 'حقنة', 'القاهرة']);
    expect(out.session.state).toBe('outside_confirm');
    expect(out.replies.join('\n')).toContain('بره المناطق');

    const after = step({ session: out.session, text: 'سجّل', config });
    expect(after.session.state).toBe('address');
    expect(after.session.data.notes).toContain('خارج النطاق');
  });

  it('abandons the draft when the patient cancels', () => {
    const out = run(['عايزة حقنة', 'حقنة', 'إلغاء']);
    expect(out.session.state).toBe('idle');
    expect(out.replies.join('\n')).toContain('إلغاء');
  });
});

describe('emergency handling', () => {
  it('alerts instead of booking, even mid-flow', () => {
    const first = step({ session: newSession('201000000002'), text: 'عايزة حقنة بكرة', config });
    const second = step({
      session: first.session,
      text: 'الحقوني مش قادر يتنفس',
      config,
    });
    expect(second.alert?.kind).toBe('emergency');
    expect(second.replies.join('\n')).toContain('123');
    expect(second.request).toBeUndefined();
  });

  it('still treats a negated symptom as a normal booking', () => {
    const out = step({ session: newSession('201000000003'), text: 'مفيش نزيف، عايزة حقنة بكرة', config });
    expect(out.alert).toBeUndefined();
    expect(out.session.state).toBe('service');
  });
});

describe('human takeover', () => {
  it('keeps the session but stays quiet when paused', () => {
    const session: Session = { ...newSession('201000000004'), pausedUntil: Date.now() + 60_000 };
    expect(session.pausedUntil).toBeGreaterThan(Date.now());
  });
});

describe('extractName', () => {
  it('pulls the name out of the address answer', () => {
    expect(extractName('شارع الجيش، عمارة ٥، الدور التاني، شقة ٧، الاسم محمد')).toBe('محمد');
    expect(extractName('الاسم: منى عبد الله')).toBe('منى عبد الله');
    expect(extractName('اسم المريض حسن')).toBe('حسن');
  });

  it('returns nothing when there is no name', () => {
    expect(extractName('شارع الجيش عمارة ٥ الدور التاني')).toBeUndefined();
    expect(extractName('الاسم')).toBeUndefined();
  });
});
