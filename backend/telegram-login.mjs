import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { audit, HttpError, phoneSchema } from './booking.mjs';

const expires = () => new Date(Date.now() + 300000).toISOString();
const now = () => new Date().toISOString();
export const telegramChatHash = (crypto, id) => crypto.hash('telegram-identity:' + id);

export async function userForPhone(tx, crypto, phone) {
  const hash = crypto.hash(phone);
  await tx.query(
    `INSERT INTO users(id,phone_hash,phone_enc,name_enc,role,created_at) VALUES($1,$2,$3,$4,'patient',$5)
     ON CONFLICT(phone_hash) DO NOTHING`,
    [randomUUID(), hash, crypto.encrypt(phone), crypto.encrypt('Пациент'), now()],
  );
  const [user] = await tx.query('SELECT * FROM users WHERE phone_hash=$1', [hash]);
  return user;
}

export async function identityForChat(tx, hash) {
  const [user] = await tx.query(
    "SELECT u.* FROM telegram_identities i JOIN users u ON u.id=i.user_id WHERE i.chat_hash=$1 AND u.role='patient'",
    [hash],
  );
  return user;
}

export function ownTelegramPhone(message) {
  const id = message?.chat?.id;
  const raw = message?.contact?.phone_number;
  if (
    message?.chat?.type !== 'private' ||
    !Number.isSafeInteger(id) ||
    id !== message.from?.id ||
    id !== message.contact?.user_id ||
    message.forward_origin ||
    typeof raw !== 'string'
  )
    return null;
  const phone = phoneSchema.safeParse(raw.startsWith('+') ? raw : '+' + raw);
  return phone.success ? phone.data : null;
}

export async function bindIdentity(tx, crypto, hash, phone, chatId) {
  const user = await userForPhone(tx, crypto, phone);
  if (user.role !== 'patient') return null;
  await tx.query(
    'INSERT INTO telegram_identities(chat_hash,user_id,chat_id_enc) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [hash, user.id, crypto.encrypt(chatId)],
  );
  const bound = await identityForChat(tx, hash);
  return bound?.id === user.id ? bound : null;
}

export async function createLoginRequest(db, crypto, botUrl) {
  const id = randomBytes(16).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const pairing = String(randomInt(100000000, 1000000000));
  const expiresAt = expires();
  await db.query(
    'INSERT INTO telegram_login_requests(id,browser_hash,pairing_hash,expires_at) VALUES($1,$2,$3,$4)',
    [id, crypto.hash(secret), crypto.hash('pair:' + pairing), expiresAt],
  );
  return {
    secret,
    pairing,
    match: id.slice(-4).toUpperCase(),
    expiresAt,
    url: botUrl + '?start=login_' + id,
  };
}

export async function claimLogin(db, crypto, hash, { id, pairing }) {
  const field = id ? 'id' : 'pairing_hash';
  const [request] = await db.query(
    `UPDATE telegram_login_requests SET chat_hash=$2 WHERE ${field}=$1 AND expires_at>$3
     AND approved_by IS NULL AND (chat_hash IS NULL OR chat_hash=$2) RETURNING id`,
    [id || crypto.hash('pair:' + pairing), hash, now()],
  );
  return request?.id;
}

export async function approveLogin(db, hash, id) {
  const [approved] = await db.query(
    `UPDATE telegram_login_requests SET approved_by=(
      SELECT i.user_id FROM telegram_identities i JOIN users u ON u.id=i.user_id
      WHERE i.chat_hash=$2 AND u.role='patient')
     WHERE id=$1 AND chat_hash=$2 AND expires_at>$3 AND approved_by IS NULL RETURNING approved_by`,
    [id, hash, now()],
  );
  return Boolean(approved?.approved_by);
}

export async function loginStatus(db, crypto, secret) {
  const [request] = await db.query(
    `SELECT r.approved_by, u.phone_enc FROM telegram_login_requests r
     LEFT JOIN users u ON u.id=r.approved_by AND u.role='patient'
     WHERE browser_hash=$1 AND expires_at>$2`,
    [crypto.hash(secret), now()],
  );
  if (!request) throw new HttpError(410, 'TELEGRAM_LOGIN_EXPIRED');
  return request.phone_enc
    ? { status: 'approved', lastFour: crypto.decrypt(request.phone_enc).slice(-4) }
    : { status: 'pending' };
}

export async function consumeLogin(tx, crypto, secret) {
  const [request] = await tx.query(
    `DELETE FROM telegram_login_requests WHERE browser_hash=$1 AND expires_at>$2 AND approved_by IS NOT NULL
     AND EXISTS(SELECT 1 FROM telegram_identities i JOIN users u ON u.id=i.user_id
       WHERE i.chat_hash=telegram_login_requests.chat_hash AND i.user_id=approved_by AND u.role='patient')
     RETURNING approved_by`,
    [crypto.hash(secret), now()],
  );
  if (!request) throw new HttpError(410, 'TELEGRAM_LOGIN_EXPIRED');
  const [user] = await tx.query("SELECT * FROM users WHERE id=$1 AND role='patient'", [
    request.approved_by,
  ]);
  if (!user) throw new HttpError(410, 'TELEGRAM_LOGIN_EXPIRED');
  return user;
}

export async function forgetIdentity(tx, userId) {
  await tx.query('DELETE FROM telegram_dialogs WHERE user_id=$1', [userId]);
  const [identity] = await tx.query(
    'DELETE FROM telegram_identities WHERE user_id=$1 RETURNING chat_hash',
    [userId],
  );
  if (identity) {
    await tx.query('DELETE FROM telegram_login_requests WHERE chat_hash=$1', [identity.chat_hash]);
    await tx.query('DELETE FROM telegram_contact_prompts WHERE chat_hash=$1', [identity.chat_hash]);
    await audit(tx, userId, 'telegram.identity_removed', userId);
  }
}
