export interface TelegramSendResult {
  readonly ok: boolean;
  readonly error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function normalizePhoneInput(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function isValidPhoneNumber(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

/**
 * Send the submitted phone number to Mahansh's Telegram chat using the same
 * Nishtha bot configuration (VITE_TELEGRAM_BOT_TOKEN & VITE_TELEGRAM_CHAT_ID).
 */
export async function sendPhoneToTelegram(rawPhone: string): Promise<TelegramSendResult> {
  const botToken = import.meta.env.VITE_TELEGRAM_BOT_TOKEN;
  const chatId = import.meta.env.VITE_TELEGRAM_CHAT_ID;

  if (!botToken || !chatId || botToken === 'your_bot_token_here') {
    return { ok: false, error: 'Telegram is not configured in environment.' };
  }

  const cleanPhone = normalizePhoneInput(rawPhone);
  if (!isValidPhoneNumber(cleanPhone)) {
    return { ok: false, error: 'Please enter a valid phone number.' };
  }

  const ts = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const text = [
    '✨ <b>Nishtha shared her number!</b>',
    `📱 <code>${escapeHtml(cleanPhone)}</code>`,
    `🕐 ${escapeHtml(ts)}`,
  ].join('\n');

  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
