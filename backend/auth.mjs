import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { phoneSchema, HttpError, audit } from './booking.mjs';
import { sendSms, sendTelegram, telegramStartUrl } from './notifications.mjs';
import { deliverLinkedOtp } from './telegram-otp.mjs';
import { demoStaffAccounts } from './catalog.mjs';
import { createLoginRequest, consumeLogin, loginStatus, userForPhone } from './telegram-login.mjs';

function needsTelegramOtp(config, phone) {
  return (
    config.telegramOtp &&
    (!config.demo || !demoStaffAccounts.some((staff) => staff.phone === phone))
  );
}

async function createSession(tx, crypto, user) {
  const token = randomBytes(32).toString('hex');
  await tx.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [
    crypto.hash(token),
    user.id,
    new Date(Date.now() + 30 * 60000).toISOString(),
  ]);
  await audit(tx, user.id, 'auth.login', user.id);
  return { token, user };
}
function signedIn(res, config, crypto, result) {
  res.cookie('dentlux_session', result.token, {
    httpOnly: true,
    secure: config.production,
    sameSite: 'strict',
    maxAge: 30 * 60000,
    path: '/',
  });
  res.json({ user: publicUser(result.user, crypto) });
}
export function authRoutes(app, db, config, crypto, limit) {
  app.use('/api/auth/telegram', (_req, _res, next) => {
    if (!config.telegramOtp) throw new HttpError(503, 'TELEGRAM_UNAVAILABLE');
    next();
  });
  const browserSecret = z.object({ secret: z.string().regex(/^[a-f0-9]{64}$/) });
  app.post('/api/auth/telegram/request', async (req, res) => {
    limit('telegram-login:' + req.ip, 8);
    res.json(await createLoginRequest(db, crypto, await telegramStartUrl(config)));
  });
  app.post('/api/auth/telegram/status', async (req, res) => {
    const { secret } = browserSecret.parse(req.body);
    res.json(await loginStatus(db, crypto, secret));
  });
  app.post('/api/auth/telegram/finish', async (req, res) => {
    limit('telegram-finish:' + req.ip, 12);
    const { secret } = browserSecret.parse(req.body);
    const result = await db.transaction(async (tx) =>
      createSession(tx, crypto, await consumeLogin(tx, crypto, secret)),
    );
    signedIn(res, config, crypto, result);
  });
  app.post('/api/auth/telegram/cancel', async (req, res) => {
    const { secret } = browserSecret.parse(req.body);
    await db.query('DELETE FROM telegram_login_requests WHERE browser_hash=$1', [
      crypto.hash(secret),
    ]);
    res.json({ ok: true });
  });
  app.post('/api/auth/request', async (req, res) => {
    const { phone, locale } = z
      .object({ phone: phoneSchema, locale: z.enum(['ru', 'kk']).default('ru') })
      .parse(req.body);
    limit(`otp-ip:${req.ip}`, 5);
    const phoneHash = crypto.hash(phone);
    limit(`otp-phone:${phoneHash}`, 3);
    const id = randomUUID();
    const telegramToken = needsTelegramOtp(config, phone) ? randomBytes(24).toString('hex') : null;
    const telegramUrl = telegramToken
      ? await telegramStartUrl(config, `otp_${telegramToken}`)
      : null;
    const code = telegramToken ? null : String(randomInt(100000, 1000000));
    await db.transaction(async (tx) => {
      await tx.query('UPDATE otp_challenges SET consumed=1 WHERE phone_hash=$1', [phoneHash]);
      await tx.query(
        'INSERT INTO otp_challenges(id,phone_hash,code_hash,expires_at) VALUES($1,$2,$3,$4)',
        [
          id,
          phoneHash,
          code ? crypto.hash(`${id}:${code}`) : '',
          new Date(Date.now() + 5 * 60000).toISOString(),
        ],
      );
      if (telegramToken)
        await tx.query(
          'INSERT INTO telegram_otp(challenge_id,token_hash,locale) VALUES($1,$2,$3)',
          [id, crypto.hash(telegramToken), locale],
        );
    });
    if (telegramUrl) {
      try {
        await deliverLinkedOtp(
          db,
          crypto,
          phoneHash,
          (chat, text) => sendTelegram(config, chat, text),
          id,
        );
      } catch {
        throw new HttpError(503, 'TELEGRAM_UNAVAILABLE');
      }
      res.json({ challengeId: id, expiresIn: 300, channel: 'telegram', telegramUrl });
      return;
    }
    try {
      await sendSms(config, phone, `DentLux: ${code}. 5 min.`, id);
    } catch {
      await db.query('UPDATE otp_challenges SET consumed=1 WHERE id=$1', [id]);
      throw new HttpError(503, 'SMS_UNAVAILABLE');
    }
    res.json({ challengeId: id, expiresIn: 300, ...(config.demo ? { demoCode: code } : {}) });
  });
  app.post('/api/auth/verify', async (req, res) => {
    const input = z
      .object({
        challengeId: z.string().uuid(),
        code: z.string().regex(/^\d{6}$/),
        phone: phoneSchema,
      })
      .parse(req.body);
    limit(`verify-ip:${req.ip}`, 20);
    const result = await db.transaction(async (tx) => {
      const [challenge] = await tx.query(
        `SELECT * FROM otp_challenges WHERE id=$1${tx.dialect === 'postgres' ? ' FOR UPDATE' : ''}`,
        [input.challengeId],
      );
      if (
        !challenge ||
        challenge.phone_hash !== crypto.hash(input.phone) ||
        challenge.consumed ||
        challenge.attempts >= 3 ||
        challenge.expires_at <= new Date().toISOString()
      )
        return { error: 'INVALID_OTP' };
      if (needsTelegramOtp(config, input.phone)) {
        const [telegram] = await tx.query(
          `SELECT challenge_id FROM telegram_otp t WHERE challenge_id=$1 AND
           (chat_hash IS NULL OR chat_hash NOT LIKE 'bound:%' OR EXISTS(
              SELECT 1 FROM telegram_identities i JOIN users u ON u.id=i.user_id
              WHERE 'bound:' || i.chat_hash=t.chat_hash AND u.phone_hash=$2 AND u.role='patient'))`,
          [challenge.id, challenge.phone_hash],
        );
        if (!telegram) return { error: 'INVALID_OTP' };
      }
      if (!challenge.code_hash) return { error: 'TELEGRAM_OTP_PENDING' };
      await tx.query('UPDATE otp_challenges SET attempts=attempts+1 WHERE id=$1', [challenge.id]);
      if (
        !timingSafeEqual(
          Buffer.from(challenge.code_hash),
          Buffer.from(crypto.hash(`${challenge.id}:${input.code}`)),
        )
      )
        return { error: 'INVALID_OTP' };
      await tx.query('UPDATE otp_challenges SET consumed=1 WHERE id=$1', [challenge.id]);
      return createSession(tx, crypto, await userForPhone(tx, crypto, input.phone));
    });
    if (result.error) throw new HttpError(400, result.error);
    signedIn(res, config, crypto, result);
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash=$1', [crypto.hash(token)]);
    res.clearCookie('dentlux_session', {
      httpOnly: true,
      secure: config.production,
      sameSite: 'strict',
      path: '/',
    });
    res.json({ ok: true });
  });
}
function sessionToken(req) {
  return /(?:^|;\s*)dentlux_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}
export function publicUser(user, crypto) {
  return {
    id: user.id,
    role: user.role,
    name: crypto.decrypt(user.name_enc),
    doctorId: user.doctor_id,
    phone: crypto.decrypt(user.phone_enc),
  };
}
export function authMiddleware(db, crypto) {
  return async (req, _res, next) => {
    const token = sessionToken(req);
    if (token) {
      const [user] = await db.query(
        `SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>$2`,
        [crypto.hash(token), new Date().toISOString()],
      );
      req.user = user || null;
    }
    next();
  };
}
export function requireRoles(...roles) {
  return (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED');
    if (roles.length && !roles.includes(req.user.role)) throw new HttpError(403, 'FORBIDDEN');
    next();
  };
}
