// The optional AI assistant in the interface: a panel on item pages
// (summarize, suggest links) and its status in Settings (the chat is in
// chat.tsx). Everything here is hidden while the assistant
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

/** "Sends this to api.anthropic.com" / "Runs on this computer". */
function PrivacyNote({ text }: { text: 'ai.sendsNote' }) {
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
