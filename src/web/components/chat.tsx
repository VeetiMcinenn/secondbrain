// #/ask: chat with the assistant. Replies can contain cards: lists of events
// and tasks grouped by day, items the assistant created (with Open and
// Undo), and removals or light changes it proposed, which happen only when
// you press Confirm (then with Restore). Everything it mentions links to the item, or to the day in the
// calendar for subscribed events. The conversation is kept on this device
// (localStorage) until you start a new chat.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAX_USER_CHARS, type ChatEntry, type ChatMessage, type ChatPart, type LightChange } from '../../core/chat.ts';
import type { ItemType } from '../../core/types.ts';
import { api, ApiError } from '../app/api.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { itemPath } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { dueLabel, relativeDay, timeLabel, type Lang } from '../lib/format.ts';
import { AiStatus } from './assistant.tsx';
import { hue } from './hue.tsx';
import { Icon, TYPE_ICON } from './Icon.tsx';
import { MarkdownView } from './MarkdownView.tsx';
import { TaskCheckbox } from './tasks.tsx';

const STORAGE_KEY = 'sb.chat.v1';
/** How much of the conversation goes to the server with each message. */
const SEND_LAST = 20;

type ConfirmPart = Extract<ChatPart, { kind: 'confirm' }>;

const textOf = (m: ChatMessage): string => m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('\n');
/** A message of yours the server would refuse (too long) never stays in the conversation. */
const fits = (m: ChatMessage): boolean => m.role !== 'user' || textOf(m).length <= MAX_USER_CHARS;

function loadChat(): ChatMessage[] {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(data) ? (data as ChatMessage[]).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && Array.isArray(m.parts)).filter(fits) : [];
  } catch {
    return [];
  }
}

function saveChat(messages: ChatMessage[]): void {
  try {
    if (messages.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-100)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage full or off: the chat still works for this visit.
  }
}

const STARTERS: MessageKey[] = ['chat.starter1', 'chat.starter2', 'chat.starter3', 'chat.starter4'];

export function ChatView() {
  const { t } = useI18n();
  const s = useStore();
  const [messages, setMessages] = useState<ChatMessage[]>(loadChat);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  /** The last send's problem; without retry when the turn already changed something (or the message was refused). */
  const [error, setError] = useState<{ text: string; retry: boolean; note?: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    saveChat(messages);
  }, [messages]);
  // A block body: scroll methods return a Promise in newer browsers, and React would call it as a cleanup.
  useLayoutEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, busy, error]);
  // The text box grows with what you type, up to about eight lines.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
  }, [draft]);

  if (!s.ai.enabled) {
    return (
      <div className="view narrow">
        <header className="view-header">
          <h1>{t('chat.title')}</h1>
        </header>
        <AiStatus />
      </div>
    );
  }

  const send = async (text: string, history = messages): Promise<void> => {
    const content = text.trim();
    if (!content || busy) return;
    if (content.length > MAX_USER_CHARS) {
      setError({ text: t('chat.tooLong', { n: MAX_USER_CHARS }), retry: false });
      return;
    }
    const mine: ChatMessage = { role: 'user', parts: [{ kind: 'text', text: content }], at: new Date().toISOString() };
    const next = [...history.filter(fits), mine];
    setMessages(next);
    setDraft('');
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: ChatMessage; error?: { code: 'provider' | 'steps'; message: string } }>('POST', '/api/ai/chat', { messages: next.slice(-SEND_LAST) });
      setMessages([...next, res.message]);
      // The turn ended early but changed things: show what was done, and do not offer to repeat it.
      if (res.error) setError({ text: res.error.code === 'steps' ? t('chat.tooManySteps') : res.error.message, retry: false, note: t('chat.partial') });
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        // Refused (e.g. too long): it leaves the conversation, and goes back to the text box.
        setMessages(history);
        setDraft(content);
        setError({ text: err.message, retry: false });
      } else {
        setError({ text: (err as Error).message, retry: true });
      }
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  /** After an error: send the last message again. */
  const retry = (): void => {
    const last = messages.at(-1);
    if (!last || last.role !== 'user') return;
    void send(textOf(last), messages.slice(0, -1));
  };

  /** A confirmation card's new state (done or cancelled), kept with the conversation. */
  const updatePart = (message: ChatMessage, index: number, part: ChatPart): void => {
    setMessages((all) => all.map((m) => (m === message ? { ...m, parts: m.parts.map((p, i) => (i === index ? part : p)) } : m)));
  };

  const newChat = (): void => {
    setMessages([]);
    setError(null);
    setDraft('');
    input.current?.focus();
  };

  return (
    <div className="view narrow chat-view">
      <header className="view-header chat-header">
        <h1>
          <Icon name="sparkle" size={20} /> {t('chat.title')}
        </h1>
        <span className="spacer" />
        {messages.length > 0 && (
          <button className="button ghost small" onClick={newChat} disabled={busy}>
            <Icon name="plus" size={14} /> {t('chat.newChat')}
          </button>
        )}
      </header>

      <div className="chat-log" aria-live="polite">
        {messages.length === 0 && !busy && (
          <div className="chat-empty">
            <p>{t('chat.hello')}</p>
            <div className="chat-starters">
              {STARTERS.map((key) => (
                <button key={key} className="chip" onClick={() => void send(t(key))}>
                  {t(key)}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? <UserBubble key={i} message={m} /> : <AssistantMessage key={i} message={m} onUpdate={(index, part) => updatePart(m, index, part)} />,
        )}
        {busy && (
          <div className="chat-row assistant">
            <Avatar />
            <div className="chat-bubble typing" aria-label={t('ai.thinking')}>
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        {error && !busy && (
          <div className="chat-row assistant">
            <Avatar />
            <div className="chat-bubble error">
              <p className="warn-text">{error.text}</p>
              {error.note && <p className="muted small">{error.note}</p>}
              {error.retry && (
                <button className="button ghost small" onClick={retry}>
                  {t('chat.retry')}
                </button>
              )}
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <textarea
          ref={input}
          autoFocus
          rows={1}
          value={draft}
          placeholder={t('chat.placeholder')}
          aria-label={t('chat.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        <button className="button primary chat-send" disabled={busy || !draft.trim()} aria-label={t('chat.send')}>
          <Icon name="right" size={16} />
        </button>
      </form>
      <p className="muted small chat-privacy">{s.ai.local ? t('ai.local', { host: s.ai.host ?? '' }) : t('chat.sends', { host: s.ai.host ?? '' })}</p>
    </div>
  );
}

/** The icon for an item type; subscribed events and unknown types look like events. */
const typeIcon = (type: string) => TYPE_ICON[type as ItemType] ?? TYPE_ICON.event;

function Avatar() {
  return (
    <div className="chat-avatar" aria-hidden="true">
      <Icon name="sparkle" size={14} />
    </div>
  );
}

function UserBubble({ message }: { message: ChatMessage }) {
  return (
    <div className="chat-row user">
      <div className="chat-bubble">{textOf(message)}</div>
    </div>
  );
}

function AssistantMessage({ message, onUpdate }: { message: ChatMessage; onUpdate: (index: number, part: ChatPart) => void }) {
  return (
    <div className="chat-row assistant">
      <Avatar />
      <div className="chat-parts">
        {message.parts.map((part, i) => (
          <Part key={i} part={part} onUpdate={(next) => onUpdate(i, next)} />
        ))}
      </div>
    </div>
  );
}

function Part({ part, onUpdate }: { part: ChatPart; onUpdate: (part: ChatPart) => void }) {
  if (part.kind === 'text') {
    return (
      <div className="chat-bubble">
        <MarkdownView body={part.text} />
      </div>
    );
  }
  if (part.kind === 'items') return <ItemsCard title={part.title} entries={part.entries} />;
  if (part.kind === 'created') return <CreatedCard id={part.id} itemType={part.itemType} title={part.title} />;
  if (part.kind === 'deleted') return <DeletedCard id={part.id} itemType={part.itemType} title={part.title} occurrence={part.occurrence} />;
  if (part.kind === 'lights') return <LightsCard changes={part.changes} warnings={part.warnings} />;
  if (part.kind === 'confirm') return <ConfirmCard part={part} onUpdate={onUpdate} />;
  return null;
}

// ── Cards ──────────────────────────────────────────────────────────────

const dayOf = (e: ChatEntry): string => (e.start ?? e.due ?? '').slice(0, 10);
const sortKey = (e: ChatEntry): string => e.start ?? e.due ?? '9999';

/** Events and tasks grouped by day, in time order; undated items last. */
function ItemsCard({ title, entries }: { title: string | null; entries: ChatEntry[] }) {
  const { t, lang } = useI18n();
  const s = useStore();
  const today = s.today();
  const groups = new Map<string, ChatEntry[]>();
  for (const e of [...entries].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
    const day = dayOf(e);
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  const several = groups.size > 1 || !title;
  return (
    <section className="chat-card items-card">
      {title && <h4>{title}</h4>}
      {[...groups.entries()].map(([day, list]) => (
        <div key={day || 'none'} className="chat-day">
          {several && <div className="chat-day-label">{day ? relativeDay(day, today, lang) : t('chat.noDate')}</div>}
          <ul>
            {list.map((e, i) => (
              <EntryRow key={`${e.id ?? e.title}-${e.start ?? ''}-${i}`} entry={e} today={today} lang={lang} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function EntryRow({ entry, today, lang }: { entry: ChatEntry; today: string; lang: Lang }) {
  const { t } = useI18n();
  const s = useStore();
  const live = entry.id ? s.get(entry.id) : undefined;
  if (entry.id && live?.deletedAt) return null;
  const title = live?.title ?? entry.title;
  const day = dayOf(entry);
  const href = entry.id ? `#${itemPath(entry.id)}` : day ? `#/calendar/day/${day}` : undefined;
  let when = '';
  if (entry.start) {
    if (entry.start.length <= 10) when = t('chat.allDay');
    else when = entry.end && entry.end.length > 10 && entry.end.slice(0, 10) === entry.start.slice(0, 10) ? `${timeLabel(entry.start, lang)}–${timeLabel(entry.end, lang)}` : timeLabel(entry.start, lang);
  } else if (entry.due) {
    when = entry.due.length > 10 ? timeLabel(entry.due, lang) : t('chat.due');
  }
  const overdue = entry.type === 'task' && entry.due && entry.due.slice(0, 10) < today && live?.status !== 'done';
  return (
    <li className={`chat-entry${live?.status === 'done' ? ' done' : ''}`}>
      <span className="chat-when">{when}</span>
      <span className="chat-icon">{live && live.type === 'task' ? <TaskCheckbox task={live} /> : <Icon name={typeIcon(entry.type)} size={14} />}</span>
      <span className="chat-entry-main">
        {href ? <a href={href}>{title}</a> : title}
        <span className="chat-entry-meta">
          {overdue && <span className="warn-text">{dueLabel(entry.due!, today, lang)}</span>}
          {entry.location && (
            <span>
              <Icon name="pin" size={11} /> {entry.location.split('\n')[0]}
            </span>
          )}
          {entry.calendar && <span className="chat-calendar">{entry.calendar}</span>}
        </span>
      </span>
    </li>
  );
}

function CreatedCard({ id, itemType, title }: { id: string; itemType: string; title: string }) {
  const { t, lang } = useI18n();
  const s = useStore();
  const item = s.get(id);
  const gone = !item || !!item.deletedAt;
  const label = (['task', 'event', 'note'].includes(itemType) ? `chat.created.${itemType}` : 'chat.created.other') as MessageKey;
  const today = s.today();
  const place = typeof item?.props.location === 'string' ? item.props.location : '';
  const when = item?.type === 'event' && item.start ? (item.start.length > 10 ? dueLabel(item.start, today, lang) : relativeDay(item.start, today, lang)) : item?.due ? dueLabel(item.due, today, lang) : null;
  return (
    <section className={`chat-card created-card${gone ? ' gone' : ''}`}>
      <Icon name={typeIcon(itemType)} size={16} />
      <div className="created-main">
        <div className="muted small">{gone ? t('chat.removed') : t(label)}</div>
        {gone ? <s>{title}</s> : <a href={`#${itemPath(id)}`}>{item.title}</a>}
        {!gone && (when || place) && (
          <div className="muted small">
            {[when, place.split('\n')[0]].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
      {!gone && (
        <div className="created-actions">
          <a className="button ghost small" href={`#${itemPath(id)}`}>
            <Icon name="open" size={13} /> {t('chat.open')}
          </a>
          <button className="button ghost small" onClick={() => store.remove(id)}>
            <Icon name="undo" size={13} /> {t('chat.undo')}
          </button>
        </div>
      )}
    </section>
  );
}

/** Moved to the trash (or one occurrence skipped), with Restore. */
function DeletedCard({ id, itemType, title, occurrence }: { id: string; itemType: string; title: string; occurrence: string | null }) {
  const { t, lang } = useI18n();
  const s = useStore();
  const item = s.get(id);
  const today = s.today();
  // Restored when the occurrence is no longer skipped, or the item is back from the trash.
  const restored = !!item && (occurrence ? !item.exdates.includes(occurrence) && !item.deletedAt : !item.deletedAt);
  const restore = (): void => {
    if (occurrence) {
      if (item) store.update(id, { exdates: item.exdates.filter((x) => x !== occurrence) });
    } else {
      // Trashed items are not in the browser's copy; the server restores it and the store reloads.
      store.restore(id);
    }
  };
  const when = occurrence ? (occurrence.length > 10 ? dueLabel(occurrence, today, lang) : relativeDay(occurrence, today, lang)) : null;
  return (
    <section className={`chat-card created-card deleted-card${restored ? '' : ' gone'}`}>
      <Icon name={restored ? typeIcon(itemType) : 'trash'} size={16} />
      <div className="created-main">
        <div className="muted small">{restored ? t('chat.restored') : occurrence ? t('chat.deletedOne') : t('chat.deleted')}</div>
        {restored ? <a href={`#${itemPath(id)}`}>{item?.title ?? title}</a> : <s>{title}</s>}
        {when && <div className="muted small">{when}</div>}
      </div>
      {!restored && (item || !occurrence) && (
        <div className="created-actions">
          <button className="button ghost small" onClick={restore}>
            <Icon name="undo" size={13} /> {t('chat.restore')}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Removals and light changes the assistant proposed: nothing happens until
 * you press Confirm (one tap for all of them), and then the app makes them
 * through its usual API, as if you had done it yourself.
 */
function ConfirmCard({ part, onUpdate }: { part: ConfirmPart; onUpdate: (part: ChatPart) => void }) {
  const { t } = useI18n();
  const s = useStore();
  const [working, setWorking] = useState(false);
  const deletes = part.actions.filter((a) => a.kind === 'delete');
  const lights = part.actions.filter((a) => a.kind === 'lights');

  if (part.status === 'done') {
    return (
      <>
        {deletes.map((a, i) => (
          <DeletedCard key={i} id={a.id} itemType={a.itemType} title={a.title} occurrence={a.occurrence} />
        ))}
        {lights.length > 0 && <LightsCard changes={lights.map((a) => a.change)} warnings={part.warnings} />}
      </>
    );
  }

  const confirm = async (): Promise<void> => {
    setWorking(true);
    const warnings: string[] = [];
    for (const a of part.actions) {
      if (a.kind === 'delete') {
        const item = s.get(a.id);
        if (!item || item.deletedAt) warnings.push(t('chat.confirm.gone', { title: a.title }));
        else if (a.occurrence) store.update(a.id, { exdates: [...new Set([...item.exdates, a.occurrence])] });
        else store.remove(a.id);
      } else {
        const result = await hue.confirmed(t, a.endpoint, a.id, a.command);
        if (result === null) warnings.push(t('chat.confirm.failed', { name: a.change.what === 'all' ? t('chat.lights.all') : a.change.name }));
        else warnings.push(...result);
      }
    }
    setWorking(false);
    onUpdate({ ...part, status: 'done', warnings: warnings.slice(0, 5) });
  };

  const line = (a: ConfirmPart['actions'][number]): string => {
    if (a.kind === 'delete') return a.occurrence ? t('chat.confirm.deleteOne', { title: a.title }) : t('chat.confirm.delete', { title: a.title });
    const c = a.change;
    const name = c.what === 'all' ? t('chat.lights.all') : c.name;
    if (c.what === 'scene') return `${name}: ${t('chat.lights.scene', { scene: c.scene ?? '' })}`;
    return `${name}: ${c.on === false ? t('chat.lights.off') : c.brightness !== null ? t('chat.lights.onAt', { n: c.brightness }) : t('chat.lights.on')}`;
  };
  const cancelled = part.status === 'cancelled';
  return (
    <section className={`chat-card confirm-card${cancelled ? ' gone' : ''}`}>
      <h4>
        <Icon name={deletes.length ? 'trash' : 'bulb'} size={13} /> {cancelled ? t('chat.confirm.cancelled') : t('chat.confirm.title')}
      </h4>
      <ul>
        {part.actions.map((a, i) => (
          <li key={i}>{cancelled ? <s>{line(a)}</s> : line(a)}</li>
        ))}
      </ul>
      {!cancelled && (
        <div className="created-actions">
          <button className="button primary small" onClick={() => void confirm()} disabled={working}>
            {t('chat.confirm.ok')}
          </button>
          <button className="button ghost small" onClick={() => onUpdate({ ...part, status: 'cancelled' })} disabled={working}>
            {t('chat.confirm.cancel')}
          </button>
        </div>
      )}
    </section>
  );
}

/** What the assistant did to the lights, with a link to the Lights page. */
function LightsCard({ changes, warnings }: { changes: LightChange[]; warnings: string[] }) {
  const { t } = useI18n();
  const line = (c: LightChange): string => {
    if (c.what === 'scene') return t('chat.lights.scene', { scene: c.scene ?? '' });
    if (c.on === false) return t('chat.lights.off');
    return c.brightness !== null ? t('chat.lights.onAt', { n: c.brightness }) : t('chat.lights.on');
  };
  return (
    <section className="chat-card lights-card">
      <h4>
        <Icon name="bulb" size={13} /> {t('chat.lights.title')}
      </h4>
      <ul>
        {changes.map((c, i) => (
          <li key={i}>
            <span
              className={`light-swatch${c.on === false ? ' off' : ''}`}
              style={c.on !== false && c.color ? { background: c.color } : undefined}
              aria-hidden="true"
            />
            <span className="light-name">{c.what === 'all' ? t('chat.lights.all') : c.name}</span>
            <span className="muted small">{line(c)}</span>
          </li>
        ))}
      </ul>
      {warnings.map((w, i) => (
        <p key={i} className="warn-text small">
          {w}
        </p>
      ))}
      <a className="muted small" href="#/lights">
        {t('chat.lights.open')} →
      </a>
    </section>
  );
}
