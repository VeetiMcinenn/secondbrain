// The optional AI assistant in the interface: a panel on item pages
// (summarize, suggest links), the Ask page (questions over your own data)
// and its status in Settings. Everything here is hidden while the assistant
// is off; nothing is sent until a button is pressed.
import { useState } from 'react';
import type { Item } from '../../core/types.ts';
import { api } from '../app/api.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { Icon } from './Icon.tsx';
import { MarkdownView } from './MarkdownView.tsx';

interface Suggestion {
  id: string;
  title: string;
  type: string;
  reason: string;
}

interface Answer {
  question: string;
  answer: string;
  sources: { id: string; title: string; type: string }[];
  searched: number;
}

/** "Sends this to api.anthropic.com" / "Runs on this computer". */
function PrivacyNote({ text }: { text: 'ai.sendsNote' | 'ai.sendsQuestion' }) {
  const { t } = useI18n();
  const ai = useStore().ai;
  return <p className="muted small ai-privacy">{ai.local ? t('ai.local', { host: ai.host ?? '' }) : t(text, { host: ai.host ?? '' })}</p>;
}

/** On item pages: summarize and suggest links. */
export function AssistantPanel({ item }: { item: Item }) {
  const { t } = useI18n();
  const s = useStore();
  const [busy, setBusy] = useState<'summary' | 'links' | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  if (!s.ai.enabled || item.type === 'journal') return null;
  const words = item.body.trim() ? item.body.trim().split(/\s+/).length : 0;

  const run = async (kind: 'summary' | 'links') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'summary') setSummary((await api<{ summary: string }>('POST', '/api/ai/summarize', { id: item.id })).summary);
      else setSuggestions((await api<{ suggestions: Suggestion[] }>('POST', '/api/ai/links', { id: item.id })).suggestions);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const addSummary = () => {
    if (!summary) return;
    const heading = `## ${t('ai.summaryHeading')}`;
    store.update(item.id, { body: `${item.body.trimEnd()}${item.body.trim() ? '\n\n' : ''}${heading}\n\n${summary.trim()}\n` });
    setSummary(null);
    toast(t('ai.summaryAdded'));
  };

  const link = (suggestion: Suggestion) => {
    store.addLink(item.id, 'related', { id: suggestion.id });
    setLinked((prev) => new Set(prev).add(suggestion.id));
  };

  return (
    <section className="panel assistant-panel">
      <h3>
        <Icon name="sparkle" size={14} /> {t('ai.title')}
      </h3>
      <div className="assistant-actions">
        {words >= 40 && (
          <button className="button ghost small" disabled={busy !== null} onClick={() => void run('summary')}>
            {busy === 'summary' ? t('ai.thinking') : t('ai.summarize')}
          </button>
        )}
        <button className="button ghost small" disabled={busy !== null} onClick={() => void run('links')}>
          {busy === 'links' ? t('ai.thinking') : t('ai.suggestLinks')}
        </button>
      </div>
      <PrivacyNote text="ai.sendsNote" />
      {error && <p className="warn-text">{error}</p>}
      {summary && (
        <div className="assistant-result">
          <MarkdownView body={summary} />
          <div className="dialog-actions">
            <button className="button ghost small" onClick={() => setSummary(null)}>
              {t('ai.dismiss')}
            </button>
            <button className="button small" onClick={addSummary}>
              {t('ai.addSummary')}
            </button>
          </div>
        </div>
      )}
      {suggestions && (
        <div className="assistant-result">
          {suggestions.length === 0 ? (
            <p className="muted">{t('ai.noLinks')}</p>
          ) : (
            <ul className="rows compact">
              {suggestions.map((sug) => {
                const target = s.get(sug.id);
                return (
                  <li key={sug.id} className="row">
                    <Icon name={sug.type as 'note'} size={14} />
                    <div className="row-main">
                      <div className="row-title">
                        <a href={`#${itemPath(sug.id)}`}>{target?.title ?? sug.title}</a>
                      </div>
                      {sug.reason && <div className="row-meta">{sug.reason}</div>}
                    </div>
                    {linked.has(sug.id) ? (
                      <span className="muted small">{t('ai.linked')}</span>
                    ) : (
                      <button className="button ghost small" onClick={() => link(sug)}>
                        <Icon name="link" size={13} /> {t('ai.link')}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** #/ask: questions over your own notes, tasks and calendar. */
export function AskView() {
  const { t } = useI18n();
  const s = useStore();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [error, setError] = useState<string | null>(null);

  if (!s.ai.enabled) {
    return (
      <div className="view narrow ask-page">
        <header className="view-header">
          <h1>{t('ai.askTitle')}</h1>
        </header>
        <AiStatus />
      </div>
    );
  }

  const ask = async () => {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<Omit<Answer, 'question'>>('POST', '/api/ai/ask', { question: q });
      setAnswers((prev) => [{ question: q, ...res }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view narrow ask-page">
      <header className="view-header">
        <h1>{t('ai.askTitle')}</h1>
      </header>
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <textarea
          autoFocus
          rows={2}
          value={question}
          placeholder={t('ai.askPlaceholder')}
          aria-label={t('ai.askTitle')}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void ask();
            }
          }}
        />
        <button className="button" disabled={busy || !question.trim()}>
          <Icon name="sparkle" size={14} /> {busy ? t('ai.thinking') : t('ai.ask')}
        </button>
      </form>
      <PrivacyNote text="ai.sendsQuestion" />
      {error && <p className="warn-text">{error}</p>}
      {answers.length === 0 && !busy && <p className="muted ask-examples">{t('ai.examples')}</p>}
      {answers.map((a, i) => (
        <section key={answers.length - i} className="panel ask-answer">
          <h3>{a.question}</h3>
          <MarkdownView body={a.answer} />
          {a.sources.length > 0 && (
            <div className="ask-sources">
              <span className="muted small">{t('ai.sources')}</span>
              {a.sources.map((src) => (
                <a key={src.id} className="chip" href={`#${itemPath(src.id)}`}>
                  <Icon name={src.type as 'note'} size={12} /> {s.get(src.id)?.title ?? src.title}
                </a>
              ))}
            </div>
          )}
          {a.sources.length === 0 && <p className="muted small">{t('ai.searched', { n: a.searched })}</p>}
        </section>
      ))}
    </div>
  );
}

/** Settings → AI assistant: on or off, and how to change it. */
export function AiStatus() {
  const { t } = useI18n();
  const ai = useStore().ai;
  return (
    <section className="panel ai-status">
      <h3>
        <Icon name="sparkle" size={14} /> {t('ai.title')}
      </h3>
      {ai.enabled ? (
        <>
          <p>{t('ai.on', { provider: ai.provider ?? '', model: ai.model ?? '', host: ai.host ?? '' })}</p>
          <p className="muted">{ai.local ? t('ai.local', { host: ai.host ?? '' }) : t('ai.onPrivacy', { host: ai.host ?? '' })}</p>
        </>
      ) : (
        <>
          <p>{t('ai.off')}</p>
          {ai.problem && <p className="warn-text">{ai.problem}</p>}
          <p className="muted">{t('ai.howTo')}</p>
        </>
      )}
    </section>
  );
}
