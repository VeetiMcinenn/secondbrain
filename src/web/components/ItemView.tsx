// The page for a single item: title, type, fields, markdown body with links,
// typed links, children and backlinks. Everything saves automatically.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ITEM_TYPES, statusesFor, type Item, type ItemType, type Link } from '../../core/types.ts';
import { api } from '../app/api.ts';
import { useDebounced, useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { isPlainKey, useKeydown } from '../app/keys.ts';
import { goBack, itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { ago, longDate } from '../lib/format.ts';
import { linkFirstMention, mentionSnippet, unlinkedMentions } from '../lib/links.ts';
import { Editor } from './Editor.tsx';
import { Icon, TYPE_ICON } from './Icon.tsx';
import { PlaceInput, placeProps, type PlaceValue } from './place.tsx';
import { ItemPicker, type Pick } from './ItemPicker.tsx';
import { MarkdownView } from './MarkdownView.tsx';
import { TagInput } from './TagInput.tsx';
import { EmptyState, ItemLink } from './ui.tsx';

/** Which types an item may belong to (its "parent"). */
export const PARENT_TYPES: Record<ItemType, ItemType[]> = {
  note: ['project', 'course', 'note'],
  task: ['project', 'course', 'task'],
  event: ['project', 'course'],
  project: ['project'],
  person: [],
  resource: ['project', 'course'],
  journal: [],
  course: ['period'],
  period: [],
};

const PROP_FIELDS: Partial<Record<ItemType, { key: string; label: MessageKey; kind?: 'url' | 'number' | 'email' | 'place' }[]>> = {
  resource: [
    { key: 'url', label: 'item.props.url', kind: 'url' },
    { key: 'author', label: 'item.props.author' },
  ],
  person: [
    { key: 'email', label: 'item.props.email', kind: 'email' },
    { key: 'phone', label: 'item.props.phone' },
  ],
  course: [
    { key: 'code', label: 'item.props.code' },
    { key: 'credits', label: 'item.props.credits', kind: 'number' },
    { key: 'grade', label: 'item.props.grade' },
  ],
  event: [{ key: 'location', label: 'item.props.location', kind: 'place' }],
};

/** Extra fields for specific types; later milestones register task/event/course editors here. */
export const typeFieldEditors: Partial<Record<ItemType, (props: { item: Item }) => ReactNode>> = {};

/** Panels shown under the body for specific types (subtasks, project tasks…). */
export const itemPanels: Partial<Record<ItemType, (props: { item: Item }) => ReactNode>> = {};

/** Panels shown on every item page, above the backlinks (e.g. the assistant). */
export const itemExtras: ((props: { item: Item }) => ReactNode)[] = [];

export function ItemView({ id }: { id: string }) {
  const s = useStore();
  const { t } = useI18n();
  const item = s.get(id);
  if (!item) {
    return s.ready ? <EmptyState icon="note">{t('item.notFound')}</EmptyState> : null;
  }
  return <ItemPage key={item.id} item={item} />;
}

function ItemPage({ item }: { item: Item }) {
  const s = useStore();
  const { t, typeName, lang } = useI18n();
  const now = useNow();
  const fresh = Date.now() - Date.parse(item.createdAt) < 10_000;
  const [editing, setEditing] = useState(fresh && item.body === '');
  const untitledNew = fresh && (item.title === t('item.untitled') || item.title === 'Untitled');
  const [picker, setPicker] = useState<null | 'parent' | 'link'>(null);
  const [linkType, setLinkType] = useState('related');
  const [file, setFile] = useState<string | null>(null);

  // Title: saved on blur/Enter or after a pause (renames rewrite links elsewhere).
  const [title, setTitle] = useState(item.title);
  const lastTitle = useRef(item.title);
  useEffect(() => {
    if (item.title !== lastTitle.current) {
      if (title === lastTitle.current) setTitle(item.title);
      lastTitle.current = item.title;
    }
  }, [item.title]);
  const saveTitle = useDebounced(() => {
    const next = title.trim();
    if (next && next !== item.title) {
      lastTitle.current = next;
      store.update(item.id, { title: next });
    }
  }, 1200);

  // Body: autosaved shortly after typing stops.
  const [draft, setDraft] = useState(item.body);
  const lastBody = useRef(item.body);
  useEffect(() => {
    if (item.body !== lastBody.current) {
      if (draft === lastBody.current) setDraft(item.body);
      lastBody.current = item.body;
    }
  }, [item.body]);
  const saveBody = useDebounced(() => {
    if (draft !== item.body) {
      lastBody.current = draft;
      store.update(item.id, { body: draft });
    }
  }, 500);

  const setBody = (body: string) => {
    setDraft(body);
    lastBody.current = body;
    store.update(item.id, { body });
  };

  useEffect(() => {
    api<{ file: string | null }>('GET', `/api/items/${item.id}`).then(
      (d) => setFile(d.file),
      () => setFile(null),
    );
  }, [item.id, item.title, item.type, item.inbox]);

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    if (e.key === 'e' && !editing) {
      e.preventDefault();
      setEditing(true);
    }
  });

  const parent = s.get(item.parentId);
  const parentLink = s.linksOf(item.id).find((l) => l.type === 'parent');
  const manualLinks = s.linksOf(item.id).filter((l) => l.type !== 'mention' && l.type !== 'parent');
  const Panel = itemPanels[item.type];
  const children = s.childrenOf(item.id).filter((c) => !Panel || c.type !== 'task');
  const backlinks = s.backlinksOf(item.id).filter((l) => l.type !== 'parent' && l.sourceId !== item.id);
  const fields = PROP_FIELDS[item.type] ?? [];
  const TypeFields = typeFieldEditors[item.type];
  const statuses = statusesFor(item.type);

  const pickParent = (pick: Pick) => {
    setPicker(null);
    if ('item' in pick) store.update(item.id, { parentId: pick.item.id });
    else {
      const created = store.create({ type: PARENT_TYPES[item.type][0], title: pick.create });
      store.update(item.id, { parentId: created.id });
    }
  };

  const pickLink = (pick: Pick) => {
    setPicker(null);
    const type = linkType.trim().toLowerCase() || 'related';
    if ('item' in pick) store.addLink(item.id, type, { id: pick.item.id });
    else store.addLink(item.id, type, { title: pick.create });
  };

  const remove = () => {
    store.remove(item.id);
    goBack(item.type === 'task' ? '/tasks' : '/notes');
  };

  return (
    <article className="item-page">
      <div className="item-toolbar">
        <label className="type-select" title={typeName(item.type)}>
          <Icon name={TYPE_ICON[item.type]} />
          <select value={item.type} onChange={(e) => store.update(item.id, { type: e.target.value as ItemType })}>
            {ITEM_TYPES.filter((type) => type !== 'journal' || item.type === 'journal').map((type) => (
              <option key={type} value={type}>
                {typeName(type)}
              </option>
            ))}
          </select>
        </label>
        {statuses.length > 0 && (
          <select className="status-select" value={item.status ?? ''} onChange={(e) => store.update(item.id, { status: e.target.value })}>
            {statuses.map((st) => (
              <option key={st} value={st}>
                {statusLabel(st, lang)}
              </option>
            ))}
          </select>
        )}
        {item.inbox && (
          <button className="pill accent" onClick={() => store.update(item.id, { inbox: false })} title={t('item.inbox')}>
            <Icon name="archive" size={14} /> {t('item.fileIt')}
          </button>
        )}
        <span className="spacer" />
        <a className="icon-button" href={`#/graph?focus=${encodeURIComponent(item.id)}`} title={t('item.graph')} aria-label={t('item.graph')}>
          <Icon name="graph" size={16} />
        </a>
        <button className="button ghost" onClick={() => setEditing((v) => !v)} title={editing ? 'Esc' : 'E'}>
          <Icon name={editing ? 'eye' : 'edit'} size={15} /> {editing ? t('item.done') : t('item.edit')}
        </button>
        <button className="icon-button" onClick={remove} title={t('item.delete')} aria-label={t('item.delete')}>
          <Icon name="trash" size={16} />
        </button>
      </div>

      {item.type === 'journal' && item.start ? (
        <h1 className="item-title journal-title">{longDate(item.start, lang)}</h1>
      ) : (
      <TitleField
        value={title}
        label={t('item.title')}
        autoFocus={untitledNew}
        onFocus={(e) => untitledNew && title === item.title && e.target.select()}
        placeholder={t('item.untitled')}
        readOnly={item.type === 'journal'}
        onChange={(value) => {
          setTitle(value);
          saveTitle.schedule();
        }}
        onBlur={() => {
          saveTitle.flush();
          // An empty title is never saved: show the saved one again.
          if (!title.trim()) setTitle(item.title);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            saveTitle.flush();
            setEditing(true);
          }
        }}
      />
      )}

      <div className="props">
        {PARENT_TYPES[item.type].length > 0 && (
          <div className="prop">
            <span className="prop-label">{t('item.belongsTo')}</span>
            <span className="prop-value">
              {parent ? <ItemLink item={parent} /> : parentLink ? <ItemLink title={parentLink.targetTitle} /> : null}
              <button className="link-button" onClick={() => setPicker('parent')}>
                {parent || parentLink ? <Icon name="edit" size={13} /> : <span className="muted">{t('item.noParent')}…</span>}
              </button>
              {(parent || parentLink) && (
                <button className="link-button" aria-label={t('common.remove')} onClick={() => store.update(item.id, { parentId: null })}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </span>
          </div>
        )}
        {TypeFields && <TypeFields item={item} />}
        {fields.map((f) =>
          f.kind === 'place' ? (
            <PlaceField key={`${item.id}-${f.key}`} item={item} label={t(f.label)} />
          ) : (
            <PropField key={`${item.id}-${f.key}`} item={item} field={f.key} label={t(f.label)} kind={f.kind} />
          ),
        )}
        <div className="prop">
          <span className="prop-label">{t('item.tags')}</span>
          <TagInput tags={item.tags} onChange={(tags) => store.update(item.id, { tags })} />
        </div>
      </div>

      <section className="item-body" onBlur={saveBody.flush}>
        {editing ? (
          <Editor
            value={draft}
            autoFocus={!untitledNew}
            onChange={(body) => {
              setDraft(body);
              saveBody.schedule();
            }}
            onDone={() => {
              saveBody.flush();
              setEditing(false);
            }}
          />
        ) : (
          <MarkdownView body={draft} onChange={setBody} onEdit={() => setEditing(true)} emptyText={t('item.emptyBody')} />
        )}
      </section>

      {Panel && <Panel item={item} />}

      <section className="panel">
          <h3>
            <Icon name="link" size={14} /> {t('item.links')}
          </h3>
          {manualLinks.length > 0 && (
            <ul className="link-list">
              {manualLinks.map((l) => (
                <li key={`${l.type}-${l.targetId ?? l.targetTitle}`}>
                  <span className="link-type">{linkLabel(l.type, t)}</span>
                  <ItemLink item={s.get(l.targetId)} title={l.targetTitle} />
                  <button className="link-button" aria-label={t('common.remove')} onClick={() => store.removeLink(item.id, l)}>
                    <Icon name="x" size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="add-link">
            <input
              className="link-type-input"
              list="link-types"
              value={linkType}
              aria-label={t('item.linkType')}
              onChange={(e) => setLinkType(e.target.value)}
            />
            <datalist id="link-types">
              <option value="related" />
              {[...new Set([...s.linksBySource.values()].flat().map((l) => l.type))]
                .filter((type) => type !== 'mention' && type !== 'parent' && type !== 'related')
                .map((type) => (
                  <option key={type} value={type} />
                ))}
            </datalist>
            <button className="button ghost small" onClick={() => setPicker('link')}>
              <Icon name="plus" size={14} /> {t('item.addLink')}
            </button>
          </div>
        </section>

      {children.length > 0 && (
        <section className="panel">
          <h3>
            <Icon name="layers" size={14} /> {t('item.children')} <span className="count">{children.length}</span>
          </h3>
          <ul className="link-list">
            {children.map((c) => (
              <li key={c.id}>
                <ItemLink item={c} />
                {c.status && <span className="muted small">{statusLabel(c.status, lang)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {itemExtras.map((Extra, i) => (
        <Extra key={`${i}:${item.id}`} item={item} />
      ))}

      <Backlinks item={item} backlinks={backlinks} />

      <footer className="item-footer">
        <span>
          {t('item.created')} {ago(item.createdAt, now, lang, s.today(), s.tz)}
        </span>
        <span>
          {t('item.updated')} {ago(item.updatedAt, now, lang, s.today(), s.tz)}
        </span>
        {file && (
          <span title={file}>
            {t('item.file')}: <code>vault/{file}</code>
          </span>
        )}
      </footer>

      {picker === 'parent' && (
        <ItemPicker
          title={t('item.belongsTo')}
          types={PARENT_TYPES[item.type]}
          exclude={[item.id]}
          createType={PARENT_TYPES[item.type][0]}
          onPick={pickParent}
          onClose={() => setPicker(null)}
        />
      )}
      {picker === 'link' && (
        <ItemPicker
          title={`${t('item.addLink')}: ${linkLabel(linkType || 'related', t)}`}
          exclude={[item.id]}
          createType="note"
          onPick={pickLink}
          onClose={() => setPicker(null)}
        />
      )}
    </article>
  );
}

/** An event's place with suggestions; picking one also saves its coordinates (props.geo). */
function PlaceField({ item, label }: { item: Item; label: string }) {
  const location = typeof item.props.location === 'string' ? item.props.location : '';
  const geo = typeof item.props.geo === 'string' ? item.props.geo : null;
  const [value, setValue] = useState<PlaceValue>({ location, geo });
  useEffect(() => setValue({ location, geo }), [location, geo]);
  const save = (next: PlaceValue): void => {
    const { location: newLocation, geo: newGeo } = placeProps(next);
    if ((newLocation ?? '') === location.trim() && (newGeo ?? null) === geo) return;
    store.update(item.id, { props: { ...item.props, location: newLocation, geo: newGeo } });
  };
  return (
    <div className="prop">
      <span className="prop-label">{label}</span>
      <span className="prop-value">
        <PlaceInput
          className="prop-place"
          label={label}
          value={value}
          onChange={(next, picked) => {
            setValue(next);
            if (picked) save(next);
          }}
          onEnter={() => save(value)}
          onBlur={() => save(value)}
        />
      </span>
    </div>
  );
}

function PropField({ item, field, label, kind }: { item: Item; field: string; label: string; kind?: 'url' | 'number' | 'email' | 'place' }) {
  const current = item.props[field];
  const [value, setValue] = useState(current === undefined ? '' : String(current));
  useEffect(() => setValue(current === undefined ? '' : String(current)), [current]);
  const save = () => {
    const trimmed = value.trim();
    const parsed = kind === 'number' && trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : trimmed;
    if (parsed === (current ?? '')) return;
    const props = { ...item.props, [field]: parsed === '' ? undefined : parsed };
    store.update(item.id, { props });
  };
  return (
    <div className="prop">
      <span className="prop-label">{label}</span>
      <span className="prop-value">
        <input
          className="prop-input"
          type={kind === 'email' ? 'email' : kind === 'url' ? 'url' : 'text'}
          inputMode={kind === 'number' ? 'decimal' : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {kind === 'url' && /^https?:\/\//.test(value) && (
          <a className="link-button" href={value} target="_blank" rel="noopener noreferrer" aria-label="Open">
            <Icon name="open" size={14} />
          </a>
        )}
      </span>
    </div>
  );
}

function Backlinks({ item, backlinks }: { item: Item; backlinks: Link[] }) {
  const s = useStore();
  const { t } = useI18n();
  const [showUnlinked, setShowUnlinked] = useState(false);
  const linkedIds = useMemo(() => new Set(backlinks.map((l) => l.sourceId)), [backlinks]);
  const unlinked = useMemo(
    () => (showUnlinked ? unlinkedMentions(s.items.values(), item, linkedIds) : []),
    [showUnlinked, s.version, item.title],
  );
  const groups = new Map<string, Link[]>();
  for (const l of backlinks) {
    const list = groups.get(l.type) ?? [];
    list.push(l);
    groups.set(l.type, list);
  }

  return (
    <section className="panel backlinks">
      <h3>
        <Icon name="link" size={14} /> {t('item.backlinks')} <span className="count">{backlinks.length}</span>
      </h3>
      {backlinks.length === 0 && <p className="muted small">{t('item.noBacklinks')}</p>}
      {[...groups].map(([type, links]) => (
        <div key={type} className="backlink-group">
          {type !== 'mention' && <div className="link-type">{linkLabel(type, t)}</div>}
          <ul className="link-list">
            {links.map((l) => {
              const source = s.get(l.sourceId);
              if (!source) return null;
              const snippet = type === 'mention' ? mentionSnippet(source.body, item.title) : '';
              return (
                <li key={`${type}-${l.sourceId}`} className="backlink">
                  <ItemLink item={source} />
                  {snippet && <div className="snippet">{snippet}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <details className="unlinked" onToggle={(e) => setShowUnlinked((e.target as HTMLDetailsElement).open)}>
        <summary>{t('item.unlinked')}</summary>
        <ul className="link-list">
          {unlinked.map((u) => (
            <li key={u.id}>
              <ItemLink item={u} />
              <button
                className="button ghost small"
                onClick={() => {
                  store.update(u.id, { body: linkFirstMention(u.body, item.title) });
                  toast(`[[${item.title}]] → ${u.title}`);
                }}
              >
                {t('item.linkIt')}
              </button>
            </li>
          ))}
          {showUnlinked && unlinked.length === 0 && <li className="muted small">—</li>}
        </ul>
      </details>
    </section>
  );
}

export function linkLabel(type: string, t: (k: MessageKey) => string): string {
  if (type === 'mention') return t('link.mention');
  if (type === 'related') return t('link.related');
  if (type === 'parent') return t('link.parent');
  return type;
}

const STATUS_LABELS: Record<string, [string, string]> = {
  todo: ['To do', 'Tekemättä'],
  doing: ['Doing', 'Työn alla'],
  waiting: ['Waiting', 'Odottaa'],
  done: ['Done', 'Valmis'],
  cancelled: ['Cancelled', 'Peruttu'],
  active: ['Active', 'Aktiivinen'],
  paused: ['Paused', 'Tauolla'],
  planned: ['Planned', 'Suunniteltu'],
};

export function statusLabel(status: string, lang: 'en' | 'fi'): string {
  const pair = STATUS_LABELS[status];
  return pair ? pair[lang === 'fi' ? 1 : 0] : status;
}

export function openItem(id: string): void {
  navigate(itemPath(id));
}

/**
 * The title as a one-line field that wraps: a textarea that grows with its
 * text, so a long title shows whole (also on a phone) instead of being cut
 * off. Enter does not add a line, and pasted line breaks become spaces.
 */
function TitleField({
  value,
  label,
  onChange,
  ...rest
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  readOnly?: boolean;
  onFocus?: (e: FocusEvent<HTMLTextAreaElement>) => void;
  onBlur?: () => void;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
    };
  }, []);
  return (
    <textarea
      ref={ref}
      className="item-title"
      rows={1}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))}
      {...rest}
    />
  );
}

