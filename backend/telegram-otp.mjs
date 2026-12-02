import { randomInt } from 'node:crypto';
import { ownTelegramPhone } from './telegram-login.mjs';

const text = {
  ru: {
    expired: 'Ссылка больше не действует. Запросите новый код на сайте DentLux.',
    prompt: 'Чтобы получить код DentLux, поделитесь номером своего аккаунта Telegram.',
    share: 'Поделиться номером',
    mismatch: 'Отправьте свой контакт с тем же номером, который ввели на сайте DentLux.',
    code: 'Код подтверждения DentLux',
    use: 'Введите код на сайте. Никому его не сообщайте.',
  },
  kk: {
    expired: 'Сілтеменің мерзімі бітті. DentLux сайтынан жаңа код сұраңыз.',
    prompt: 'DentLux кодын алу үшін Telegram аккаунтыңыздың нөмірін жіберіңіз.',
    share: 'Нөмірмен бөлісу',
    mismatch: 'DentLux сайтына енгізген нөмірі бар өз контактіңізді жіберіңіз.',
    code: 'DentLux растау коды',
    use: 'Кодты сайтқа енгізіңіз. Оны ешкімге айтпаңыз.',
  },
};

export async function deliverLinkedOtp(db, crypto, phoneHash, send, challengeId = null) {
  const [pending] = await db.query(
    `SELECT c.id,t.locale,i.chat_id_enc,i.chat_hash FROM otp_challenges c
     JOIN telegram_otp t ON t.challenge_id=c.id
     JOIN users u ON u.phone_hash=c.phone_hash AND u.role='patient'
     JOIN telegram_identities i ON i.user_id=u.id
     WHERE c.phone_hash=$1 AND c.consumed=0 AND c.code_hash='' AND c.expires_at>$2
       AND (CAST($3 AS TEXT) IS NULL OR c.id=$3)
     ORDER BY c.expires_at DESC LIMIT 1`,
    [phoneHash, new Date().toISOString(), challengeId],
  );
  if (!pending) return;
  const chatId = crypto.decrypt(pending.chat_id_enc);
  const code = String(randomInt(100000, 1000000));
  const hash = crypto.hash(pending.id + ':' + code);
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx.query(
      `UPDATE otp_challenges SET code_hash=$2
      WHERE id=$1 AND consumed=0 AND code_hash='' AND expires_at>$3 AND EXISTS(
        SELECT 1 FROM telegram_identities i JOIN users u ON u.id=i.user_id
        WHERE i.chat_hash=$4 AND u.phone_hash=$5 AND u.role='patient') RETURNING id`,
      [pending.id, hash, new Date().toISOString(), pending.chat_hash, phoneHash],
    );
    if (!rows.length) return false;
    await tx.query('UPDATE telegram_otp SET chat_hash=$2 WHERE challenge_id=$1', [
      pending.id,
      'bound:' + pending.chat_hash,
    ]);
    return true;
  });
  if (!claimed) return;
  const copy = text[pending.locale];
  try {
    await send(chatId, copy.code + ': ' + code + '\n' + copy.use);
  } catch (error) {
    await db.query('UPDATE otp_challenges SET consumed=1 WHERE id=$1 AND code_hash=$2', [
      pending.id,
      hash,
    ]);
    throw error;
  }
}

export async function handleTelegramOtp(db, crypto, message, send) {
  const chatId = message?.chat?.id;
  if (
    message?.chat?.type !== 'private' ||
    message.from?.id !== chatId ||
    !Number.isSafeInteger(chatId)
  )
    return false;

  const token = /^\/start\s+otp_([a-f0-9]{48})$/.exec(message.text?.trim() || '')?.[1];
  if (!token && !message.contact) return false;
  const chatHash = crypto.hash(`telegram-otp:${chatId}`);
  const now = new Date().toISOString();
  const language = message.from.language_code?.startsWith('kk') ? 'kk' : 'ru';

  if (token) {
    const [pending] = await db.query(
      `UPDATE telegram_otp SET chat_hash=$2,opened_at=$3 WHERE token_hash=$1
       AND (chat_hash IS NULL OR chat_hash=$2)
       AND EXISTS (SELECT 1 FROM otp_challenges WHERE id=challenge_id
                   AND consumed=0 AND code_hash='' AND expires_at>$3)
       RETURNING locale`,
      [crypto.hash(token), chatHash, now],
    );
    if (!pending) await send(chatId, text[language].expired, { remove_keyboard: true });
    else {
      const copy = text[pending.locale];
      await send(chatId, copy.prompt, {
        keyboard: [[{ text: copy.share, request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      });
    }
    return true;
  }

  const [pending] = await db.query(
    `SELECT c.id,c.phone_hash,t.locale FROM telegram_otp t
     JOIN otp_challenges c ON c.id=t.challenge_id
     WHERE t.chat_hash=$1 AND c.consumed=0 AND c.code_hash='' AND c.expires_at>$2
     ORDER BY t.opened_at DESC,c.expires_at DESC LIMIT 1`,
    [chatHash, now],
  );
  if (!pending) {
    await send(chatId, text[language].expired, { remove_keyboard: true });
    return true;
  }

  const copy = text[pending.locale];
  const phone = ownTelegramPhone(message);
  if (!phone || crypto.hash(phone) !== pending.phone_hash) {
    await send(chatId, copy.mismatch);
    return true;
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = crypto.hash(`${pending.id}:${code}`);
  const [claimed] = await db.query(
    `UPDATE otp_challenges SET code_hash=$2 WHERE id=$1 AND code_hash=''
     AND consumed=0 AND expires_at>$3 RETURNING id`,
    [pending.id, codeHash, new Date().toISOString()],
  );
  if (!claimed) return true;
  try {
    await send(chatId, `${copy.code}: ${code}\n${copy.use}`, { remove_keyboard: true });
  } catch (error) {
    await db.query(
      "UPDATE otp_challenges SET code_hash='' WHERE id=$1 AND code_hash=$2 AND consumed=0",
      [pending.id, codeHash],
    );
    throw error;
  }
  return true;
}
