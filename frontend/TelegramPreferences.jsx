import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { api } from './api';
import { useLocale } from './i18n';
import { Button, ErrorMessage } from './components';

export default function TelegramPreferences() {
  const { t } = useLocale();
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
  return (
    <div className="telegram-preferences">
      {prefs && (
        <>
          <p role="status">{prefs.enabled ? t.telegramOn : t.telegramOff}</p>
          {url ? (
            <>
              <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">
                {t.openTelegram}
              </a>
              <p className="fine">{t.telegramInstructions}</p>
              <button type="button" className="text-button" onClick={change} disabled={busy}>
                {t.retry}
              </button>
            </>
          ) : (
            <Button type="button" busy={busy} variant="secondary" onClick={change}>
              <Send size={16} />
              {prefs.enabled ? t.turnOffTelegram : t.turnOnTelegram}
            </Button>
          )}
        </>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}
