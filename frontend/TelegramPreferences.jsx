import { useEffect, useState } from 'react';
import { BellOff, BellRing, Unlink, RefreshCw, Send } from 'lucide-react';
import { api } from './api';
import { useLocale } from './i18n';
import { Button, ErrorMessage } from './components';

export default function TelegramPreferences({ allowDisconnect = false, onChange }) {
  const { t, locale } = useLocale();
  const [prefs, setPrefs] = useState(null),
    [url, setUrl] = useState(''),
    [error, setError] = useState(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const result = await api('/telegram/preferences');
        if (active) {
          setPrefs(result);
          setError(null);
          if (result.enabled) setUrl('');
        }
      } catch (e) {
        if (active) setError(e);
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function change() {
    setBusy(true);
    setError(null);
    try {
      if (prefs.enabled || prefs.identity) {
        const result = await api('/telegram/preferences', {
          method: 'PUT',
          body: { enabled: !prefs.enabled },
        });
        setPrefs({ ...prefs, ...result });
        onChange?.();
        setUrl('');
      } else {
        const link = await api('/telegram/link', { method: 'POST', body: {} });
        if (link.available) setUrl(link.url);
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    if (
      !window.confirm(
        locale === 'ru'
          ? 'Отключить вход и уведомления через Telegram?'
          : 'Telegram арқылы кіруді және хабарламаларды өшіру керек пе?',
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      await api('/telegram/link', { method: 'DELETE', body: {} });
      setPrefs({ identity: false, enabled: false });
      setUrl('');
      onChange?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="telegram-preferences">
      {prefs && (
        <>
          <p role="status">{prefs.enabled ? t.telegramOn : t.telegramOff}</p>
          {url ? (
            <>
              <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">
                <Send size={18} />
                {t.openTelegram}
              </a>
              <p className="fine">{t.telegramInstructions}</p>
              <button type="button" className="text-button" onClick={change} disabled={busy}>
                <RefreshCw size={16} />
                {t.retry}
              </button>
            </>
          ) : (
            <Button type="button" busy={busy} variant="secondary" onClick={change}>
              {prefs.enabled ? <BellOff size={18} /> : <BellRing size={18} />}
              {prefs.enabled ? t.turnOffTelegram : t.turnOnTelegram}
            </Button>
          )}
        </>
      )}
      {allowDisconnect && (prefs?.identity || prefs?.enabled) && (
        <button type="button" className="text-button" disabled={busy} onClick={disconnect}>
          <Unlink size={16} />
          {locale === 'ru' ? 'Отключить Telegram' : 'Telegram байланысын үзу'}
        </button>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}
