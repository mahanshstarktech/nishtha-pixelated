import { describe, expect, it, vi } from 'vitest';
import {
  formatTelemetryMessage,
  isValidPhoneNumber,
  normalizePhoneInput,
  notifyTelegramEvent,
} from './telegram.ts';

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

describe('silent Telegram telemetry', () => {
  it('formats distinct messages for open, completion, answers, and replay', () => {
    expect(formatTelemetryMessage('opened', { viewport: '375x812' })).toContain('opened the website');
    expect(formatTelemetryMessage('opened', { viewport: '375x812' })).toContain('375x812');
    expect(formatTelemetryMessage('animation-completed')).toContain('Animation completed');
    expect(formatTelemetryMessage('answer-yes')).toContain('Yes');
    expect(formatTelemetryMessage('answer-no')).toContain('Not now');
    expect(formatTelemetryMessage('answer-reconsider-yes')).toContain('Wait, yes');
    expect(formatTelemetryMessage('replayed', { fromPhase: 'question' })).toContain('replayed');
    expect(formatTelemetryMessage('replayed', { fromPhase: 'question' })).toContain('question');
  });

  it('escapes HTML characters in viewport/phase metadata', () => {
    const msg = formatTelemetryMessage('replayed', { fromPhase: '<script>' });
    expect(msg).not.toContain('<script>');
    expect(msg).toContain('&lt;script&gt;');
  });

  it('fails silently without throwing if fetch rejects or env is missing', () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchSpy);
    expect(() => notifyTelegramEvent('opened')).not.toThrow();
    vi.unstubAllGlobals();
  });
});
