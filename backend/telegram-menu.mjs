import { directory, greeting, patientAction } from './telegram-visits.mjs';
import { addDays, getSlots, localDate } from './booking.mjs';
import { doctors } from './catalog.mjs';
import { deliverLinkedOtp } from './telegram-otp.mjs';
import {
  approveLogin,
  bindIdentity,
  claimLogin,
  identityForChat,
  ownTelegramPhone,
  telegramChatHash,
} from './telegram-login.mjs';
import { disableTelegram, enableTelegram } from './telegram-preferences.mjs';

const words = {
  ru: {
    menu: 'Главное меню',
    login: 'Войти на сайт',
    bookings: 'Мои записи',
    slots: 'Свободное время',
    settings: 'Уведомления',
    help: 'Помощь',
    welcome: 'Здравствуйте! Это DentLux. Выберите действие ниже.',
    guide:
      'Здесь можно войти в DentLux, посмотреть свои ближайшие приёмы и свободное время врачей. Кнопка «Уведомления» управляет сообщениями о записях.',
    loginGuide:
      'На сайте нажмите «Войти через Telegram». Откройте ссылку или отправьте сюда девять цифр с экрана входа.',
    share: 'Поделиться своим номером',
    identify:
      'Чтобы открыть свой кабинет DentLux, один раз поделитесь номером вашего аккаунта Telegram.',
    own: 'Нажмите кнопку и отправьте свой контакт с номером +7.',
    bound: 'Кабинет пациента подключён.',
    unavailable: 'Не удалось подключить кабинет пациента. Используйте вход по номеру на сайте.',
    match:
      'Подтвердите вход, только если вы открыли DentLux и на экране сайта видите эту же комбинацию',
    approve: 'Подтвердить вход',
    deny: 'Отклонить',
    approved: 'Вход подтверждён. Вернитесь в открытую вкладку DentLux.',
    denied: 'Запрос входа закрыт.',
    expired: 'Этот запрос больше не действует. Начните вход на сайте ещё раз.',
    empty: 'У вас пока нет предстоящих приёмов.',
    upcoming: 'Ближайшие приёмы · время Астаны',
    on: 'Уведомления в этом чате включены.',
    off: 'Уведомления в этом чате выключены.',
    note: 'Подтверждение и напоминание за два часа приходят для записей, где вы выбрали уведомления.',
    enable: 'Включить уведомления',
    disable: 'Выключить уведомления',
    choose: 'Выберите врача, чтобы посмотреть ближайшее свободное время.',
    none: 'В ближайшие семь дней свободных мест нет.',
    book: '📅 Записаться на приём',
    profile: '👤 Профиль',
    doctors: '🩺 Врачи',
    services: '💰 Услуги',
    contacts: '📍 Контакты',
    language: '⚙️ Настройки',
    laptop: 'Форму записи можно открыть на компьютере, где запущен DentLux.',
    noLogin: 'Вход через Telegram сейчас выключен.',
    other: 'Выберите действие в меню ниже.',
  },
  kk: {
    menu: 'Басты мәзір',
    login: 'Сайтқа кіру',
    bookings: 'Менің жазбаларым',
    slots: 'Бос уақыт',
    settings: 'Хабарламалар',
    help: 'Көмек',
    welcome: 'Сәлеметсіз бе! Бұл DentLux. Төменнен әрекетті таңдаңыз.',
    guide:
      'Мұнда DentLux сайтына кіруге, алдағы қабылдауларыңызды және дәрігерлердің бос уақытын көруге болады. «Хабарламалар» арқылы еске салғыштарды басқара аласыз.',
    loginGuide:
      'Сайтта «Telegram арқылы кіру» батырмасын басыңыз. Сілтемені ашыңыз немесе кіру экранындағы тоғыз цифрды осы чатқа жіберіңіз.',
    share: 'Нөмірімді жіберу',
    identify: 'DentLux кабинетіңізді ашу үшін Telegram аккаунтыңыздың нөмірін бір рет жіберіңіз.',
    own: 'Батырманы басып, өзіңіздің +7 нөміріңізді жіберіңіз.',
    bound: 'Пациент кабинеті қосылды.',
    unavailable: 'Пациент кабинетін қосу мүмкін болмады. Сайтқа телефон нөмірі арқылы кіріңіз.',
    match:
      'DentLux сайтын өзіңіз ашып, сайттағы таңбалар мына таңбалармен бірдей болғанда ғана кіруді растаңыз',
    approve: 'Кіруді растау',
    deny: 'Бас тарту',
    approved: 'Кіру расталды. DentLux ашылған бетке оралыңыз.',
    denied: 'Кіру сұрауы жабылды.',
    expired: 'Сұраудың мерзімі аяқталды. Сайтта қайта кіріңіз.',
    empty: 'Алдағы қабылдауларыңыз жоқ.',
    upcoming: 'Алдағы қабылдаулар · Астана уақыты',
    on: 'Осы чаттағы хабарламалар қосылды.',
    off: 'Осы чаттағы хабарламалар өшірілді.',
    note: 'Растау мен екі сағат бұрынғы еске салғыш хабарлама таңдалған жазбаларға жіберіледі.',
    enable: 'Хабарламаларды қосу',
    disable: 'Хабарламаларды өшіру',
    choose: 'Бос уақытты көру үшін дәрігерді таңдаңыз.',
    none: 'Алдағы жеті күнде бос орын жоқ.',
    book: '📅 Қабылдауға жазылу',
    profile: '👤 Профиль',
    doctors: '🩺 Дәрігерлер',
    services: '💰 Қызметтер',
    contacts: '📍 Байланыс',
    language: '⚙️ Баптаулар',
    laptop: 'Жазылу бетін DentLux іске қосылған компьютерде ашуға болады.',
    noLogin: 'Telegram арқылы кіру қазір өшірулі.',
    other: 'Төмендегі мәзірден әрекетті таңдаңыз.',
  },
};

export function botCommands(locale, loginEnabled) {
  return [
    'menu',
    ...(loginEnabled ? ['login'] : []),
    'bookings',
    'slots',
    'settings',
    'book',
    'doctors',
    'services',
    'contacts',
    'profile',
    'language',
    'help',
  ].map((command) => ({ command, description: words[locale][command] }));
}
export function mainKeyboard(locale, loginEnabled) {
  const t = words[locale];
  return {
    keyboard: [
      [t.book],
      [t.bookings, t.profile],
      [t.doctors, t.services],
      [t.slots, t.settings],
      [t.contacts, t.language],
      [...(loginEnabled ? [t.login] : []), t.help],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}
const inline = (...rows) => ({ inline_keyboard: rows });
const button = (text, data) => ({ text, callback_data: data });
const timeNow = () => new Date().toISOString();

export async function handleBotMenu(db, config, crypto, update, call, limit, changed) {
  const callback = update.callback_query;
  const message = callback?.message || update.message;
  const from = callback?.from || message?.from;
  const chat = message?.chat;
  if (chat?.type !== 'private' || !Number.isSafeInteger(chat.id) || chat.id !== from?.id) return;
  const hash = telegramChatHash(crypto, chat.id);
  const [preference] = await db.query(
    'SELECT p.locale FROM patient_profiles p JOIN telegram_identities i ON i.user_id=p.user_id WHERE i.chat_hash=$1',
    [hash],
  );
  const locale = preference?.locale || (from.language_code?.startsWith('kk') ? 'kk' : 'ru');
  const t = words[locale],
    keyboard = mainKeyboard(locale, config.telegramOtp);
  const send = async (text, markup = keyboard) => {
    const payload = { chat_id: chat.id, text, reply_markup: markup };
    if (callback && message.message_id && markup.inline_keyboard) {
      try {
        return await call('editMessageText', { ...payload, message_id: message.message_id });
      } catch (e) {
        if (e.telegramStatus !== 400) throw e;
      }
    }
    return call('sendMessage', payload);
  };
  const raw = message.text?.trim() || '';
  if (callback)
    await call('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
  let action = callback?.data;
  if (!callback) {
    action =
      botCommands(locale, true).find(
        (c) => words.ru[c.command] === raw || words.kk[c.command] === raw,
      )?.command || /^\/(\w+)(?:@\w+)?$/.exec(raw)?.[1];
    if (raw === '/start') action = 'menu';
    const id = /^\/start login_([a-f0-9]{32})$/.exec(raw)?.[1];
    const compact = raw.replace(/\s/g, '');
    const pairing = /^\d{9}$/.test(compact) ? compact : null;
    if (id || pairing) {
      if (!config.telegramOtp) return send(t.noLogin);
      if (pairing) {
        try {
          limit('tg-pair:' + hash, 6);
          limit('tg-pair-total', 200);
        } catch {
          return send(t.expired);
        }
      }
      const claimed = await claimLogin(db, crypto, hash, { id, pairing });
      if (!claimed) return send(t.expired);
      action = 'review:' + claimed;
    }
  }

  if (message.contact && !callback) {
    const [prompt] = await db.query(
      'SELECT action FROM telegram_contact_prompts WHERE chat_hash=$1 AND expires_at>$2',
      [hash, timeNow()],
    );
    if (!prompt) return;
    const phone = ownTelegramPhone(message);
    if (!phone)
      return send(t.own, {
        keyboard: [[{ text: t.share, request_contact: true }]],
        resize_keyboard: true,
      });
    const result = await db.transaction(async (tx) => {
      const [pending] = await tx.query(
        'DELETE FROM telegram_contact_prompts WHERE chat_hash=$1 AND expires_at>$2 RETURNING action',
        [hash, timeNow()],
      );
      if (!pending) return null;
      return (await bindIdentity(tx, crypto, hash, phone, chat.id)) ? pending.action : null;
    });
    if (!result) return send(t.unavailable);
    action = result;
    await send(t.bound);
    if (config.telegramOtp)
      await deliverLinkedOtp(db, crypto, crypto.hash(phone), (chat_id, text) =>
        call('sendMessage', { chat_id, text }),
      );
  }
  if (action && !action.startsWith('f:'))
    await db.query('DELETE FROM telegram_dialogs WHERE chat_hash=$1', [hash]);
  if (action === 'menu')
    return send(await greeting(db, crypto, await identityForChat(db, hash), locale, t));
  if (['doctors', 'services', 'contacts'].includes(action))
    return send(...directory(action, locale, t));
  if (action === 'login') {
    if (!config.telegramOtp) return send(t.noLogin);
    const url = new URL(config.publicUrl);
    url.hash = 'login';
    if (url.protocol === 'https:')
      return send(t.loginGuide, inline([{ text: t.login, url: url.href }]));
    return send(t.loginGuide + '\n' + url.href);
  }
  if (action === 'help')
    return send(
      t.guide +
        '\n' +
        (locale === 'kk'
          ? 'Қызметті, дәрігерді және уақытты таңдаңыз. Өзгерістерді тіркеуші растайды.'
          : 'Выберите услугу, врача и время. Перенос и отмену подтверждает регистратор.'),
      inline([button(t.book, 'book')], [button(t.menu, 'menu')]),
    );
  if (action === 'slots') {
    return send(t.choose, inline(...doctors.map((d) => [button(d.name[locale], 'slots:' + d.id)])));
  }
  if (action?.startsWith('slots:')) {
    const doctor = doctors.find((d) => d.id === action.slice(6));
    if (!doctor) return send(t.other);
    const today = localDate();
    const lines = [];
    for (let day = 0; day < 7 && lines.length < 3; day++) {
      const date = addDays(today, day);
      const free = (await getSlots(db, doctor.id, date)).slots.filter((s) => s.available);
      if (free.length)
        lines.push(
          date +
            ' · ' +
            free
              .slice(0, 4)
              .map((s) => s.time)
              .join(', '),
        );
    }
    return send(
      [doctor.name[locale] + ' · UTC+5', ...(lines.length ? lines : [t.none])].join('\n'),
      inline(
        [button(t.book, 'book:' + doctor.id)],
        [button(t.slots, 'slots'), button(t.menu, 'menu')],
      ),
    );
  }
  if (action?.startsWith('deny:')) {
    await db.query(
      'DELETE FROM telegram_login_requests WHERE id=$1 AND chat_hash=$2 AND approved_by IS NULL',
      [action.slice(5), hash],
    );
    return send(t.denied);
  }
  if (action?.startsWith('approve:')) {
    return send(
      config.telegramOtp && (await approveLogin(db, hash, action.slice(8)))
        ? t.approved
        : t.expired,
    );
  }
  const reviewId = /^review:([a-f0-9]{32})$/.exec(action || '')?.[1];
  if (
    !reviewId &&
    action &&
    !/^(book|bookings|profile|rename|language|lang|move|visit|cancel|settings|enable|disable|f)(:|$)/.test(
      action,
    )
  )
    return send(t.other);
  if (reviewId && !config.telegramOtp) return send(t.noLogin);
  const user = await identityForChat(db, hash);
  if (!user && !action) return send(t.other);
  if (!user) {
    await db.query(
      `INSERT INTO telegram_contact_prompts(chat_hash,action,expires_at) VALUES($1,$2,$3)
      ON CONFLICT(chat_hash) DO UPDATE SET action=$2,expires_at=$3`,
      [hash, action, new Date(Date.now() + 300000).toISOString()],
    );
    return send(t.identify, {
      keyboard: [[{ text: t.share, request_contact: true }], [t.menu]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
  }
  if (reviewId) {
    if (!(await claimLogin(db, crypto, hash, { id: reviewId }))) return send(t.expired);
    return send(
      t.match + ' · ' + reviewId.slice(-4).toUpperCase(),
      inline([button(t.approve, 'approve:' + reviewId), button(t.deny, 'deny:' + reviewId)]),
    );
  }
  if (!['settings', 'enable', 'disable'].includes(action)) {
    const response = await patientAction(db, crypto, hash, action, raw, locale, t, send, changed);
    if (response?.locale)
      return send(
        words[response.locale].welcome,
        mainKeyboard(response.locale, config.telegramOtp),
      );
    return;
  }
  const setting = await db.transaction(async (tx) => {
    const current = await identityForChat(tx, hash);
    if (current?.id !== user.id) return null;
    if (action === 'enable') await enableTelegram(tx, crypto, user.id, chat.id);
    if (action === 'disable') await disableTelegram(tx, user.id);
    const [link] = await tx.query('SELECT chat_id_enc FROM telegram_links WHERE user_id=$1', [
      user.id,
    ]);
    return Boolean(link && crypto.decrypt(link.chat_id_enc) === String(chat.id));
  });
  if (setting === null) return send(t.unavailable);
  return send(
    [setting ? t.on : t.off, t.note].join('\n'),
    inline(
      [setting ? button(t.disable, 'disable') : button(t.enable, 'enable')],
      [button(t.language, 'language'), button(t.menu, 'menu')],
    ),
  );
}
