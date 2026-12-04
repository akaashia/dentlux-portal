import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fixture, bookingBody } from './helpers.mjs';
import { openDatabase } from '../backend/db.mjs';
import { getProfile, editProfile } from '../backend/patient.mjs';
import { userForPhone } from '../backend/telegram-login.mjs';
import { handleTelegramUpdate, processOutbox } from '../backend/notifications.mjs';
import { createLimiter } from '../backend/rate-limit.mjs';

test('encrypted profile survives SQLite close, reopen and repeat migration', async (t) => {
  const f = await fixture();
  const config = { ...f.config, sqlitePath: join(f.config.dataDir, 'patient.sqlite') };
  const db = await openDatabase(config);
  const u = await userForPhone(db, f.crypto, '+77001111118');
  const p = await db.transaction((tx) =>
    editProfile(tx, f.crypto, u.id, {
      name: 'Алия Садыкова',
      email: 'aliya@example.test',
      birthDate: '1998-02-14',
      locale: 'kk',
    }),
  );
  const [row] = await db.query('SELECT * FROM patient_profiles WHERE user_id=$1', [u.id]);
  assert.ok(!JSON.stringify(row).includes(p.email) && !JSON.stringify(row).includes(p.birthDate));
  await db.close();
  const reopened = await openDatabase(config);
  t.after(async () => {
    await reopened.close();
    await f.close();
  });
  assert.deepEqual(await getProfile(reopened, f.crypto, u.id), p);
});

for (const url of [
  undefined,
  ...(process.env.TEST_DATABASE_URL ? [process.env.TEST_DATABASE_URL] : []),
]) {
  test(
    (url ? 'PostgreSQL' : 'SQLite') +
      ' · requests preserve appointments, recheck conflicts and allow exactly one decision',
    async (t) => {
      const f = await fixture(url);
      t.after(f.close);
      const a = await f.login(),
        b = await f.login('+77001111112'),
        staff = await f.login('+77000000001');
      const post = (who, path, body, method = 'POST') =>
        f.request(path, { cookie: who.cookie, method, body });
      const list = async () =>
        (await f.request('/patient/bookings', { cookie: a.cookie })).body.bookings;
      assert.equal(
        (await post(a, '/patient/profile', { phone: '+77001111113' }, 'PATCH')).status,
        400,
      );
      assert.equal(
        (await post(a, '/patient/profile', { birthDate: '2025-02-29' }, 'PATCH')).status,
        400,
      );
      await post(a, '/bookings', bookingBody(f.date));
      const [original] = await list();
      const path = '/patient/bookings/' + original.id + '/requests';
      const move = {
        kind: 'move',
        date: f.date,
        time: '11:00',
        expectedUpdatedAt: original.updatedAt,
      };
      assert.equal((await post(b, path, move)).status, 404);
      assert.equal((await f.request('/staff/requests', { cookie: a.cookie })).status, 403);
      const pair = await Promise.all([post(a, path, move), post(a, path, move)]);
      assert.deepEqual(pair.map((r) => r.status).sort(), [201, 409]);
      const decide = (id, decision = 'approved') =>
        post(staff, '/staff/requests/' + id + '/decision', { decision });
      const id = pair.find((r) => r.status === 201).body.id;
      assert.equal((await list())[0].time, '10:00');
      await post(b, '/bookings', bookingBody(f.date, '11:00'));
      assert.equal((await decide(id)).status, 409);
      assert.equal((await list())[0].request.status, 'pending');
      assert.equal((await decide(id, 'rejected')).status, 200);
      assert.equal((await list())[0].request.status, 'rejected');
      const second = await post(a, path, { ...move, time: '11:30' });
      const outcomes = await Promise.all([decide(second.body.id), decide(second.body.id)]);
      assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
      const [moved] = await list();
      assert.equal(moved.time, '11:30');
      assert.equal((await post(a, path, move)).status, 409);
      const cancel = await post(a, path, { kind: 'cancel', expectedUpdatedAt: moved.updatedAt });
      assert.equal((await list())[0].status, 'scheduled');
      assert.equal((await decide(cancel.body.id)).status, 200);
      assert.equal((await list())[0].status, 'cancelled');
      assert.equal((await post(b, '/bookings', bookingBody(f.date, '11:30'))).status, 201);
    },
  );
}

test('bot registration, inline booking, consent, stale taps, web sync and localized notifications', async (t) => {
  const f = await fixture();
  t.after(f.close);
  const config = { ...f.config, telegramToken: 'synthetic', telegramOtp: true };
  const from = { id: 901, language_code: 'ru' },
    chat = { id: 901, type: 'private' },
    limit = createLimiter();
  const sent = [],
    direct = [];
  const call = async (method, body) => {
    if (method !== 'answerCallbackQuery') sent.push({ ...body, method });
  };
  async function dispatch(update) {
    await handleTelegramUpdate(f.db, config, f.crypto, update, call, limit);
    return sent.at(-1);
  }
  const say = (text) => dispatch({ message: { chat, from, text } });
  const tap = (data) =>
    dispatch({ callback_query: { from, id: '1', data, message: { chat, message_id: 42 } } });
  const click = (m, label) =>
    tap(
      m.reply_markup.inline_keyboard.flat().find((b) => b.text.includes(label))?.callback_data ||
        'missing',
    );
  await say('/book');
  let m = await dispatch({
    message: { chat, from, contact: { user_id: 901, phone_number: '+77001111111' } },
  });
  assert.match(m.text, /услугу/);
  const old = m.reply_markup.inline_keyboard[0][0].callback_data;
  await f.db.query("UPDATE telegram_dialogs SET expires_at='2000-01-01'");
  assert.match((await tap(old)).text, /устарел/);
  await tap('enable');
  m = await say('/book');
  m = await click(m, 'Консультация');
  assert.equal(m.method, 'editMessageText');
  m = await click(m, 'Айда');
  m = await tap(
    m.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.endsWith(f.date))
      .callback_data,
  );
  m = await click(m, '10:00');
  assert.match(m.text, /имя/);
  m = await say('Алия Садыкова');
  m = await click(m, 'Согласен');
  const confirm = m.reply_markup.inline_keyboard[0][0].callback_data;
  m = await tap(confirm);
  assert.match(m.text, /DL-[A-F0-9]{10}/);
  assert.match((await tap(confirm)).text, /устарел/);
  const web = await f.login();
  const list = async () =>
    (await f.request('/patient/bookings', { cookie: web.cookie })).body.bookings;
  const [visit] = await list();
  assert.ok(m.text.includes(visit.reference));
  assert.equal(visit.notify, true);
  await tap('lang:kk');
  assert.match((await say('/menu')).text, /Сәлеметсіз бе, Алия/);
  const native = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, opts) => {
    if (!String(url).startsWith('https://api.telegram.org/')) return native(url, opts);
    direct.push(JSON.parse(opts.body));
    return Response.json({ ok: true, result: {} });
  });
  await processOutbox(f.db, config, f.crypto);
  assert.equal(direct.length, 0, 'bot already displayed the receipt');
  const other = await f.request('/bookings', {
    cookie: web.cookie,
    method: 'POST',
    body: bookingBody(f.date, '15:30'),
  });
  assert.equal(other.status, 201);
  assert.ok((await say('/bookings')).text.includes(other.body.reference));
  await processOutbox(f.db, config, f.crypto);
  assert.match(direct[0].text, /Жазылу расталды/);
  assert.ok(direct[0].text.includes(other.body.reference));
  assert.equal(direct[0].reply_markup.inline_keyboard[0].length, 2);
  const staff = await f.login('+77000000001');
  const decide = async (decision) => {
    const [r] = (await f.request('/staff/requests', { cookie: staff.cookie })).body.requests;
    assert.equal(
      (
        await f.request('/staff/requests/' + r.id + '/decision', {
          method: 'POST',
          cookie: staff.cookie,
          body: { decision },
        })
      ).status,
      200,
    );
    await processOutbox(f.db, config, f.crypto);
  };
  m = await tap('move:' + visit.id);
  m = await tap(
    m.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.endsWith(f.date))
      .callback_data,
  );
  m = await click(m, '11:00');
  await click(m, 'Ауыстыруды сұрау');
  await decide('approved');
  assert.match(direct.at(-1).text, /Ауыстыру мақұлданды/);
  assert.equal((await list())[0].time, '11:00');
  for (const decision of ['rejected', 'approved']) {
    m = await tap('cancel:' + visit.id);
    await click(m, 'Өтініш жіберу');
    await decide(decision);
    assert.match(
      direct.at(-1).text,
      decision === 'approved' ? /Жазылу тоқтатылды/ : /қабылданбады/,
    );
  }
  assert.equal((await list())[0].status, 'cancelled');
  assert.equal((await f.request('/patient/profile', { cookie: web.cookie })).body.locale, 'kk');
});
