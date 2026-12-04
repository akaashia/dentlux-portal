import { useEffect, useState } from 'react';
import {
  CalendarPlus,
  CalendarDays,
  Clock3,
  ClipboardPlus,
  ChevronDown,
  MapPin,
} from 'lucide-react';
import { api, localDate, shiftDate } from './api';
import { useLocale, clinicDate } from './i18n';
import { Button } from './components';

const money = (value) => value.toLocaleString('ru-RU') + ' ₸';

function Availability({ doctor, book }) {
  const { t, locale } = useLocale();
  const [next, setNext] = useState();
  useEffect(() => {
    let controller;
    async function refresh() {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const today = localDate();
      try {
        for (let i = 0; i < 7; i++) {
          const date = shiftDate(today, i);
          const { slots } = await api(
            '/slots?doctorId=' + encodeURIComponent(doctor.id) + '&date=' + date,
            { signal },
          );
          if (signal.aborted) return;
          const times = slots.filter((s) => s.available).slice(0, 3);
          if (times.length) {
            setNext({ date, times });
            return;
          }
        }
        setNext(null);
      } catch {
        if (!signal.aborted) setNext(null);
      }
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('dentlux:availability', refresh);
    return () => {
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('dentlux:availability', refresh);
    };
  }, [doctor.id]);
  const date =
    next && clinicDate(next.date, locale, { day: 'numeric', month: 'short', weekday: 'short' });
  const options = { doctorId: doctor.id, serviceId: 'consultation' };
  return (
    <div className="clinic-times">
      {next === undefined ? (
        <span>{t.loading}</span>
      ) : next ? (
        <>
          <span>{date}</span>
          <div>
            {next.times.map(({ time }) => (
              <button
                key={time}
                aria-label={[doctor.name[locale], date, time].join(', ')}
                onClick={() => book({ ...options, date: next.date, time })}
              >
                {time}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <button
        className="text-button"
        onClick={() => book({ ...options, date: next?.date || localDate() })}
      >
        <CalendarDays size={17} />
        {t.fullSchedule}
      </button>
    </div>
  );
}

export default function Clinic({ catalog, book, profile }) {
  const { locale, t } = useLocale();
  const [category, setCategory] = useState('all');
  const { clinic, services, doctors } = catalog;
  const first = services.find((s) => s.id === 'consultation');
  return (
    <>
      <section className="clinic-intro container">
        <div className="clinic-copy">
          <h1>
            {t.hero1}
            <br />
            {t.hero2}
          </h1>
          <p>{t.intro}</p>
          <div className="consult-price">
            {t.firstVisit} <strong>{money(first.price)}</strong>
            <span>
              {first.duration} {t.mins}
            </span>
          </div>
          <Button onClick={() => book({})}>
            <CalendarPlus size={21} />
            {t.book}
          </Button>
          <div className="clinic-location">
            <a href="#contacts">
              <MapPin size={17} />
              {clinic.locationReference.address[locale]}
            </a>
            <span>
              <Clock3 size={16} />
              {clinic.hours[locale]}
            </span>
          </div>
        </div>
        <img
          src="/consultation.jpg"
          width="1440"
          height="960"
          alt={t.visitPhoto}
          fetchPriority="high"
        />
      </section>

      <section id="doctors" className="clinic-roster">
        <div className="container">
          <div className="clinic-heading">
            <h2>{t.doctorsTitle}</h2>
            <p>{t.scheduleHint}</p>
          </div>
          {doctors.map((d) => (
            <article className="clinic-specialist" key={d.id}>
              <button
                className="clinic-name"
                onClick={() => profile(d)}
                aria-label={t.doctorAbout + ' — ' + d.name[locale]}
              >
                <strong>{d.name[locale]}</strong>
                <span>
                  {d.specialty[locale]} · {d.experience} {t.experience}
                </span>
              </button>
              <Availability doctor={d} book={book} />
            </article>
          ))}
        </div>
      </section>

      <section id="services" className="clinic-prices container">
        <div className="clinic-heading">
          <h2>{t.servicesTitle}</h2>
          <select
            aria-label={t.navServices}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {['all', ...new Set(services.map((s) => s.category))].map((key) => (
              <option key={key} value={key}>
                {t[key]}
              </option>
            ))}
          </select>
        </div>
        <p>{t.priceHint}</p>
        {services
          .filter((s) => category === 'all' || category === s.category)
          .map((s) => (
            <article key={s.id} className="clinic-service">
              <div>
                <h3>{s.name[locale]}</h3>
                <p>{s.description[locale]}</p>
              </div>
              <span>
                {s.duration} {t.mins}
              </span>
              <strong>{money(s.price)}</strong>
              <button
                className="text-button"
                aria-label={t.choose + ' — ' + s.name[locale]}
                onClick={() => book({ serviceId: s.id })}
              >
                <ClipboardPlus size={17} />
                {t.choose}
              </button>
            </article>
          ))}
      </section>

      <section className="clinic-guide container" id="about">
        <img src="/treatment-room.jpg" width="1280" height="853" alt={t.roomPhoto} loading="lazy" />
        <div>
          <h2>{t.aboutVisit}</h2>
          {t.questions.map(([title, text], i) => (
            <details key={i} open={i === 0}>
              <summary>
                {title}
                <ChevronDown size={19} />
              </summary>
              <p>{text}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
