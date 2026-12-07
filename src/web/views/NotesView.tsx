// Library of notes, people and resources (and other non-task items), newest first.
import { useMemo, useState } from 'react';
import { allTags } from '../../core/text.ts';
import type { ItemType } from '../../core/types.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate, useRoute } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { Icon, TYPE_ICON } from '../components/Icon.tsx';
import { EmptyState, ItemRow, TagChips } from '../components/ui.tsx';
import { ago } from '../lib/format.ts';
import { fuzzyRank } from '../lib/fuzzy.ts';

const LIBRARY_TYPES: ItemType[] = ['note', 'person', 'resource', 'journal'];

export function NotesView() {
  const s = useStore();
  const route = useRoute();
  const { t, typeName, lang } = useI18n();
  const now = useNow();
  const type = (route.params.get('type') as ItemType | null) ?? null;
  const [filter, setFilter] = useState('');
  const [index, setIndex] = useState(0);

  const items = useMemo(() => {
    const list = s
      .list((i) => !i.inbox && (type ? i.type === type : LIBRARY_TYPES.includes(i.type)))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return filter ? fuzzyRank(filter, list, (i) => i.title, 500) : list;
  }, [s.version, type, filter]);
  const selected = items[Math.min(index, items.length - 1)];

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    const next = moveSelection(e, index, items.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault();
      navigate(itemPath(selected.id));
    } else if (e.key === '/') {
      e.preventDefault();
      document.querySelector<HTMLInputElement>('.filter-input')?.focus();
    }
  });

  const newItem = () => {
    const created = store.create({ type: type && type !== 'journal' ? type : 'note', title: '' });
    navigate(itemPath(created.id));
  };

  return (
    <div className="view">
      <header className="view-header">
        <h1>{type ? typeName(type, true) : t('nav.notes')}</h1>
        <span className="subtitle">{t('notes.count', { n: items.length })}</span>
        <span className="spacer" />
        <button className="button" onClick={newItem} title="N">
          <Icon name="plus" size={15} /> {type && type !== 'journal' ? typeName(type) : t('nav.newNote')}
        </button>
      </header>
      <div className="toolbar">
        <div className="segmented" role="tablist">
          <a role="tab" aria-selected={!type} className={!type ? 'active' : ''} href="#/notes">
            {t('notes.all')}
          </a>
          {LIBRARY_TYPES.map((ty) => (
            <a key={ty} role="tab" aria-selected={type === ty} className={type === ty ? 'active' : ''} href={`#/notes?type=${ty}`}>
              <Icon name={TYPE_ICON[ty]} size={14} /> {typeName(ty, true)}
            </a>
          ))}
        </div>
        <input
          className="filter-input"
          placeholder={t('notes.filter')}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            if (e.key === 'Enter' && selected) navigate(itemPath(selected.id));
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      {items.length === 0 ? (
        <EmptyState icon="note">{t('notes.empty')}</EmptyState>
      ) : (
        <ul className="rows" role="listbox">
          {items.map((item, i) => (
            <ItemRow
              key={item.id}
              item={item}
              selected={item === selected}
              onSelect={() => setIndex(i)}
              meta={
                <>
                  <span>{ago(item.updatedAt, now, lang, s.today(), s.tz)}</span>
                  <TagChips tags={item.tags} />
                </>
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Items carrying a tag (explicit or inline). Replaced by full search in a later milestone. */
export function TagView({ tag }: { tag: string }) {
  const s = useStore();
  const { lang } = useI18n();
  const now = useNow();
  const items = s.list((i) => allTags(i).includes(tag)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return (
    <div className="view">
      <header className="view-header">
        <h1>#{tag}</h1>
        <span className="subtitle">{items.length}</span>
      </header>
      <ul className="rows">
        {items.map((item) => (
          <ItemRow key={item.id} item={item} meta={<span>{ago(item.updatedAt, now, lang, s.today(), s.tz)}</span>} />
        ))}
      </ul>
    </div>
  );
}
