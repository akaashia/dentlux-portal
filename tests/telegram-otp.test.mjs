import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../backend/config.mjs';
import { startWorkers } from '../backend/notifications.mjs';
import { fixture } from './helpers.mjs';

test('patient OTP goes to the matching private Telegram contact and works once', async (t) => {
  const f = await fixture();
  t.after(f.close);
  const phone = '+77005550123';
  const requestCode = (phone, locale = 'ru') =>
    f.request('/auth/request', { method: 'POST', body: { phone, locale } });
  const verify = (challengeId, code) =>
    f.request('/auth/verify', { method: 'POST', body: { phone, challengeId, code } });
  const stale = await requestCode(phone);
  const env = {
    DATA_DIR: f.config.dataDir,
    TELEGRAM_BOT_TOKEN: '12345:test-token',
    TELEGRAM_LIVE_IN_DEMO: 'true',
  };
  Object.assign(f.config, {
    telegramOtp: loadConfig(env).telegramOtp,
    telegramToken: env.TELEGRAM_BOT_TOKEN,
  });
  assert.equal(loadConfig({ ...env, TELEGRAM_OTP_ENABLED: 'false' }).telegramOtp, false);
  assert.equal((await verify(stale.body.challengeId, stale.body.demoCode)).status, 400);
  assert.equal((await f.request('/catalog')).body.telegramOtp, true);

  const messages = [];
  const updates = [];
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!url.startsWith('https://api.telegram.org/')) return fetchLocal(url, options);
    if (url.endsWith('/getMe'))
      return Response.json({ ok: true, result: { is_bot: true, username: 'DentLuxExampleBot' } });
    if (url.endsWith('/getUpdates')) return Response.json({ ok: true, result: updates.splice(0) });
    if (url.endsWith('/setMyCommands') || url.endsWith('/setChatMenuButton'))
      return Response.json({ ok: true, result: true });
    assert.ok(url.endsWith('/sendMessage'));
    messages.push(JSON.parse(options.body));
    return Response.json({ ok: true, result: { message_id: messages.length } });
  });

  const challenge = await requestCode(phone, 'kk');
  assert.equal(challenge.status, 200);
  assert.equal(challenge.body.channel, 'telegram');
  assert.equal('demoCode' in challenge.body, false);
  const link = new URL(challenge.body.telegramUrl);
  assert.equal(link.hostname, 't.me');
  assert.match(link.searchParams.get('start'), /^otp_[a-f0-9]{48}$/);
  const seePending = await verify(challenge.body.challengeId, '123456');
  assert.deepEqual(seePending.body, { error: 'TELEGRAM_OTP_PENDING' });
  const [pending] = await f.db.query('SELECT attempts FROM otp_challenges WHERE id=$1', [
    challenge.body.challengeId,
  ]);
  assert.equal(pending.attempts, 0);

  const ownContact = { phone_number: phone.slice(1), user_id: 123 };
  const ownChat = { chat: { id: 123, type: 'private' }, from: { id: 123 } };
  const start = `/start ${link.searchParams.get('start')}`;
  updates.push(
    {
      update_id: 1,
      message: { chat: { id: -100, type: 'group' }, from: { id: 123 }, text: start },
    },
    { update_id: 2, message: { ...ownChat, text: start } },
    {
      update_id: 3,
      message: { chat: { id: 789, type: 'private' }, from: { id: 789 }, text: start },
    },
    { update_id: 4, message: { ...ownChat, contact: { ...ownContact, user_id: 789 } } },
    {
      update_id: 5,
      message: { ...ownChat, contact: { ...ownContact, phone_number: '+77005550000' } },
    },
    {
      update_id: 6,
      message: { ...ownChat, contact: ownContact, forward_origin: { type: 'user' } },
    },
    { update_id: 7, message: { ...ownChat, contact: ownContact } },
    { update_id: 8, message: { ...ownChat, contact: ownContact } },
  );
  const stop = startWorkers(f.db, f.config, f.crypto);
  await stop();

  assert.equal(messages[0].reply_markup.keyboard[0][0].request_contact, true);
  assert.equal(messages[0].reply_markup.keyboard[0][0].text, 'Нөмірмен бөлісу');
  const deliveries = messages.filter((message) => /DentLux растау коды: \d{6}/.test(message.text));
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].chat_id, 123);
  assert.equal(deliveries[0].reply_markup.is_persistent, true);
  const code = deliveries[0].text.match(/\b\d{6}\b/)[0];
  assert.equal((await verify(challenge.body.challengeId, code)).body.user.role, 'patient');
  assert.equal((await verify(challenge.body.challengeId, code)).status, 400);

  const localStaff = await requestCode('+77000000001');
  assert.match(localStaff.body.demoCode, /^\d{6}$/);
  assert.equal('telegramUrl' in localStaff.body, false);
});
