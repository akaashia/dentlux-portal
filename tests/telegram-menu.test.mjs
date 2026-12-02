import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, bookingBody } from './helpers.mjs';
import { handleTelegramUpdate } from '../backend/notifications.mjs';
import { createLimiter } from '../backend/rate-limit.mjs';

test('Telegram menu signs the initiating browser in once, scopes visits and separates notification consent', async (t) => {
  const f = await fixture();
  t.after(f.close);
  const patient = await f.login();
  const booking = await f.request('/bookings', {
    method: 'POST',
    cookie: patient.cookie,
    body: bookingBody(f.date),
  });
  const other = await f.login('+77001111112');
  const otherVisit = await f.request('/bookings', {
    method: 'POST',
    cookie: other.cookie,
    body: bookingBody(f.date, '11:00'),
  });
  f.config.telegramOtp = true;
  f.config.telegramToken = 'synthetic';
  const nativeFetch = globalThis.fetch;
  const direct = [];
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (String(url).endsWith('/sendMessage')) direct.push(JSON.parse(options.body));
    return String(url).startsWith('https://api.telegram.org/')
      ? Response.json({ ok: true, result: { is_bot: true, username: 'DentLuxExampleBot' } })
      : nativeFetch(url, options);
  });
  const limit = createLimiter();
  const sent = [];
  const call = async (method, body) => {
    if (method === 'sendMessage') sent.push(body);
  };
  const dispatch = async (update) => {
    const start = sent.length;
    await handleTelegramUpdate(f.db, f.config, f.crypto, update, call, limit);
    return sent.slice(start);
  };
  const chat = (id, lang = 'ru') => ({
    chat: { id, type: 'private' },
    from: { id, language_code: lang },
  });
  const say = async (text, id = 101) => (await dispatch({ message: { ...chat(id), text } })).at(-1);
  const tap = async (data, id = 101) =>
    (
      await dispatch({
        callback_query: { id: '1', data, from: { id }, message: { chat: { id, type: 'private' } } },
      })
    ).at(-1);
  const contact = async (owner, phone, id = 101) =>
    (
      await dispatch({ message: { ...chat(id), contact: { user_id: owner, phone_number: phone } } })
    ).at(-1);
  const post = (path, body = {}) => f.request('/auth/telegram/' + path, { method: 'POST', body });
  const begin = async () => (await post('request')).body;
  const menu = await say('/menu');
  assert.equal(menu.reply_markup.is_persistent, true);
  assert.ok(menu.reply_markup.keyboard.flat().includes('Мои записи'));
  const slots = await say('Свободное время');
  assert.equal(slots.reply_markup.inline_keyboard.length, 3);
  assert.match((await tap('slots:aida')).text, /UTC\+5/);
  const req = await begin();
  assert.ok(!req.url.includes(req.secret));
  assert.deepEqual((await post('status', { secret: req.secret })).body, { status: 'pending' });
  assert.equal((await post('finish', { secret: req.secret })).status, 410);
  const prompt = await say(req.pairing);
  const otpRequest = () =>
    f.request('/auth/request', { method: 'POST', body: { phone: patient.body.user.phone } });
  const firstOtp = await otpRequest();
  assert.equal(direct.length, 0);
  assert.equal(prompt.reply_markup.keyboard[0][0].request_contact, true);
  assert.match((await contact(333, patient.body.user.phone)).text, /свой контакт/);
  const review = await contact(101, patient.body.user.phone);
  const verifyOtp = (r, message) =>
    f.request('/auth/verify', {
      method: 'POST',
      body: {
        phone: patient.body.user.phone,
        challengeId: r.body.challengeId,
        code: message.text.match(/\d{6}/)[0],
      },
    });
  assert.equal(
    (
      await verifyOtp(
        firstOtp,
        sent.find((m) => m.text.includes('Код подтверждения')),
      )
    ).status,
    200,
  );
  const nextOtp = await otpRequest();
  assert.equal(direct.length, 1);
  assert.equal(String(direct[0].chat_id), '101');
  assert.equal((await verifyOtp(nextOtp, direct[0])).status, 200);
  assert.ok(review.text.includes(req.match));
  const approval = review.reply_markup.inline_keyboard[0][0].callback_data;
  await tap(approval, 202);
  assert.equal((await post('status', { secret: req.secret })).body.status, 'pending');
  await tap(approval);
  assert.deepEqual((await post('status', { secret: req.secret })).body, {
    status: 'approved',
    lastFour: patient.body.user.phone.slice(-4),
  });
  const attempts = await Promise.all([
    post('finish', { secret: req.secret }),
    post('finish', { secret: req.secret }),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 410]);
  const session = attempts.find((r) => r.status === 200);
  assert.equal(
    (await f.request('/me', { cookie: session.cookie })).body.user.id,
    patient.body.user.id,
  );
  assert.deepEqual((await f.request('/telegram/preferences', { cookie: session.cookie })).body, {
    identity: true,
    enabled: false,
  });
  const visits = await say('Мои записи');
  assert.ok(visits.text.includes(booking.body.reference));
  assert.ok(!visits.text.includes(otherVisit.body.reference));
  await tap('enable');
  assert.equal(
    (await f.request('/telegram/preferences', { cookie: session.cookie })).body.enabled,
    true,
  );
  await f.request('/telegram/preferences', {
    method: 'PUT',
    cookie: session.cookie,
    body: { enabled: false },
  });
  assert.match((await say('/settings')).text, /выключены/);
  const second = await begin();
  const opened = await say('/start ' + new URL(second.url).searchParams.get('start'));
  assert.ok(opened.text.includes(second.match));
  await tap(opened.reply_markup.inline_keyboard[0][1].callback_data);
  assert.equal((await post('status', { secret: second.secret })).status, 410);
  const third = await begin();
  const active = await say(third.pairing);
  await tap(active.reply_markup.inline_keyboard[0][0].callback_data);
  await f.request('/telegram/link', { method: 'DELETE', body: {}, cookie: session.cookie });
  assert.equal((await post('finish', { secret: third.secret })).status, 410);
  const expired = await begin();
  await f.db.query('UPDATE telegram_login_requests SET expires_at=$2 WHERE browser_hash=$1', [
    f.crypto.hash(expired.secret),
    '2000-01-01',
  ]);
  assert.equal((await post('status', { secret: expired.secret })).status, 410);
  const staff = await begin();
  await say(staff.pairing, 303);
  assert.match((await contact(303, '+77000000001', 303)).text, /Не удалось/);
  assert.equal((await post('status', { secret: staff.secret })).body.status, 'pending');
});
