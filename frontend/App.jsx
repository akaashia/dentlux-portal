import Clinic from './Clinic';
import { useEffect, useState } from 'react';
import {
  UserRound,
  BriefcaseMedical,
  CalendarPlus,
  ShieldCheck,
  ArrowUpRight,
  ArrowRight,
  MapPin,
  Clock3,
  Phone,
  Mail,
  Menu,
  X,
  Check,
  LogOut,
  LayoutDashboard,
} from 'lucide-react';
import { LocaleContext, messages, errors } from './i18n';
import { api } from './api';
import { clearSchedule } from './scheduleCache';
import { Avatar, Button, Dialog, ErrorMessage, PhoneAuth } from './components';
import Booking from './Booking';
import Workspace from './Workspace';
import Assistant from './Assistant';
import TelegramLogin from './TelegramLogin';
import Patient from './Patient';

function Logo() {
  return (
    <a href="#" className="logo" aria-label="DentLux">
      <span className="logo-symbol">
        <svg viewBox="0 0 40 40">
          <path
            d="M10 9c5-4 7 0 10 0s5-4 10 0c8 7-2 25-5 25-4 0-1-13-5-13s-1 13-5 13c-3 0-13-18-5-25Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </span>
      Dent<span className="logo-light">Lux</span>
    </a>
  );
}
function AreaMap({ location, locale, t }) {
  const { latitude, longitude, address } = location;
  const query = new URLSearchParams({
    bbox: [longitude - 0.006, latitude - 0.0025, longitude + 0.006, latitude + 0.0025].join(','),
    layer: 'mapnik',
    marker: `${latitude},${longitude}`,
  });
  return (
    <div className="contact-map">
      <iframe
        src={`https://www.openstreetmap.org/export/embed.html?${query}`}
        title={`${t.mapTitle} — ${address[locale]}`}
        loading="lazy"
      />
      <a
        href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`}
        target="_blank"
        rel="noreferrer"
      >
        {t.mapLink}
        <ArrowUpRight size={16} />
      </a>
    </div>
  );
}

export default function App() {
  const [locale, setLocale] = useState(() => localStorage.getItem('dentlux-locale') || 'ru');
  const safeLocale = ['ru', 'kk'].includes(locale) ? locale : 'ru';
  const t = messages[safeLocale];
  const [catalog, setCatalog] = useState(null),
    [user, setUser] = useState(null),
    [loadError, setLoadError] = useState(null),
    [reload, setReload] = useState(0);
  const [booking, setBooking] = useState(null),
    [login, setLogin] = useState(false),
    [privacy, setPrivacy] = useState(false),
    [profile, setProfile] = useState(null),
    [workspace, setWorkspace] = useState(false),
    [menu, setMenu] = useState(false);
  const [demoPhone, setDemoPhone] = useState(''),
    [loginError, setLoginError] = useState('');
  const [actionError, setActionError] = useState(null);
  const errorText = (error) =>
    error?.code === 'NETWORK_ERROR'
      ? t.loadError
      : errors[safeLocale][error?.code] || errors[safeLocale].DEFAULT;
  useEffect(() => {
    localStorage.setItem('dentlux-locale', safeLocale);
    document.documentElement.lang = safeLocale;
    document.title =
      safeLocale === 'ru' ? 'DentLux · Стоматология в Астане' : 'DentLux · Астанадағы стоматология';
  }, [safeLocale]);
  useEffect(() => {
    let active = true;
    setLoadError(null);
    Promise.all([api('/catalog'), api('/me')])
      .then(([data, me]) => {
        if (active) {
          setCatalog(data);
          setUser(me.user);
          if (!me.user) clearSchedule();
        }
      })
      .catch((e) => {
        if (active) setLoadError(e);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  useEffect(() => {
    const socket = new WebSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
    );
    socket.onmessage = () => window.dispatchEvent(new Event('dentlux:availability'));
    return () => socket.close();
  }, []);
  useEffect(() => {
    if (!catalog) return;
    function openBookingLink() {
      if (location.hash === '#login' && catalog.telegramOtp) {
        setLogin('patient');
        history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      const doctorId = new URLSearchParams(location.hash.slice(1)).get('book');
      if (catalog.doctors.some((d) => d.id === doctorId)) {
        setBooking({ doctorId });
        history.replaceState(null, '', location.pathname + location.search);
      }
    }
    openBookingLink();
    window.addEventListener('hashchange', openBookingLink);
    return () => window.removeEventListener('hashchange', openBookingLink);
  }, [catalog]);
  const [account, setAccount] = useState(location.hash === '#account');
  useEffect(() => {
    const sync = () => {
      setAccount(location.hash === '#account');
      if (location.hash === '#account') window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  function signedIn(u) {
    setUser(u);
    setLogin(false);
    if (u.role === 'patient') location.hash = 'account';
    else setWorkspace(true);
  }
  async function logout() {
    clearSchedule();
    try {
      await api('/auth/logout', { method: 'POST', body: {} });
      if (location.hash === '#account') location.hash = '';
      setUser(null);
      setLogin(false);
      setWorkspace(false);
      setActionError(null);
    } catch (e) {
      setActionError(e);
    }
  }
  const nav = () => (
    <>
      {[
        ['doctors', t.navDoctors],
        ['services', t.navServices],
        ['about', t.navAbout],
        ['contacts', t.navContacts],
      ].map(([id, label]) => (
        <a key={id} href={`#${id}`} onClick={() => setMenu(false)}>
          {label}
        </a>
      ))}
    </>
  );
  return (
    <LocaleContext.Provider value={{ locale: safeLocale, t, errorText }}>
      {actionError && (
        <div className="container">
          <ErrorMessage error={actionError} />
        </div>
      )}
      {account && user?.role === 'patient' && catalog ? (
        <Patient
          user={user}
          onUser={setUser}
          catalog={catalog}
          setLocale={setLocale}
          onBook={setBooking}
          onLogout={logout}
          logo={<Logo />}
        />
      ) : workspace && user && catalog ? (
        <Workspace
          key={user.id}
          catalog={catalog}
          user={user}
          onBack={() => setWorkspace(false)}
          onLogout={logout}
          locale={safeLocale}
          setLocale={setLocale}
          logo={<Logo />}
        />
      ) : (
        <>
          <header className="site-header">
            <div className="container header-inner">
              <Logo />
              <nav className="desktop-nav" aria-label={t.navServices}>
                {nav()}
              </nav>
              <div className="header-actions">
                <div className="language" aria-label="Language">
                  <button onClick={() => setLocale('kk')} aria-pressed={safeLocale === 'kk'}>
                    ҚАЗ
                  </button>
                  <span>/</span>
                  <button onClick={() => setLocale('ru')} aria-pressed={safeLocale === 'ru'}>
                    РУС
                  </button>
                </div>
                {user ? (
                  <>
                    <button
                      className="staff-link"
                      onClick={() =>
                        user.role === 'patient' ? (location.hash = 'account') : setWorkspace(true)
                      }
                    >
                      {user.role === 'patient' ? (
                        <UserRound size={19} />
                      ) : (
                        <LayoutDashboard size={19} />
                      )}
                      {user.role === 'patient' ? t.patientAccount : t.workspace}
                    </button>
                    <button className="icon-button logout" onClick={logout} aria-label={t.logout}>
                      <LogOut size={17} />
                    </button>
                  </>
                ) : (
                  <>
                    {!catalog?.telegramOtp && (
                      <button
                        className="staff-link"
                        aria-label={t.signIn}
                        onClick={() => setLogin('patient')}
                      >
                        <UserRound size={19} />
                        {t.signIn}
                      </button>
                    )}
                    <button
                      className={catalog?.telegramOtp ? 'staff-link' : 'staff-link staff-desktop'}
                      aria-label={catalog?.telegramOtp ? t.signIn : t.staff}
                      onClick={() => {
                        setLogin(catalog?.telegramOtp ? 'patient' : 'staff');
                        setLoginError('');
                      }}
                    >
                      {catalog?.telegramOtp ? (
                        <UserRound size={19} />
                      ) : (
                        <BriefcaseMedical size={18} />
                      )}
                      {catalog?.telegramOtp ? t.signIn : t.staff}
                    </button>
                  </>
                )}
                <button
                  className="icon-button menu-toggle"
                  aria-label={menu ? t.close : 'Menu'}
                  aria-expanded={menu}
                  onClick={() => setMenu(!menu)}
                >
                  {menu ? <X /> : <Menu />}
                </button>
              </div>
            </div>
            {menu && <nav className="mobile-nav">{nav()}</nav>}
          </header>
          <main>
            {loadError ? (
              <div className="container load-failure">
                <ErrorMessage error={loadError} />
                <Button onClick={() => setReload((v) => v + 1)}>{t.retry}</Button>
              </div>
            ) : !catalog ? (
              <div className="container loading" role="status">
                {t.loading}
              </div>
            ) : (
              <>
                <Clinic catalog={catalog} book={setBooking} profile={setProfile} />
                <section id="contacts" className="container contact-section">
                  <div>
                    <h2>{t.addressTitle}</h2>
                    <div className="contact-row">
                      <MapPin size={23} />
                      <div>
                        <span>{t.locationReference}</span>
                        <strong>{catalog.clinic.locationReference.address[safeLocale]}</strong>
                      </div>
                    </div>
                    <div className="contact-row">
                      <Clock3 size={23} />
                      <div>
                        <span>{t.hours}</span>
                        <strong>{catalog.clinic.hours[safeLocale]}</strong>
                        <small>{t.break}</small>
                      </div>
                    </div>
                    <div className="contact-row">
                      <Phone size={23} />
                      <div>
                        <span>{t.phone}</span>
                        <strong>{catalog.clinic.contactPhone}</strong>
                      </div>
                    </div>
                    <div className="contact-row">
                      <Mail size={23} />
                      <div>
                        <span>{t.contactEmail}</span>
                        <strong>{catalog.clinic.contactEmail}</strong>
                      </div>
                    </div>
                  </div>
                  <AreaMap location={catalog.clinic.locationReference} locale={safeLocale} t={t} />
                </section>
              </>
            )}
          </main>
          <footer className="container footer">
            <div>
              <Logo />
              <p>{t.footer}</p>
            </div>
            <span>
              {t.copyright} · {new Date().getFullYear()}
            </span>
            <button className="text-button" onClick={() => setPrivacy(true)}>
              <ShieldCheck size={16} />
              {t.privacy}
            </button>
          </footer>
          {catalog?.assistantAvailable && <Assistant onBook={() => setBooking({})} />}
        </>
      )}
      {booking && catalog && (
        <Booking
          catalog={catalog}
          user={user}
          onUser={setUser}
          onLogout={logout}
          initial={booking}
          onClose={() => {
            setBooking(null);
            window.dispatchEvent(new Event('dentlux:availability'));
          }}
          openPrivacy={() => setPrivacy(true)}
        />
      )}
      {login && (
        <Dialog
          title={login === 'patient' ? t.patientAccount : t.loginTitle}
          onClose={() => setLogin(false)}
          className="login-dialog"
        >
          {login === 'staff' && <p className="dialog-subtitle">{t.loginText}</p>}
          {user ? (
            <div className="notice">
              <p>
                {t[user.role]} · {user.phone}
              </p>
              {user.role === 'patient' && (
                <>
                  <Button
                    onClick={() => {
                      setLogin(false);
                      location.hash = 'account';
                    }}
                  >
                    {t.patientAccount}
                  </Button>
                </>
              )}
              {user.role !== 'patient' && (
                <Button
                  onClick={() => {
                    setWorkspace(true);
                    setLogin(false);
                  }}
                >
                  {t.workspace}
                  <ArrowRight size={16} />
                </Button>
              )}
              <Button variant="secondary" onClick={logout}>
                <LogOut size={18} />
                {t.logout}
              </Button>
            </div>
          ) : login === 'patient' ? (
            <>
              {catalog?.telegramOtp ? (
                <>
                  <TelegramLogin onUser={signedIn} />
                  <details className="phone-alternative">
                    <summary>{t.loginByPhone}</summary>
                    <PhoneAuth onUser={signedIn} demo={catalog?.demo} telegram />
                  </details>
                </>
              ) : (
                <PhoneAuth onUser={signedIn} demo={catalog?.demo} />
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setLogin('staff');
                  setLoginError('');
                }}
              >
                <BriefcaseMedical size={17} />
                {t.staff}
              </button>
            </>
          ) : (
            <PhoneAuth
              user={null}
              onUser={setUser}
              initialPhone={demoPhone}
              staff
              demo={catalog?.demo}
              onComplete={(u) => {
                if (u.role === 'patient') setLoginError(t.staffOnly);
                else {
                  setWorkspace(true);
                  setLogin(false);
                }
              }}
            />
          )}{' '}
          {loginError && (
            <p className="error" role="alert">
              {loginError}
            </p>
          )}
          {login === 'staff' && catalog?.demo && !user && (
            <div className="demo-accounts">
              <p>{t.quickAccess}</p>
              {[
                ['receptionist', '01'],
                ['doctor', '02'],
                ['lawyer', '03'],
                ['admin', '04'],
              ].map(([role, n]) => (
                <button key={role} onClick={() => setDemoPhone(`+770000000${n}`)}>
                  {t[role]}
                  <span>…{n}</span>
                </button>
              ))}
            </div>
          )}
        </Dialog>
      )}
      {profile && (
        <Dialog
          title={profile.name[safeLocale]}
          onClose={() => setProfile(null)}
          className="profile-dialog"
        >
          <Avatar doctor={profile} />
          <p className="eyebrow">
            {profile.specialty[safeLocale]} · {profile.experience} {t.experience}
          </p>
          <p>{t.doctorBio}</p>
          <h3>{t.doctorServices}</h3>
          <ul>
            {catalog.services
              .filter((s) => profile.services.includes(s.id))
              .map((s) => (
                <li key={s.id}>{s.name[safeLocale]}</li>
              ))}
          </ul>
          <Button
            onClick={() => {
              setBooking({ doctorId: profile.id, serviceId: profile.services[0] });
              setProfile(null);
            }}
          >
            <CalendarPlus size={19} />
            {t.book}
          </Button>
        </Dialog>
      )}
      {privacy && <Privacy onClose={() => setPrivacy(false)} user={user} t={t} />}
    </LocaleContext.Provider>
  );
}
function Privacy({ onClose, user, t }) {
  const [message, setMessage] = useState(''),
    [error, setError] = useState(null);
  async function unlink() {
    try {
      await api('/telegram/link', { method: 'DELETE', body: {} });
      setMessage(t.unlinked);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Dialog title={t.privacyTitle} onClose={onClose} className="privacy-dialog">
      <p>{t.privacyText}</p>
      <p>{t.privacyTelegram}</p>
      <p>{t.privacyExtra}</p>
      <p>{t.privacyContact}</p>
      {user?.role === 'patient' && (
        <Button variant="secondary" onClick={unlink}>
          {t.unlinkTelegram}
        </Button>
      )}
      <p role="status">{message}</p>
      <ErrorMessage error={error} />
      <Button onClick={onClose}>
        {t.close}
        <Check size={16} />
      </Button>
    </Dialog>
  );
}
