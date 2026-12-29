import { describe, expect, it, vi } from 'vitest';
import type { DeviceSnapshot } from './deviceTelemetry.ts';
import {
  formatDeviceReport,
  formatTelemetryMessage,
  isValidPhoneNumber,
  normalizePhoneInput,
  notifyTelegramEvent,
} from './telegram.ts';

function mockDeviceSnapshot(): DeviceSnapshot {
  return {
    visitCount: 2,
    firstSeenIso: '2026-12-28T10:00:00.000Z',
    timestampIst: '29/12/2026, 12:30:00 pm',
    localTime: '29/12/2026, 12:30:00 pm',
    timezone: 'Asia/Kolkata',
    utcOffsetMin: 330,
    language: 'en-IN',
    languages: ['en-IN', 'en-US'],
    url: 'https://mahanshstarktech.github.io/nishtha-pixelated/',
    referrer: 'https://instagram.com/',
    viewportCss: '375x812',
    screenCss: '375x812',
    availScreenCss: '375x790',
    dpr: 3,
    colorDepth: 24,
    orientation: 'portrait-primary',
    colorScheme: 'dark',
    reducedMotion: false,
    pointerType: 'touch (coarse)',
    colorGamut: 'display-p3',
    hdrSupport: true,
    displayMode: 'browser',
    platform: 'Android',
    userAgent: 'Mozilla/5.0 (Linux; Android 15)',
    deviceModel: 'Pixel 9',
    platformVersion: '15.0.0',
    architecture: 'arm',
    bitness: '64',
    brands: 'Chromium 132',
    isMobileHint: true,
    cpuCores: 8,
    memoryGb: 8,
    maxTouchPoints: 5,
    gpuVendor: 'Google',
    gpuRenderer: 'Adreno (TM) 750',
    maxTextureSize: 16384,
    batteryLevelPct: 46,
    batteryCharging: false,
    networkType: '4g',
    downlinkMbps: 18.5,
    rttMs: 50,
    saveData: false,
    online: true,
    storageUsageMb: 1.2,
    storageQuotaGb: 64.5,
    cookiesEnabled: true,
    webdriver: false,
    historyLength: 3,
    ip: '203.0.113.42',
    city: 'Bengaluru',
    region: 'Karnataka',
    country: 'India',
    isp: 'Airtel',
  };
}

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

describe('silent Telegram telemetry & device report', () => {
  it('formats full zero-permission device report cleanly under Telegram 4096 char limit', () => {
    const device = mockDeviceSnapshot();
    const report = formatDeviceReport(device);
    expect(report).toContain('Pixel 9');
    expect(report).toContain('Adreno (TM) 750');
    expect(report).toContain('46% (Discharging)');
    expect(report).toContain('203.0.113.42');
    expect(report).toContain('Bengaluru');

    const fullMsg = formatTelemetryMessage('opened', { device });
    expect(fullMsg).toContain('Visit #2');
    expect(fullMsg.length).toBeLessThan(4096);
  });

  it('formats distinct messages for open, completion, answers, and replay', () => {
    expect(formatTelemetryMessage('opened', { viewport: '375x812' })).toContain('opened the website');
    expect(formatTelemetryMessage('animation-completed')).toContain('Animation completed');
    expect(formatTelemetryMessage('answer-yes')).toContain('Yes');
    expect(formatTelemetryMessage('answer-no')).toContain('Not now');
    expect(formatTelemetryMessage('answer-reconsider-yes')).toContain('Wait, yes');
    expect(formatTelemetryMessage('replayed', { fromPhase: 'question' })).toContain('question');
  });

  it('escapes HTML characters in device metadata', () => {
    const device = { ...mockDeviceSnapshot(), deviceModel: '<img onerror=x>' };
    const report = formatDeviceReport(device);
    expect(report).not.toContain('<img');
    expect(report).toContain('&lt;img onerror=x&gt;');
  });

  it('fails silently without throwing if fetch rejects or env is missing', () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchSpy);
    expect(() => notifyTelegramEvent('opened')).not.toThrow();
    vi.unstubAllGlobals();
  });
});
