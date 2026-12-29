export interface DeviceSnapshot {
  readonly visitCount: number;
  readonly firstSeenIso: string;
  readonly timestampIst: string;
  readonly localTime: string;
  readonly timezone: string;
  readonly utcOffsetMin: number;
  readonly language: string;
  readonly languages: readonly string[];
  readonly url: string;
  readonly referrer: string;
  readonly viewportCss: string;
  readonly screenCss: string;
  readonly availScreenCss: string;
  readonly dpr: number;
  readonly colorDepth: number;
  readonly orientation: string;
  readonly colorScheme: string;
  readonly reducedMotion: boolean;
  readonly pointerType: string;
  readonly colorGamut: string;
  readonly hdrSupport: boolean;
  readonly displayMode: string;
  readonly platform: string;
  readonly userAgent: string;
  readonly deviceModel: string | null;
  readonly platformVersion: string | null;
  readonly architecture: string | null;
  readonly bitness: string | null;
  readonly brands: string | null;
  readonly isMobileHint: boolean | null;
  readonly cpuCores: number | null;
  readonly memoryGb: number | null;
  readonly maxTouchPoints: number;
  readonly gpuVendor: string | null;
  readonly gpuRenderer: string | null;
  readonly maxTextureSize: number | null;
  readonly batteryLevelPct: number | null;
  readonly batteryCharging: boolean | null;
  readonly networkType: string | null;
  readonly downlinkMbps: number | null;
  readonly rttMs: number | null;
  readonly saveData: boolean | null;
  readonly online: boolean;
  readonly storageUsageMb: number | null;
  readonly storageQuotaGb: number | null;
  readonly cookiesEnabled: boolean;
  readonly webdriver: boolean;
  readonly historyLength: number;
  readonly ip: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly country: string | null;
  readonly isp: string | null;
}

interface NavigatorUADataBrand {
  readonly brand: string;
  readonly version: string;
}

interface NavigatorUADataValues {
  readonly model?: string;
  readonly platform?: string;
  readonly platformVersion?: string;
  readonly architecture?: string;
  readonly bitness?: string;
  readonly fullVersionList?: readonly NavigatorUADataBrand[];
}

interface NavigatorUADataLike {
  readonly mobile?: boolean;
  readonly platform?: string;
  readonly brands?: readonly NavigatorUADataBrand[];
  getHighEntropyValues?(hints: readonly string[]): Promise<NavigatorUADataValues>;
}

interface BatteryManagerLike {
  readonly level: number;
  readonly charging: boolean;
}

interface NetworkInfoLike {
  readonly effectiveType?: string;
  readonly type?: string;
  readonly downlink?: number;
  readonly rtt?: number;
  readonly saveData?: boolean;
}

interface NavigatorExtended extends Navigator {
  readonly userAgentData?: NavigatorUADataLike;
  readonly deviceMemory?: number;
  readonly connection?: NetworkInfoLike;
  readonly mozConnection?: NetworkInfoLike;
  readonly webkitConnection?: NetworkInfoLike;
  getBattery?(): Promise<BatteryManagerLike>;
}

function asExtendedNavigator(): NavigatorExtended {
  return navigator as NavigatorExtended;
}

function safeLocalStorageVisit(): { visitCount: number; firstSeenIso: string } {
  const nowIso = new Date().toISOString();
  try {
    const countKey = 'nsp_visits';
    const firstKey = 'nsp_first_seen';
    const prev = Number.parseInt(window.localStorage.getItem(countKey) ?? '0', 10);
    const visitCount = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
    const existingFirst = window.localStorage.getItem(firstKey);
    const firstSeenIso = existingFirst ?? nowIso;

    window.localStorage.setItem(countKey, String(visitCount));
    if (!existingFirst) {
      window.localStorage.setItem(firstKey, firstSeenIso);
    }
    return { visitCount, firstSeenIso };
  } catch {
    return { visitCount: 1, firstSeenIso: nowIso };
  }
}

function matchMediaBool(query: string): boolean {
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function readWebGLDetails(canvas?: HTMLCanvasElement): {
  gpuVendor: string | null;
  gpuRenderer: string | null;
  maxTextureSize: number | null;
} {
  try {
    const target = canvas ?? document.createElement('canvas');
    const gl =
      target.getContext('webgl2') ??
      target.getContext('webgl');
    if (!gl) {
      return { gpuVendor: null, gpuRenderer: null, maxTextureSize: null };
    }
    const maxTexRaw: unknown = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const maxTextureSize = typeof maxTexRaw === 'number' ? maxTexRaw : null;

    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const vRaw: unknown = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
      const rRaw: unknown = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      return {
        gpuVendor: typeof vRaw === 'string' && vRaw ? vRaw : null,
        gpuRenderer: typeof rRaw === 'string' && rRaw ? rRaw : null,
        maxTextureSize,
      };
    }

    const vFallback: unknown = gl.getParameter(gl.VENDOR);
    const rFallback: unknown = gl.getParameter(gl.RENDERER);
    return {
      gpuVendor: typeof vFallback === 'string' && vFallback ? vFallback : null,
      gpuRenderer: typeof rFallback === 'string' && rFallback ? rFallback : null,
      maxTextureSize,
    };
  } catch {
    return { gpuVendor: null, gpuRenderer: null, maxTextureSize: null };
  }
}

interface IpGeoResult {
  readonly ip: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly country: string | null;
  readonly isp: string | null;
}

async function fetchPublicIpGeo(timeoutMs = 2200): Promise<IpGeoResult> {
  const empty: IpGeoResult = { ip: null, city: null, region: null, country: null, isp: null };
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch('https://ipwho.is/', {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return empty;
    const json: unknown = await res.json();
    if (typeof json !== 'object' || json === null) return empty;

    const rec = json as Record<string, unknown>;
    if (rec['success'] === false) return empty;

    const connObj =
      typeof rec['connection'] === 'object' && rec['connection'] !== null
        ? (rec['connection'] as Record<string, unknown>)
        : null;

    const strOrNull = (val: unknown): string | null =>
      typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;

    return {
      ip: strOrNull(rec['ip']),
      city: strOrNull(rec['city']),
      region: strOrNull(rec['region']),
      country: strOrNull(rec['country']),
      isp: strOrNull(connObj?.['isp']) ?? strOrNull(connObj?.['org']),
    };
  } catch {
    return empty;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Collect all standard, zero-permission browser, hardware, display, network,
 * battery, and coarse IP-geo attributes safely.
 */
export async function collectDeviceSnapshot(canvas?: HTMLCanvasElement): Promise<DeviceSnapshot> {
  const nav = asExtendedNavigator();
  const visit = safeLocalStorageVisit();

  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
    } catch {
      return 'unknown';
    }
  })();

  const now = new Date();
  const timestampIst = now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const localTime = now.toLocaleString();

  const uaDataPromise = (async (): Promise<NavigatorUADataValues | null> => {
    try {
      if (!nav.userAgentData?.getHighEntropyValues) return null;
      return await nav.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
        'architecture',
        'bitness',
        'fullVersionList',
      ]);
    } catch {
      return null;
    }
  })();

  const batteryPromise = (async (): Promise<BatteryManagerLike | null> => {
    try {
      if (!nav.getBattery) return null;
      return await nav.getBattery();
    } catch {
      return null;
    }
  })();

  const storagePromise = (async (): Promise<{ usageMb: number | null; quotaGb: number | null }> => {
    try {
      if (!navigator.storage?.estimate) return { usageMb: null, quotaGb: null };
      const est = await navigator.storage.estimate();
      return {
        usageMb: typeof est.usage === 'number' ? Math.round((est.usage / (1024 * 1024)) * 10) / 10 : null,
        quotaGb: typeof est.quota === 'number' ? Math.round((est.quota / (1024 ** 3)) * 10) / 10 : null,
      };
    } catch {
      return { usageMb: null, quotaGb: null };
    }
  })();

  const ipPromise = fetchPublicIpGeo(2200);

  const [uaRes, batRes, storRes, ipRes] = await Promise.allSettled([
    uaDataPromise,
    batteryPromise,
    storagePromise,
    ipPromise,
  ]);

  const uaValues = uaRes.status === 'fulfilled' ? uaRes.value : null;
  const battery = batRes.status === 'fulfilled' ? batRes.value : null;
  const storage = storRes.status === 'fulfilled' ? storRes.value : { usageMb: null, quotaGb: null };
  const ipGeo =
    ipRes.status === 'fulfilled'
      ? ipRes.value
      : { ip: null, city: null, region: null, country: null, isp: null };

  const gl = readWebGLDetails(canvas);
  const conn = nav.connection ?? nav.mozConnection ?? nav.webkitConnection;

  const brandsRaw = uaValues?.fullVersionList ?? nav.userAgentData?.brands ?? [];
  const brandsStr = brandsRaw
    .filter((b) => !b.brand.includes('Not'))
    .map((b) => `${b.brand} ${b.version}`)
    .join(', ');

  const colorGamut = matchMediaBool('(color-gamut: rec2020)')
    ? 'rec2020'
    : matchMediaBool('(color-gamut: p3)')
      ? 'display-p3'
      : 'srgb';

  const displayMode = matchMediaBool('(display-mode: standalone)')
    ? 'standalone'
    : matchMediaBool('(display-mode: fullscreen)')
      ? 'fullscreen'
      : 'browser';

  const pointerType = matchMediaBool('(pointer: coarse)')
    ? 'touch (coarse)'
    : matchMediaBool('(pointer: fine)')
      ? 'mouse/trackpad (fine)'
      : 'none';

  return {
    visitCount: visit.visitCount,
    firstSeenIso: visit.firstSeenIso,
    timestampIst,
    localTime,
    timezone: tz,
    utcOffsetMin: -now.getTimezoneOffset(),
    language: nav.language || 'unknown',
    languages: nav.languages ? [...nav.languages] : [nav.language || 'unknown'],
    url: window.location.href,
    referrer: document.referrer || 'Direct / None',
    viewportCss: `${window.innerWidth}x${window.innerHeight}`,
    screenCss: `${window.screen.width}x${window.screen.height}`,
    availScreenCss: `${window.screen.availWidth}x${window.screen.availHeight}`,
    dpr: window.devicePixelRatio || 1,
    colorDepth: window.screen.colorDepth || 24,
    orientation: window.screen.orientation?.type ?? 'unknown',
    colorScheme: matchMediaBool('(prefers-color-scheme: dark)') ? 'dark' : 'light',
    reducedMotion: matchMediaBool('(prefers-reduced-motion: reduce)'),
    pointerType,
    colorGamut,
    hdrSupport: matchMediaBool('(dynamic-range: high)'),
    displayMode,
    platform: uaValues?.platform || nav.userAgentData?.platform || nav.platform || 'unknown',
    userAgent: nav.userAgent || 'unknown',
    deviceModel: uaValues?.model && uaValues.model.trim().length > 0 ? uaValues.model.trim() : null,
    platformVersion:
      uaValues?.platformVersion && uaValues.platformVersion.trim().length > 0
        ? uaValues.platformVersion.trim()
        : null,
    architecture:
      uaValues?.architecture && uaValues.architecture.trim().length > 0
        ? uaValues.architecture.trim()
        : null,
    bitness:
      uaValues?.bitness && uaValues.bitness.trim().length > 0 ? uaValues.bitness.trim() : null,
    brands: brandsStr.length > 0 ? brandsStr : null,
    isMobileHint: typeof nav.userAgentData?.mobile === 'boolean' ? nav.userAgentData.mobile : null,
    cpuCores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    memoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    gpuVendor: gl.gpuVendor,
    gpuRenderer: gl.gpuRenderer,
    maxTextureSize: gl.maxTextureSize,
    batteryLevelPct: battery ? Math.round(battery.level * 100) : null,
    batteryCharging: battery ? battery.charging : null,
    networkType:
      [conn?.type, conn?.effectiveType].filter((v): v is string => Boolean(v)).join(' / ') || null,
    downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
    saveData: typeof conn?.saveData === 'boolean' ? conn.saveData : null,
    online: nav.onLine,
    storageUsageMb: storage.usageMb,
    storageQuotaGb: storage.quotaGb,
    cookiesEnabled: nav.cookieEnabled,
    webdriver: Boolean(nav.webdriver),
    historyLength: window.history.length,
    ip: ipGeo.ip,
    city: ipGeo.city,
    region: ipGeo.region,
    country: ipGeo.country,
    isp: ipGeo.isp,
  };
}
