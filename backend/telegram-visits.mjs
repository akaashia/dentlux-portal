import { randomBytes } from 'node:crypto';
import { doctors, services, clinic } from './catalog.mjs';
import { localDate, addDays, getSlots, createBookingInTransaction, HttpError } from './booking.mjs';
import { enableTelegram } from './telegram-preferences.mjs';
import { identityForChat } from './telegram-login.mjs';
import { getProfile, editProfile, visits, future, requestVisit } from './patient.mjs';

const btn = (text, callback_data) => ({ text, callback_data });
const price = (value) => value.toLocaleString('ru-RU') + ' ₸';
const dateLabel = (date, l) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString(l === 'kk' ? 'kk-KZ' : 'ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Almaty',
  });
const rows = (items, n) =>
  Array.from({ length: Math.ceil(items.length / n) }, (_, i) => items.slice(i * n, i * n + n));
export function visitText(b, l) {
  return [
    '🦷 ' + services.find((s) => s.id === b.service_id)?.name[l],
    '🩺 ' + doctors.find((d) => d.id === b.doctor_id)?.name[l],
    '📅 ' + dateLabel(b.date, l) + ' · ' + b.time + ' (UTC+5)',
    '💰 ' + price(b.price),
    b.reference,
  ].join('\n');
}
function controls(b, l) {
  return [
    btn(l === 'kk' ? 'Көшіру' : 'Перенести', 'move:' + b.id),
    btn(l === 'kk' ? 'Бас тарту' : 'Отменить', 'cancel:' + b.id),
  ];
}
export function notice(b, l, kind) {
  const labels = {
    confirmation: ['Запись подтверждена', 'Жазылу расталды'],
    reminder: ['Напоминание о приёме', 'Қабылдау туралы еске салу'],
    approved: ['Перенос одобрен', 'Ауыстыру мақұлданды'],
    moved: ['Регистратор изменил время приёма', 'Тіркеуші қабылдау уақытын өзгертті'],
    cancelled: ['Запись отменена', 'Жазылу тоқтатылды'],
    moveRejected: [
      'Перенос отклонён. Время осталось прежним.',
      'Ауыстыру қабылданбады. Уақыт өзгерген жоқ.',
    ],
    cancelRejected: [
      'Отмена отклонена. Запись сохранена.',
      'Бас тарту өтініші қабылданбады. Жазылу сақталды.',
    ],
  };
  return {
    text: labels[kind][Number(l === 'kk')] + '\nDentLux\n' + visitText(b, l),
    reply_markup: {
      inline_keyboard: [
        ...(future(b) ? [controls(b, l)] : []),
        [btn(l === 'kk' ? 'Менің жазбаларым' : 'Мои записи', 'bookings')],
      ],
    },
  };
}
export function directory(action, l, t) {
  const loc = clinic.locationReference;
  const links = {
    doctors: doctors
      .map((d) =>
        [d.name[l], d.specialty[l], d.experience + (l === 'kk' ? ' жыл' : ' лет')].join(' · '),
      )
      .join('\n\n'),
    services: services.map((s) => s.name[l] + ' · ' + price(s.price)).join('\n'),
    contacts: [loc.address[l], clinic.hours[l], clinic.contactPhone, clinic.contactEmail].join(
      '\n',
    ),
  };
  return [
    links[action],
    {
      inline_keyboard: [
        ...(action === 'contacts'
          ? [
              [
                {
                  text: l === 'kk' ? 'Карта' : 'На карте',
                  url:
                    'https://www.openstreetmap.org/?mlat=' +
                    loc.latitude +
                    '&mlon=' +
                    loc.longitude +
                    '#map=17/' +
                    loc.latitude +
                    '/' +
                    loc.longitude,
                },
              ],
            ]
          : []),
        [btn(t.book, 'book'), btn(t.menu, 'menu')],
      ],
    },
  ];
}
export async function greeting(db, crypto, user, l, t) {
  if (!user) return t.welcome;
  const { name } = await getProfile(db, crypto, user.id);
  const next = (await visits(db, user.id)).find(future);
  return (
    '🦷 DentLux\n' +
    (l === 'kk' ? 'Сәлеметсіз бе' : 'Здравствуйте') +
    (name ? ', ' + name.split(' ')[0] : '') +
    '!\n\n' +
    (next ? t.upcoming + '\n' + visitText(next, l) : t.empty)
  );
}
export async function patientAction(db, crypto, hash, action, raw, l, t, send, changed) {
  const tr = (ru, kk) => (l === 'kk' ? kk : ru);
  const home = btn(t.menu, 'menu');
  const page = (text, buttons = []) => ({
    text,
    markup: { inline_keyboard: [...buttons, [home]] },
  });
  const outdated = () =>
    page(tr('Этот шаг устарел. Начните заново.', 'Бұл қадам ескірді. Қайта бастаңыз.'), [
      [btn(t.book, 'book'), btn(t.bookings, 'bookings')],
    ]);
  let result;
  try {
    result = await db.transaction(async (tx) => {
      const user = await identityForChat(tx, hash);
      if (!user) return page(t.unavailable);
      let p = await getProfile(tx, crypto, user.id);
      const now = new Date().toISOString();
      let state = { step: 'service' },
        value;
      if (action?.startsWith('f:') || !action) {
        const [, token, choice] = (action || '').split(':');
        const [dialog] = await tx.query(
          `DELETE FROM telegram_dialogs WHERE chat_hash=$1 AND user_id=$2 AND expires_at>$3 AND token=$4 RETURNING state`,
          [hash, user.id, now, action ? token || '' : 'name'],
        );
        if (!dialog) return action ? outdated() : page(t.other);
        state = JSON.parse(crypto.decrypt(dialog.state));
        value = choice;
        if (action && !state.options.includes(value)) return outdated();
        delete state.options;
        if (!action) {
          if (state.step !== 'name' || !raw) return outdated();
          p = await editProfile(tx, crypto, user.id, { name: raw });
          state.step = state.resume || 'profile';
        }
      } else {
        await tx.query('DELETE FROM telegram_dialogs WHERE chat_hash=$1', [hash]);
        if (action === 'profile') state.step = 'profile';
        if (action === 'rename') state.step = 'name';
        if (action === 'language')
          return page(t.language, [[btn('Русский', 'lang:ru'), btn('Қазақша', 'lang:kk')]]);
        if (['lang:ru', 'lang:kk'].includes(action)) {
          await editProfile(tx, crypto, user.id, { locale: action.slice(5) });
          return { locale: action.slice(5) };
        }
        if (action.startsWith('bookings')) {
          const list = (await visits(tx, user.id)).filter(future),
            offset = Math.max(0, Number(action.split(':')[1]) || 0);
          const buttons = [],
            lines = [list.length ? t.upcoming : t.empty];
          for (const b of list.slice(offset, offset + 5)) {
            lines.push(visitText(b, l));
            if (b.request_status === 'pending')
              lines.push(tr('Заявка у регистратора', 'Өтініш тіркеушіде'));
            else
              buttons.push([
                btn(b.reference + ' · ' + tr('Управление', 'Басқару'), 'visit:' + b.id),
              ]);
          }
          if (offset) buttons.push([btn('‹', 'bookings:' + Math.max(0, offset - 5))]);
          if (list.length > offset + 5) buttons.push([btn('›', 'bookings:' + (offset + 5))]);
          return page(lines.join('\n\n'), [...buttons, [btn(t.book, 'book')]]);
        }
        if (/^(move|cancel|visit):/.test(action)) {
          const [kind, id] = action.split(':');
          const b = (await visits(tx, user.id)).find((v) => v.id === id && future(v));
          if (!b || b.request_status === 'pending') return outdated();
          if (kind === 'visit')
            return page(visitText(b, l), [controls(b, l), [btn(t.bookings, 'bookings')]]);
          state = {
            kind,
            id,
            doctorId: b.doctor_id,
            serviceId: b.service_id,
            version: b.updated_at,
            step: kind === 'move' ? 'date' : 'cancel',
            original: visitText(b, l),
          };
        }
        if (action.startsWith('book:')) state.preferred = action.slice(5);
      }
      const token = randomBytes(6).toString('hex');
      const button = (label, v) => btn(label, 'f:' + token + ':' + v);
      async function show(text, buttons = [], back = true) {
        await tx.query(
          `INSERT INTO telegram_dialogs(chat_hash,user_id,token,state,expires_at) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(chat_hash) DO UPDATE SET user_id=$2,token=$3,state=$4,expires_at=$5`,
          [
            hash,
            user.id,
            state.step === 'name' ? 'name' : token,
            crypto.encrypt(
              JSON.stringify({
                ...state,
                options: [
                  ...buttons.flat().map((b) => b.callback_data.split(':').at(-1)),
                  ...(back ? ['back'] : []),
                ],
              }),
            ),
            new Date(Date.now() + 900000).toISOString(),
          ],
        );
        return page(text, [
          ...buttons,
          ...(back ? [[button(tr('‹ Назад', '‹ Артқа'), 'back')]] : []),
        ]);
      }
      if (value === 'back') {
        state.step = {
          doctor: 'service',
          date: state.kind ? 'visit' : 'doctor',
          time: 'date',
          review: 'time',
          confirm: 'review',
          cancel: 'visit',
        }[state.step];
      } else if (value) {
        switch (state.step) {
          case 'service':
            state.serviceId = value;
            state.step = 'doctor';
            break;
          case 'doctor':
            state.doctorId = value;
            state.step = 'date';
            break;
          case 'date':
            if (/^p\d+$/.test(value)) state.offset = Math.min(56, Number(value.slice(1)));
            else {
              state.date = value;
              state.step = 'time';
            }
            break;
          case 'time':
            state.time = value.replace('-', ':');
            state.step = 'review';
            break;
          case 'review':
            if (!state.kind && value === 'subscribe') {
              const [identity] = await tx.query(
                'SELECT chat_id_enc FROM telegram_identities WHERE chat_hash=$1 AND user_id=$2',
                [hash, user.id],
              );
              if (!identity) return outdated();
              await enableTelegram(tx, crypto, user.id, crypto.decrypt(identity.chat_id_enc));
              p.enabled = true;
              break;
            }
            if (!state.kind && value === 'consent') {
              state.step = 'confirm';
              break;
            }
            if (!state.kind || value !== 'submit') return outdated();
          // Move and cancellation share the same submission path.
          case 'cancel': {
            if (value !== 'submit') return outdated();
            await requestVisit(tx, user.id, state.id, {
              kind: state.kind,
              expectedUpdatedAt: state.version,
              ...(state.kind === 'move' ? { date: state.date, time: state.time } : {}),
            });
            return {
              ...page(
                tr(
                  'Заявка отправлена регистратору. До решения запись сохранена.',
                  'Өтініш тіркеушіге жіберілді. Шешім шыққанша жазылу сақталады.',
                ),
                [[btn(t.bookings, 'bookings')]],
              ),
              changed: true,
            };
          }
          case 'confirm': {
            if (value !== 'yes' || !p.name || state.nameHash !== crypto.hash(p.name))
              return outdated();
            const b = await createBookingInTransaction(tx, crypto, user, {
              ...state,
              name: p.name,
              consent: true,
              notify: state.notify && p.enabled,
            });
            return {
              ...page(
                tr('✅ Вы записаны в DentLux!', '✅ DentLux қабылдауына жазылдыңыз!') +
                  '\n' +
                  visitText({ ...b, doctor_id: b.doctorId, service_id: b.serviceId }, l),
                [controls(b, l), [btn(t.bookings, 'bookings')]],
              ),
              receipt: b.id,
              changed: true,
            };
          }
          default:
            return outdated();
        }
      }
      if (state.step === 'profile')
        return page(
          [
            p.name || t.profile,
            p.phone,
            p.email,
            p.birthDate,
            l === 'kk' ? 'Қазақша' : 'Русский',
            p.enabled ? t.on : t.off,
          ]
            .filter(Boolean)
            .join('\n'),
          [
            [btn(tr('Изменить имя', 'Атын өзгерту'), 'rename')],
            [btn(t.language, 'language'), btn(t.settings, 'settings')],
          ],
        );
      if (state.step === 'visit') return page(state.original, [controls(state, l)]);
      if (state.step === 'service')
        return show(
          tr('Выберите услугу', 'Қызметті таңдаңыз'),
          services
            .filter(
              (s) =>
                !state.preferred ||
                doctors.some((d) => d.id === state.preferred && d.services.includes(s.id)),
            )
            .map((s) => [button(s.name[l] + ' · ' + price(s.price), s.id)]),
          false,
        );
      const service = services.find((s) => s.id === state.serviceId);
      const doctorsForService = doctors.filter((d) => d.services.includes(service?.id));
      if (state.step === 'doctor')
        return show(
          t.choose,
          doctorsForService
            .filter((d) => !state.preferred || state.preferred === d.id)
            .map((d) => [button(d.name[l], d.id)]),
        );
      const doctor = doctorsForService.find((d) => d.id === state.doctorId);
      if (state.step === 'date') {
        const start = state.offset || 0,
          dates = [],
          nav = [];
        for (let n = start; n < Math.min(start + 7, 61); n++) {
          const day = addDays(localDate(), n);
          if ((await getSlots(tx, doctor.id, day)).slots.some((s) => s.available))
            dates.push(button(dateLabel(day, l), day));
        }
        if (start) nav.push(button('‹ 7', 'p' + (start - 7)));
        if (start < 56) nav.push(button('7 ›', 'p' + (start + 7)));
        return show(
          doctor.name[l] + ' · ' + (dates.length ? tr('Выберите дату', 'Күнді таңдаңыз') : t.none),
          [...rows(dates, 2), nav],
        );
      }
      if (state.step === 'time') {
        const slots = (await getSlots(tx, doctor.id, state.date)).slots.filter((s) => s.available);
        return show(
          dateLabel(state.date, l) +
            ' · UTC+5\n' +
            (slots.length
              ? tr('Выберите время', 'Уақытты таңдаңыз')
              : tr('Свободного времени нет', 'Бос уақыт жоқ')),
          rows(
            slots.map((s) => button(s.time, s.time.replace(':', '-'))),
            4,
          ),
        );
      }
      if (state.step === 'cancel')
        return show(
          state.original +
            '\n\n' +
            tr('Запросить отмену у регистратора?', 'Тіркеушіден бас тартуды сұрайсыз ба?'),
          [[button(tr('Отправить заявку', 'Өтініш жіберу'), 'submit')]],
        );
      if (state.step === 'review' && !p.name && !state.kind) {
        state.step = 'name';
        state.resume = 'review';
      }
      if (state.step === 'name')
        return show(
          tr('Напишите имя и фамилию одним сообщением.', 'Аты-жөніңізді бір хабарламада жазыңыз.'),
          [],
          false,
        );
      const summary = [
        service.name[l],
        doctor.name[l],
        dateLabel(state.date, l) + ' · ' + state.time + ' (UTC+5)',
        price(service.price),
        p.name,
        p.phone,
      ].join('\n');
      if (state.kind)
        return show(state.original + '\n↓\n' + summary, [
          [button(tr('Запросить перенос', 'Ауыстыруды сұрау'), 'submit')],
        ]);
      if (state.step === 'review') {
        state.nameHash = crypto.hash(p.name);
        state.notify = p.enabled;
        return show(
          summary +
            '\n\n' +
            (p.enabled ? t.on : t.off) +
            '\n' +
            tr(
              'Даю согласие на обработку моих данных для записи в DentLux.',
              'DentLux қабылдауына жазылу үшін деректерімді өңдеуге келісемін.',
            ),
          [
            [button(tr('Согласен', 'Келісемін'), 'consent')],
            ...(!p.enabled ? [[button(t.enable, 'subscribe')]] : []),
          ],
        );
      }
      return show(summary, [[button(tr('Подтвердить запись', 'Жазылуды растау'), 'yes')]]);
    });
  } catch (e) {
    if (e.name === 'ZodError')
      result = page(
        tr('Проверьте имя и фамилию и повторите ввод.', 'Аты-жөніңізді тексеріп, қайта енгізіңіз.'),
      );
    else if (e instanceof HttpError)
      result =
        e.code === 'SLOT_UNAVAILABLE'
          ? page(
              tr(
                'Время уже занято. Выберите другой слот.',
                'Уақыт бос емес. Басқа уақыт таңдаңыз.',
              ),
              [[btn(t.book, 'book'), btn(t.bookings, 'bookings')]],
            )
          : outdated();
    else throw e;
  }
  if (result.changed) changed?.();
  if (result.locale) return result;
  await send(result.text, result.markup);
  // The edited confirmation is the receipt. Keep the outbox fallback if delivery fails.
  if (result.receipt)
    await db.query(
      `UPDATE notifications SET status='sent',sent_at=$2,attempts=attempts+1 WHERE booking_id=$1 AND channel='telegram' AND kind LIKE 'confirmation:%' AND status='pending'`,
      [result.receipt, new Date().toISOString()],
    );
}
