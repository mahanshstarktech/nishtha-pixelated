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

export function formatTelemetryMessage(
  event: TelemetryEventType,
  ctx: TelemetryContext = {},
): string {
  const ts = escapeHtml(currentISTTimestamp());
  const vp = ctx.viewport ? ` · ${escapeHtml(ctx.viewport)}` : '';
  const phase = ctx.fromPhase ? ` (from ${escapeHtml(ctx.fromPhase)})` : '';

  switch (event) {
    case 'opened':
      return `👀 <b>Nishtha opened the website</b>${vp}\n🕐 ${ts}`;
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
