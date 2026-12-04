import { useEffect, useState } from 'react';
import {
  CalendarClock,
  CalendarX2,
  RotateCcw,
  Save,
  UserRoundPen,
  RefreshCw,
  CalendarDays,
  CalendarPlus,
  ArrowLeft,
  Clock,
  LogOut,
  Send,
  UserRound,
  CheckCircle2,
} from 'lucide-react';
import { api, downloadCalendar, localDate } from './api';
import { useLocale, clinicDate } from './i18n';
import { Avatar, Button, Dialog, DateSlots, ErrorMessage } from './components';
import TelegramPreferences from './TelegramPreferences';
import './patient.css';

export default function Patient({ catalog, user, onUser, setLocale, onBook, onLogout, logo }) {
  const { locale, t } = useLocale();
  const tr = (ru, kk) => (locale === 'kk' ? kk : ru);
  const [profile, setProfile] = useState(null),
    [list, setList] = useState([]),
    [tab, setTab] = useState('upcoming'),
    [editing, setEditing] = useState(false),
    [request, setRequest] = useState(null),
    [error, setError] = useState(null),
    [version, setVersion] = useState(0),
    [info, setInfo] = useState('');
  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    const timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('dentlux:availability', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('dentlux:availability', refresh);
    };
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([api('/patient/profile'), api('/patient/bookings')])
      .then(([p, data]) => {
        if (!active) return;
        setProfile(p);
        setList(data.bookings);
        setError(null);
        if (p.locale) setLocale(p.locale);
        if (user.name !== p.name) onUser({ ...user, name: p.name });
      })
      .catch((e) => {
        if (active) setError(e);
      });
    return () => {
      active = false;
    };
  }, [version, user, onUser, setLocale]);
  const upcoming = list.filter((b) => b.upcoming);
  const groups = {
    upcoming,
    history: list.filter((b) => !b.upcoming && b.status !== 'cancelled').reverse(),
    cancelled: list.filter((b) => b.status === 'cancelled').reverse(),
  };
  const labels = {
    upcoming: tr('Предстоящие', 'Алдағы'),
    history: tr('История', 'Тарих'),
    cancelled: tr('Отменённые', 'Бас тартылған'),
  };
  const personal = tr('Личные данные', 'Жеке деректер');
  const fullName = profile?.name || '';
  const connected = profile?.identity || profile?.enabled;
  function visit(b, featured = false) {
    const doctor = catalog.doctors.find((d) => d.id === b.doctorId),
      service = catalog.services.find((s) => s.id === b.serviceId);
    const date = clinicDate(b.date, locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const r = b.request;
    return (
      <article key={b.id} className={'pc-visit ' + (featured ? 'pc-next' : '')}>
        <div className="pc-line">
          <span className="pc-badge">
            {featured ? tr('Ближайший приём', 'Жақын қабылдау') : t[b.status]}
          </span>
          <small>{b.reference}</small>
        </div>
        <h3>{service?.name[locale]}</h3>
        <div className="pc-when">
          <span>
            <CalendarDays size={17} />
            {date}
          </span>
          <span>
            <Clock size={17} />
            {b.time} · UTC+5
          </span>
        </div>
        <div className="pc-line pc-doctor">
          {doctor && <Avatar doctor={doctor} small />}
          <div>
            <strong>{doctor?.name[locale]}</strong>
            <small>
              {doctor?.specialty[locale]} · {service?.duration} {tr('мин', 'мин')}
            </small>
          </div>
          <strong>{b.price.toLocaleString('ru-RU')} ₸</strong>
        </div>
        {r && (
          <p className="pc-result">
            {r.kind === 'move' ? tr('Перенос', 'Ауыстыру') : tr('Отмена', 'Бас тарту')} ·{' '}
            {r.date && r.date + ' ' + r.time + ' · '}
            {
              {
                pending: tr('На рассмотрении', 'Қаралуда'),
                approved: tr('Одобрено', 'Мақұлданды'),
                rejected: tr('Отклонено', 'Қабылданбады'),
              }[r.status]
            }
          </p>
        )}
        <div className="pc-actions">
          {b.upcoming ? (
            <>
              {r?.status !== 'pending' && (
                <>
                  <Button variant="secondary" onClick={() => setRequest({ b, kind: 'move' })}>
                    <CalendarClock size={18} />
                    {t.reschedule}
                  </Button>
                  <button
                    className="text-button pc-red"
                    onClick={() => setRequest({ b, kind: 'cancel' })}
                  >
                    <CalendarX2 size={17} />
                    {tr('Отменить', 'Бас тарту')}
                  </button>
                </>
              )}
              <button
                className="text-button"
                onClick={() =>
                  downloadCalendar(
                    b,
                    service,
                    doctor,
                    locale,
                    catalog.clinic.locationReference.address[locale],
                  )
                }
              >
                <CalendarPlus size={16} />
                {t.calendar}
              </button>
            </>
          ) : (
            <Button
              variant="secondary"
              onClick={() => onBook({ serviceId: b.serviceId, doctorId: b.doctorId })}
            >
              <RotateCcw size={17} />
              {tr('Записаться повторно', 'Қайта жазылу')}
            </Button>
          )}
        </div>
      </article>
    );
  }
  return (
    <div className="pc">
      <header>
        <div className="pc-wrap pc-line">
          {logo}
          <a href="#" className="text-button">
            <ArrowLeft size={16} />
            {tr('На главную', 'Басты бет')}
          </a>
          <button className="text-button" onClick={onLogout}>
            <LogOut size={16} />
            {t.logout}
          </button>
        </div>
      </header>
      <main className="pc-wrap">
        <div className="pc-line pc-intro">
          <div>
            <small>{t.patientAccount}</small>
            <h1>
              {tr('Здравствуйте', 'Сәлеметсіз бе')}
              {fullName ? ', ' + fullName.split(' ')[0] : ''}!
            </h1>
          </div>
          <Button onClick={() => onBook({})}>
            <CalendarPlus size={20} />
            {t.book}
          </Button>
        </div>
        <ErrorMessage error={error} />
        {error && (
          <Button onClick={refresh}>
            <RefreshCw size={17} />
            {t.retry}
          </Button>
        )}
        {info && (
          <p className="pc-result" role="status">
            {info}
          </p>
        )}
        {profile && (
          <div className="pc-grid">
            <aside>
              <section className="pc-panel">
                <div className="pc-initials">
                  {fullName ? (
                    fullName
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((n) => n[0])
                      .join('')
                      .toUpperCase()
                  ) : (
                    <UserRound />
                  )}
                </div>
                <h2>{fullName || tr('Заполните профиль', 'Профильді толтырыңыз')}</h2>
                <p className="pc-verified">
                  <CheckCircle2 size={16} />
                  {profile.phone}
                </p>
                {profile.email && <p>{profile.email}</p>}
                {!fullName && (
                  <p>
                    {tr(
                      'Укажите имя и фамилию, чтобы они подставлялись при записи.',
                      'Жазылу кезінде автоматты толтыру үшін аты-жөніңізді енгізіңіз.',
                    )}
                  </p>
                )}
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  <UserRoundPen size={18} />
                  {personal}
                </Button>
                <div className="pc-stats">
                  <div>
                    <strong>{upcoming.length}</strong>
                    {labels.upcoming}
                  </div>
                  <div>
                    <strong>{list.filter((b) => b.status === 'completed').length}</strong>
                    {tr('Завершённые', 'Аяқталған')}
                  </div>
                </div>
              </section>
              <section className="pc-panel">
                <h3>
                  <Send size={19} /> Telegram
                </h3>
                <small>
                  {connected ? tr('Подключён', 'Қосылған') : tr('Не подключён', 'Қосылмаған')}
                </small>
                {catalog.telegramAvailable ? (
                  <TelegramPreferences onChange={refresh} allowDisconnect />
                ) : (
                  <p>{tr('Бот временно недоступен', 'Бот уақытша қолжетімсіз')}</p>
                )}
              </section>
            </aside>
            <section className="pc-list">
              <h2>{tr('Мои записи', 'Менің жазбаларым')}</h2>
              <nav>
                {Object.keys(groups).map((id) => (
                  <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                    {labels[id]} <small>{groups[id].length}</small>
                  </button>
                ))}
              </nav>
              {groups[tab].map((b, i) => visit(b, !i && tab === 'upcoming'))}
              {!groups[tab].length && (
                <div className="pc-empty">
                  <CalendarDays size={36} />
                  <h3>
                    {tab === 'upcoming'
                      ? tr('Нет предстоящих приёмов', 'Алдағы қабылдаулар жоқ')
                      : tr('Здесь пока нет записей', 'Жазбалар әзірге жоқ')}
                  </h3>
                  {tab === 'upcoming' && (
                    <p>
                      {tr(
                        'Выберите врача и удобное время на сайте или в Telegram.',
                        'Сайттан немесе Telegram арқылы дәрігер мен уақытты таңдаңыз.',
                      )}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
      {editing && (
        <ProfileForm
          title={personal}
          profile={profile}
          tr={tr}
          onClose={() => setEditing(false)}
          onSaved={(p) => {
            setEditing(false);
            setProfile(p);
            onUser({ ...user, name: p.name });
            setLocale(p.locale);
            setInfo(p.locale === 'kk' ? 'Деректер сақталды' : 'Данные сохранены');
            refresh();
          }}
        />
      )}
      {request && (
        <RequestForm
          {...request}
          tr={tr}
          onClose={() => setRequest(null)}
          onSaved={() => {
            setRequest(null);
            setInfo(tr('Заявка отправлена регистратору.', 'Өтініш тіркеушіге жіберілді.'));
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ProfileForm({ title, profile, tr, onClose, onSaved }) {
  const { t, locale } = useLocale();
  const [error, setError] = useState(null),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api('/patient/profile', {
          method: 'PATCH',
          body: Object.fromEntries(new FormData(e.currentTarget)),
        }),
      );
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="pc-form" onSubmit={submit}>
        <label>
          {t.name}
          <input
            name="name"
            autoComplete="name"
            required
            minLength={2}
            maxLength={100}
            defaultValue={profile.name}
          />
        </label>
        <label>
          {t.phone} · {tr('Подтверждён', 'Расталды')}
          <input readOnly value={profile.phone} />
        </label>
        <label>
          Email
          <input
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            defaultValue={profile.email}
          />
        </label>
        <label>
          {tr('Дата рождения', 'Туған күні')}
          <input
            name="birthDate"
            type="date"
            min="1900-01-01"
            max={localDate()}
            defaultValue={profile.birthDate}
          />
        </label>
        <label>
          {tr('Язык сайта и бота', 'Сайт пен бот тілі')}
          <select name="locale" defaultValue={profile.locale || locale}>
            <option value="ru">Русский</option>
            <option value="kk">Қазақша</option>
          </select>
        </label>
        <ErrorMessage error={error} />
        <Button busy={busy}>
          <Save size={18} />
          {t.save}
        </Button>
      </form>
    </Dialog>
  );
}
function RequestForm({ b, kind, tr, onClose, onSaved }) {
  const { t } = useLocale();
  const [date, setDate] = useState(b.date),
    [time, setTime] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const move = kind === 'move';
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api('/patient/bookings/' + b.id + '/requests', {
        method: 'POST',
        body: { kind, expectedUpdatedAt: b.updatedAt, ...(move ? { date, time } : {}) },
      });
      onSaved();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={move ? t.rescheduleTitle : tr('Отменить приём?', 'Қабылдаудан бас тартасыз ба?')}
      onClose={onClose}
    >
      <p>
        {b.reference} · {b.date} · {b.time}
      </p>
      <p>
        {tr(
          'До решения регистратора исходная запись сохраняется.',
          'Тіркеуші шешім қабылдағанша жазылу өзгермейді.',
        )}
      </p>
      {move && <DateSlots {...{ doctorId: b.doctorId, date, setDate, time, setTime }} />}
      <ErrorMessage error={error} />
      <Button busy={busy} disabled={move && !time} onClick={submit}>
        <Send size={18} />
        {tr('Отправить заявку', 'Өтініш жіберу')}
      </Button>
    </Dialog>
  );
}
