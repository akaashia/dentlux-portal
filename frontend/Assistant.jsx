import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, MessageCircle, Send } from 'lucide-react';
import { api } from './api';
import { Button, Dialog, ErrorMessage } from './components';
import { useLocale } from './i18n';
import './assistant.css';

export default function Assistant({ onBook }) {
  const { locale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState(null);
  const log = useRef(null);
  const questionId = useId();

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, pending, turns]);

  async function send(text) {
    const question = text.trim();
    if (!question || pending) return;
    setDraft('');
    setPending(question);
    setError(null);
    try {
      const { answer } = await api('/assistant', {
        method: 'POST',
        body: {
          locale,
          question,
          previousQuestions: turns.slice(-3).map((turn) => turn.question),
        },
      });
      setTurns((previous) => [...previous, { question, answer }]);
    } catch (failure) {
      setError(failure);
      setDraft(question);
    } finally {
      setPending('');
    }
  }

  return (
    <>
      <Button
        className="assistant-launcher"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <MessageCircle size={20} aria-hidden="true" />
        {t.assistantTitle}
      </Button>
      {open && (
        <Dialog
          title={t.assistantTitle}
          onClose={() => setOpen(false)}
          className="assistant-dialog"
        >
          <p className="assistant-intro">{t.assistantIntro}</p>
          <div ref={log} className="assistant-log" role="log" aria-label={t.assistantConversation}>
            {turns.length === 0 && !pending && (
              <div className="assistant-suggestions">
                {t.assistantSuggestions.map((text) => (
                  <button type="button" key={text} onClick={() => send(text)}>
                    {text}
                  </button>
                ))}
              </div>
            )}
            {turns.map(({ question, answer }, index) => (
              <Fragment key={index}>
                <p className="assistant-message visitor-message">{question}</p>
                <p className="assistant-message">{answer}</p>
              </Fragment>
            ))}
            {pending && (
              <>
                <p className="assistant-message visitor-message">{pending}</p>
                <p className="assistant-message assistant-pending" role="status">
                  {t.assistantWaiting}
                </p>
              </>
            )}
          </div>
          <form
            className="assistant-form"
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
          >
            <label htmlFor={questionId}>{t.assistantQuestion}</label>
            <div className="assistant-compose">
              <textarea
                id={questionId}
                value={draft}
                rows={2}
                maxLength={400}
                disabled={Boolean(pending)}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form.requestSubmit();
                  }
                }}
              />
              <Button type="submit" busy={Boolean(pending)} disabled={!draft.trim()}>
                <Send size={17} aria-hidden="true" />
                {t.assistantSend}
              </Button>
            </div>
            <p className="assistant-privacy">{t.assistantPrivacy}</p>
            <ErrorMessage error={error} />
          </form>
          <button
            type="button"
            className="text-button assistant-book"
            onClick={() => {
              setOpen(false);
              onBook();
            }}
          >
            {t.book}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </Dialog>
      )}
    </>
  );
}
