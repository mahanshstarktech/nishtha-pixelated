import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectDeviceSnapshot } from './deviceTelemetry.ts';

describe('collectDeviceSnapshot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('collects device metadata safely even when optional browser APIs and IP lookup fail', async () => {
    vi.stubGlobal('window', {
      innerWidth: 390,
      innerHeight: 844,
      devicePixelRatio: 3,
      location: { href: 'https://example.com/' },
      screen: {
        width: 390,
        height: 844,
        availWidth: 390,
        availHeight: 810,
        colorDepth: 24,
      },
      history: { length: 1 },
      setTimeout,
      clearTimeout,
      matchMedia: () => ({ matches: false }),
      get localStorage() {
        throw new Error('blocked');
      },
    });
    vi.stubGlobal('document', { referrer: '' });
    vi.stubGlobal('navigator', {
      language: 'en-IN',
      languages: ['en-IN'],
      platform: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone)',
      maxTouchPoints: 5,
      onLine: true,
      cookieEnabled: true,
      webdriver: false,
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('blocked')));

    const snap = await collectDeviceSnapshot();
    expect(snap.visitCount).toBe(1);
    expect(snap.viewportCss).toBe('390x844');
    expect(snap.dpr).toBe(3);
    expect(snap.maxTouchPoints).toBe(5);
    expect(snap.ip).toBeNull();
    expect(snap.batteryLevelPct).toBeNull();
  });
});
