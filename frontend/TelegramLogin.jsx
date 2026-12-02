import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Send } from 'lucide-react';
import { api } from './api';
import { useLocale } from './i18n';
import { Button, ErrorMessage } from './components';

export default function TelegramLogin({ onUser }) {
  const { t } = useLocale();
  const [request, setRequest] = useState(null),
    [lastFour, setLastFour] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function begin() {
    setBusy(true);
    setError(null);
    try {
      const value = await api('/auth/telegram/request', { method: 'POST', body: {} });
      if (active.current) {
        setRequest(value);
        setLastFour('');
      } else discard(value);
    } catch (e) {
      if (active.current) setError(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  function discard(value) {
    void api('/auth/telegram/cancel', { method: 'POST', body: { secret: value.secret } }).catch(
      () => {},
    );
  }
  useEffect(() => {
    if (!request) return;
    return () => discard(request);
  }, [request]);
  useEffect(() => {
    if (!request) return;
    let stopped = false,
      timer;
    async function poll() {
      try {
        if (Date.now() >= Date.parse(request.expiresAt))
          throw Object.assign(new Error(), { code: 'TELEGRAM_LOGIN_EXPIRED' });
        const value = await api('/auth/telegram/status', {
          method: 'POST',
          body: { secret: request.secret },
        });
        if (stopped) return;
        setError(null);
        if (value.status === 'approved') setLastFour(value.lastFour);
      } catch (e) {
        if (stopped) return;
        setError(e);
        if (e.code === 'TELEGRAM_LOGIN_EXPIRED') {
          setRequest(null);
          setLastFour('');
          return;
        }
      }
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [request]);
  async function finish() {
    setBusy(true);
    try {
      const value = await api('/auth/telegram/finish', {
        method: 'POST',
        body: { secret: request.secret },
      });
      onUser(value.user);
    } catch (e) {
      setError(e);
      if (e.code === 'TELEGRAM_LOGIN_EXPIRED') setRequest(null);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <div className="telegram-login">
      {!request ? (
        <Button type="button" busy={busy} onClick={begin}>
          <Send size={16} />
          {t.telegramLogin}
        </Button>
      ) : lastFour ? (
        <>
          <p role="status">
            {t.telegramApproved} <strong>•••• {lastFour}</strong>
          </p>
          <Button type="button" busy={busy} onClick={finish}>
            {t.next}
          </Button>
        </>
      ) : (
        <>
          <a className="btn btn-primary" href={request.url} target="_blank" rel="noreferrer">
            {t.openTelegram}
            <ArrowUpRight size={17} />
          </a>
          <p role="status">
            {t.telegramMatch} <strong>{request.match}</strong>
          </p>
          <details>
            <summary>{t.alreadyInBot}</summary>
            <p>
              {t.pairInstructions} <strong>{request.pairing.match(/.{3}/g).join(' ')}</strong>
            </p>
          </details>
        </>
      )}
      {request && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => {
            setRequest(null);
            setLastFour('');
            setError(null);
          }}
        >
          {t.cancel}
        </button>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}
