import { describe, expect, it } from 'vitest';
import { acquisitionTouchSchema, mergeAcquisition, sanitizeAcquisitionTouch } from './acquisition';
const origins = ['https://orvya.net', 'https://app.orvya.net'];
const at = new Date('2026-11-09T00:00:00Z');
const touch = (extra = {}) => sanitizeAcquisitionTouch({ landing: 'https://orvya.net/planos?secret=private#private', utm_source: 'instagram', ...extra }, origins, at)!;
describe('acquisition boundary', () => {
  it('strips query, fragment, credentials and private record paths', () => {
    expect(touch().landing).toBe('https://orvya.net/planos');
    expect(touch({ landing: 'https://user:pass@app.orvya.net/app/matters/legal-secret' }).landing).toBe('https://app.orvya.net/');
    expect(touch({ referrer: 'https://external.test/private?email=secret' }).referrer).toBe('https://external.test');
    expect(sanitizeAcquisitionTouch({ landing: 'https://evil.test', utm_source: 'x' }, origins)).toBeNull();
  });
  it('direct, internal navigation and OAuth returns preserve first/last identified origin', () => {
    const original = { first: touch(), last: touch() };
    for (const referrer of ['', 'https://orvya.net/planos', 'https://app.orvya.net/signup', 'https://accounts.google.com/o/oauth2/auth']) {
      const direct = sanitizeAcquisitionTouch({ landing: 'https://app.orvya.net/signup?google=1', referrer }, origins);
      expect(mergeAcquisition(original, direct)).toEqual(original);
    }
    const next = touch({ utm_source: 'google', utm_campaign: 'retarget' });
    expect(mergeAcquisition(original, next)).toEqual({ first: original.first, last: next });
  });
  it('rejects field values and malformed advertising identifiers', () => {
    expect(acquisitionTouchSchema.safeParse({ landing: origins[0], utm_term: 'private@example.com' }).success).toBe(false);
    expect(acquisitionTouchSchema.safeParse({ landing: origins[0], fbc: 'secret' }).success).toBe(false);
  });
});
