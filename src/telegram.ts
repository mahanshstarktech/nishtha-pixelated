import type { DeviceSnapshot } from './deviceTelemetry.ts';

export interface TelegramSendResult {
  readonly ok: boolean;
  readonly error?: string;
}

export type TelemetryEventType =
  | 'opened'
  | 'animation-completed'
  | 'answer-yes'
  | 'answer-no'
  | 'answer-reconsider-yes'
  | 'replayed';

export interface TelemetryContext {
  readonly viewport?: string;
  readonly fromPhase?: string;
  readonly device?: DeviceSnapshot;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function currentISTTimestamp(): string {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
}

export function normalizePhoneInput(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function isValidPhoneNumber(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

export function formatDeviceReport(d: DeviceSnapshot): string {
  const e = escapeHtml;
  const lines: string[] = [];

  const osParts = [
    d.deviceModel ? `Model: <b>${e(d.deviceModel)}</b>` : null,
    `OS: ${e(d.platform)}${d.platformVersion ? ` ${e(d.platformVersion)}` : ''}`,
    d.architecture ? `Arch: ${e(d.architecture)}${d.bitness ? ` (${e(d.bitness)}-bit)` : ''}` : null,
  ].filter((x): x is string => x !== null);
  lines.push(`📱 <b>Device:</b> ${osParts.join(' · ')}`);

  const hwParts = [
    d.cpuCores !== null ? `${d.cpuCores} cores` : null,
    d.memoryGb !== null ? `${d.memoryGb} GB RAM` : null,
    `Touch pts: ${d.maxTouchPoints}`,
    d.isMobileHint !== null ? `Mobile: ${d.isMobileHint ? 'yes' : 'no'}` : null,
  ].filter((x): x is string => x !== null);
  lines.push(`⚙️ <b>Hardware:</b> ${e(hwParts.join(' · '))}`);

  if (d.gpuRenderer || d.gpuVendor) {
    const gpu = [d.gpuVendor, d.gpuRenderer].filter((x): x is string => Boolean(x)).join(' — ');
    const tex = d.maxTextureSize ? ` (maxTex ${d.maxTextureSize})` : '';
    lines.push(`🎨 <b>GPU:</b> ${e(gpu)}${e(tex)}`);
  }

  lines.push(
    `🖥 <b>Display:</b> Viewport ${e(d.viewportCss)} · Screen ${e(d.screenCss)} (Avail ${e(d.availScreenCss)}) · ${d.dpr}x DPR · ${d.colorDepth}-bit · ${e(d.colorGamut)}${d.hdrSupport ? ' HDR' : ''} · ${e(d.orientation)} · ${e(d.colorScheme)} · ${e(d.pointerType)}`,
  );

  if (d.batteryLevelPct !== null) {
    lines.push(
      `🔋 <b>Battery:</b> ${d.batteryLevelPct}% (${d.batteryCharging ? 'Charging' : 'Discharging'})`,
    );
  }

  const netParts = [
    d.ip ? `IP: <code>${e(d.ip)}</code>` : null,
    [d.city, d.region, d.country].filter((x): x is string => Boolean(x)).join(', ') || null,
    d.isp ? `ISP: ${e(d.isp)}` : null,
    d.networkType ? `Conn: ${e(d.networkType)}` : null,
    d.downlinkMbps !== null ? `${d.downlinkMbps} Mbps` : null,
    d.rttMs !== null ? `${d.rttMs} ms RTT` : null,
    d.saveData ? 'DataSaver ON' : null,
  ].filter((x): x is string => x !== null);
  if (netParts.length > 0) {
    lines.push(`🌐 <b>Network & Geo:</b> ${netParts.join(' · ')}`);
  }

  const locParts = [
    `TZ: ${e(d.timezone)} (UTC${d.utcOffsetMin >= 0 ? '+' : ''}${(d.utcOffsetMin / 60).toFixed(1).replace(/\.0$/, '')})`,
    `Local: ${e(d.localTime)}`,
    `Langs: ${e(d.languages.join(', '))}`,
  ];
  lines.push(`🌍 <b>Locale:</b> ${locParts.join(' · ')}`);

  const storageStr =
    d.storageQuotaGb !== null
      ? `Storage: ${d.storageUsageMb ?? 0} MB / ${d.storageQuotaGb} GB`
      : null;
  const browserParts = [
    d.brands ? `Browser: ${e(d.brands)}` : null,
    `Mode: ${e(d.displayMode)}`,
    `ReducedMotion: ${d.reducedMotion ? 'yes' : 'no'}`,
    `Cookies: ${d.cookiesEnabled ? 'on' : 'off'}`,
    `History: ${d.historyLength}`,
    storageStr ? e(storageStr) : null,
    d.webdriver ? '⚠️ WebDriver' : null,
  ].filter((x): x is string => x !== null);
  lines.push(`🧭 <b>Browser:</b> ${browserParts.join(' · ')}`);

  lines.push(`🔗 <b>Referrer:</b> ${e(d.referrer)}`);
  lines.push(`📍 <b>URL:</b> <code>${e(d.url)}</code>`);
  lines.push(`🪪 <b>UA:</b> <code>${e(d.userAgent)}</code>`);

  return lines.join('\n');
}

export function formatTelemetryMessage(
  event: TelemetryEventType,
  ctx: TelemetryContext = {},
): string {
  const ts = escapeHtml(currentISTTimestamp());
  const vp = ctx.viewport ? ` · ${escapeHtml(ctx.viewport)}` : '';
  const phase = ctx.fromPhase ? ` (from ${escapeHtml(ctx.fromPhase)})` : '';

  switch (event) {
    case 'opened': {
      const visitTag = ctx.device ? ` · Visit #${ctx.device.visitCount}` : '';
      const header = `👀 <b>Someone opened the website</b>${visitTag}\n🕐 ${ts} IST`;
      if (!ctx.device) {
        return `${header}${vp}`;
      }
      const report = `${header}\n\n${formatDeviceReport(ctx.device)}`;
      return report.length > 4000 ? `${report.slice(0, 3990)}…` : report;
    }
    case 'animation-completed':
      return `✨ <b>Animation completed</b> — question shown${vp}\n🕐 ${ts}`;
    case 'answer-yes':
      return `💛 <b>She clicked "Yes"!</b>\n🕐 ${ts}`;
    case 'answer-no':
      return `🌙 <b>She clicked "Not now"</b>\n🕐 ${ts}`;
    case 'answer-reconsider-yes':
      return `💫 <b>She clicked "Wait, yes"!</b>\n🕐 ${ts}`;
    case 'replayed':
      return `🔁 <b>She replayed the animation</b>${phase}\n🕐 ${ts}`;
  }
}

async function postTelegramMessage(text: string): Promise<TelegramSendResult> {
  const botToken = import.meta.env.VITE_TELEGRAM_BOT_TOKEN;
  const chatId = import.meta.env.VITE_TELEGRAM_CHAT_ID;

  if (!botToken || !chatId || botToken === 'your_bot_token_here') {
    return { ok: false, error: 'Telegram is not configured in environment.' };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      return { ok: false, error: `Telegram returned status ${response.status}` };
    }

    const data: unknown = await response.json();
    if (
      typeof data === 'object' &&
      data !== null &&
      'ok' in data &&
      data.ok === true
    ) {
      return { ok: true };
    }

    return { ok: false, error: 'Telegram rejected the message.' };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending to Telegram.',
    };
  }
}

/**
 * Fire-and-forget silent Telegram notification with zero UI side effects or console noise.
 */
export function notifyTelegramEvent(
  event: TelemetryEventType,
  ctx: TelemetryContext = {},
): void {
  const text = formatTelemetryMessage(event, ctx);
  void postTelegramMessage(text);
}

/**
 * Send the submitted phone number to Mahansh's Telegram chat using the same
 * Nishtha bot configuration (VITE_TELEGRAM_BOT_TOKEN & VITE_TELEGRAM_CHAT_ID).
 */
export async function sendPhoneToTelegram(rawPhone: string): Promise<TelegramSendResult> {
  const cleanPhone = normalizePhoneInput(rawPhone);
  if (!isValidPhoneNumber(cleanPhone)) {
    return { ok: false, error: 'Please enter a valid phone number.' };
  }

  const ts = escapeHtml(currentISTTimestamp());
  const text = [
    '✨ <b>Nishtha shared her number!</b>',
    `📱 <code>${escapeHtml(cleanPhone)}</code>`,
    `🕐 ${ts}`,
  ].join('\n');

  return postTelegramMessage(text);
}
