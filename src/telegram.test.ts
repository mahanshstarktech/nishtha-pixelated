import { describe, expect, it } from 'vitest';
import { isValidPhoneNumber, normalizePhoneInput } from './telegram.ts';

describe('phone validation helpers', () => {
  it('accepts standard international and local phone formats', () => {
    expect(isValidPhoneNumber('+91 98765 43210')).toBe(true);
    expect(isValidPhoneNumber('9876543210')).toBe(true);
    expect(isValidPhoneNumber('(415) 555-0199')).toBe(true);
  });

  it('rejects empty or too-short/too-long strings', () => {
    expect(isValidPhoneNumber('')).toBe(false);
    expect(isValidPhoneNumber('12345')).toBe(false);
    expect(isValidPhoneNumber('123456789012345678')).toBe(false);
  });

  it('normalizes whitespace cleanly', () => {
    expect(normalizePhoneInput('  +91   98765  43210  ')).toBe('+91 98765 43210');
  });
});
