import { notice } from './telegram-visits.mjs';
import { randomBytes } from 'node:crypto';
import { audit, HttpError } from './booking.mjs';
import { handleTelegramOtp } from './telegram-otp.mjs';
import { botCommands, handleBotMenu, mainKeyboard } from './telegram-menu.mjs';
import { telegramChatHash } from './telegram-login.mjs';
import { enableTelegram } from './telegram-preferences.mjs';
import { createLimiter } from './rate-limit.mjs';

const telegramMessages = {
  ru: {
    linked: 'Уведомления DentLux подключены.',
    expired: 'Ссылка устарела. Откройте новую ссылку на сайте DentLux.',
  },
  kk: {
    linked: 'DentLux хабарламалары қосылды.',
    expired: 'Сілтеменің мерзімі бітті. DentLux сайтында жаңа сілтеме алыңыз.',
  },
};

export async function sendSms(config, phone, text, idempotencyKey) {
  if (config.demo) return 'demo';
  const response = await fetch(config.smsUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.smsToken}`,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ to: phone, text, idempotencyKey }),
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) throw new Error(`SMS_HTTP_${response.status}`);
  return 'sent';
}
async function telegramRequest(config, method, payload = {}) {
  const response = await fetch(`https://api.telegram.org/bot${config.telegramToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw Object.assign(new Error('TELEGRAM_UNAVAILABLE'), { telegramStatus: response.status });
  const data = await response.json();
  if (!data?.ok) throw new Error('TELEGRAM_UNAVAILABLE');
  return data.result;
}

export function sendTelegram(config, chatId, text, replyMarkup) {
  return telegramRequest(config, 'sendMessage', {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}
export async function telegramStartUrl(config, payload) {
  try {
    const bot = await telegramRequest(config, 'getMe');
    if (!bot?.is_bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot.username || ''))
      throw new Error('Invalid bot username');
    return `https://t.me/${bot.username}` + (payload ? `?start=${payload}` : '');
  } catch {
    throw new HttpError(503, 'TELEGRAM_UNAVAILABLE');
  }
}
export async function processOutbox(db, config, crypto, now = new Date()) {
  const candidates = await db.query(
    `SELECT id FROM notifications WHERE
    (status='pending' AND due_at<=$1) OR (status='sending' AND lease_until<$1) ORDER BY due_at LIMIT 50`,
    [now.toISOString()],
  );
  for (const candidate of candidates) {
    const [notification] = await db.query(
      `UPDATE notifications SET status='sending', lease_until=$2 WHERE id=$1 AND
      ((status='pending' AND due_at<=$3) OR (status='sending' AND lease_until<$3)) RETURNING *`,
      [candidate.id, new Date(+now + 30000).toISOString(), now.toISOString()],
    );
    if (!notification) continue;
    const [booking] = await db.query('SELECT * FROM bookings WHERE id=$1', [
      notification.booking_id,
    ]);
    const kind = notification.kind.split(':')[0];
    if (
      !booking?.notify ||
      booking.status !== (kind === 'cancelled' ? 'cancelled' : 'scheduled') ||
      (kind !== 'cancelled' && Date.parse(booking.date + 'T' + booking.time + ':00+05:00') <= +now)
    ) {
      await db.query("UPDATE notifications SET status='cancelled',lease_until=NULL WHERE id=$1", [
        notification.id,
      ]);
      continue;
    }
    try {
      const text = `DentLux: ${booking.date} ${booking.time} (UTC+5). ${config.publicUrl}`;
      let status = 'demo';
      if (notification.channel === 'sms')
        status = await sendSms(config, crypto.decrypt(booking.phone_enc), text, notification.id);
      else if (config.telegramToken) {
        const [link] = await db.query(
          'SELECT l.chat_id_enc,p.locale FROM telegram_links l LEFT JOIN patient_profiles p ON p.user_id=l.user_id WHERE l.user_id=$1',
          [booking.patient_id],
        );
        if (!link) throw new Error('TELEGRAM_UNLINKED');
        const message = notice(booking, link.locale || 'ru', kind);
        await sendTelegram(
          config,
          crypto.decrypt(link.chat_id_enc),
          message.text,
          message.reply_markup,
        );
        status = 'sent';
      } else if (!config.demo) throw new Error('TELEGRAM_UNAVAILABLE');
      await db.query(
        'UPDATE notifications SET status=$2,attempts=attempts+1,sent_at=$3,lease_until=NULL,last_error=NULL WHERE id=$1',
        [notification.id, status, new Date().toISOString()],
      );
    } catch (error) {
      const attempts = notification.attempts + 1;
      // Keep provider responses and personal data out of logs and error fields.
      const code = error.name === 'TimeoutError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_FAILED';
      await db.query(
        'UPDATE notifications SET status=$2,attempts=$3,last_error=$4,due_at=$5,lease_until=NULL WHERE id=$1',
        [
          notification.id,
          attempts >= 3 ? 'failed' : 'pending',
          attempts,
          code,
          new Date(+now + attempts * 60000).toISOString(),
        ],
      );
      if (attempts >= 3)
        await audit(db, 'system', 'notification.failed', notification.id, {
          channel: notification.channel,
        });
    }
  }
}
export async function createTelegramLink(db, config, crypto, userId) {
  if (!config.telegramToken) return { available: false };
  const token = randomBytes(24).toString('hex');
  const url = await telegramStartUrl(config, token);
  await db.query('INSERT INTO telegram_tokens(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [
    crypto.hash(token),
    userId,
    new Date(Date.now() + 5 * 60000).toISOString(),
  ]);
  return { available: true, url };
}
export async function linkTelegramAccount(db, crypto, rawToken, chatId) {
  return db.transaction(async (tx) => {
    const [token] = await tx.query(
      'DELETE FROM telegram_tokens WHERE token_hash=$1 AND expires_at>$2 RETURNING *',
      [crypto.hash(rawToken), new Date().toISOString()],
    );
    if (!token) return false;
    await enableTelegram(tx, crypto, token.user_id, chatId);
    return true;
  });
}

export async function handleTelegramUpdate(db, config, crypto, update, call, limit, changed) {
  const m = update.message;
  if (m?.chat?.type === 'private' && Number.isSafeInteger(m.chat.id) && m.from?.id === m.chat.id) {
    const locale = m.from.language_code?.startsWith('kk') ? 'kk' : 'ru';
    const hash = telegramChatHash(crypto, m.chat.id);
    const legacy = /^\/start otp_[a-f0-9]{48}$/.test(m.text || '');
    if (legacy) await db.query('DELETE FROM telegram_contact_prompts WHERE chat_hash=$1', [hash]);
    if (config.telegramOtp && (legacy || m.contact)) {
      const [menuPrompt] = m.contact
        ? await db.query(
            'SELECT action FROM telegram_contact_prompts WHERE chat_hash=$1 AND expires_at>$2',
            [hash, new Date().toISOString()],
          )
        : [];
      if (
        !menuPrompt &&
        (await handleTelegramOtp(db, crypto, m, (chat_id, text, reply_markup) =>
          call('sendMessage', {
            chat_id,
            text,
            reply_markup: reply_markup?.remove_keyboard
              ? mainKeyboard(locale, config.telegramOtp)
              : reply_markup,
          }),
        ))
      )
        return;
    }
    const token = /^\/start ([a-f0-9]{48})$/.exec(m.text || '')?.[1];
    if (token) {
      const linked = await linkTelegramAccount(db, crypto, token, m.chat.id);
      const t = telegramMessages[locale];
      await call('sendMessage', {
        chat_id: m.chat.id,
        text: linked ? t.linked : t.expired,
        reply_markup: mainKeyboard(locale, config.telegramOtp),
      });
      return;
    }
  }
  await handleBotMenu(db, config, crypto, update, call, limit, changed);
}

export function startWorkers(db, config, crypto, changed) {
  let running = false,
    stopped = false,
    offset = 0;
  const limit = createLimiter();
  const call = (method, payload) => telegramRequest(config, method, payload);
  let menuConfigured = false,
    nextMenuAttempt = 0;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await processOutbox(db, config, crypto);
      await db.query('DELETE FROM telegram_dialogs WHERE expires_at<$1', [
        new Date().toISOString(),
      ]);
      await db.query('DELETE FROM sessions WHERE expires_at<$1', [new Date().toISOString()]);
      await db.query('DELETE FROM otp_challenges WHERE expires_at<$1', [
        new Date(Date.now() - 86400000).toISOString(),
      ]);
      await db.query('DELETE FROM telegram_tokens WHERE expires_at<$1', [new Date().toISOString()]);
      await db.query('DELETE FROM telegram_login_requests WHERE expires_at<$1', [
        new Date().toISOString(),
      ]);
      await db.query('DELETE FROM telegram_contact_prompts WHERE expires_at<$1', [
        new Date().toISOString(),
      ]);
      if (config.telegramToken) {
        if (!menuConfigured && Date.now() >= nextMenuAttempt) {
          nextMenuAttempt = Date.now() + 60000;
          try {
            for (const language of ['ru', 'kk'])
              await call('setMyCommands', {
                scope: { type: 'all_private_chats' },
                ...(language === 'kk' ? { language_code: 'kk' } : {}),
                commands: botCommands(language, config.telegramOtp),
              });
            await call('setChatMenuButton', { menu_button: { type: 'commands' } });
            menuConfigured = true;
          } catch {
            console.error('Telegram menu setup failed; retrying in a minute');
          }
        }
        const updates = await telegramRequest(config, 'getUpdates', {
          offset,
          timeout: 0,
          allowed_updates: ['message', 'callback_query'],
        });
        for (const update of updates) {
          try {
            await handleTelegramUpdate(db, config, crypto, update, call, limit, changed);
          } catch (error) {
            if (![400, 403].includes(error.telegramStatus)) throw error;
          }
          offset = update.update_id + 1;
        }
      }
    } catch {
      console.error('Background worker failed; retrying on next interval');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, config.telegramToken ? 3000 : 15000);
  timer.unref();
  void tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 20));
  };
}
