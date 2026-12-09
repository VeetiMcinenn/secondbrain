// Pick an item by typing part of its title; optionally create a new one.
import { useMemo, useState } from 'react';
import type { Item, ItemType } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { moveSelection } from '../app/keys.ts';
import { useStore } from '../app/store.ts';
import { itemLabel } from '../lib/format.ts';
import { fuzzyRank } from '../lib/fuzzy.ts';
import { Icon, TYPE_ICON } from './Icon.tsx';
import { canHover, Modal } from './ui.tsx';

export type Pick = { item: Item } | { create: string };

export function ItemPicker({
  title,
  types,
  exclude = [],
  allowCreate = true,
  createType,
  onPick,
  onClose,
}: {
  title: string;
  types?: ItemType[];
  exclude?: string[];
  allowCreate?: boolean;
  createType?: ItemType;
  onPick: (pick: Pick) => void;
  onClose: () => void;
}) {
  const store = useStore();
  const { t, typeName, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);

  const candidates = useMemo(() => {
    const skip = new Set(exclude);
    return store
      .list((i) => !skip.has(i.id) && (!types || types.includes(i.type)) && !(i.type === 'task' && i.status === 'done'))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }, [store.version, types, exclude]);

  const results = useMemo(() => fuzzyRank(query, candidates, (i) => i.title, 30), [query, candidates]);
  const exact = results.some((i) => i.title.toLowerCase() === query.trim().toLowerCase());
  const showCreate = allowCreate && query.trim() !== '' && !exact;
  const total = results.length + (showCreate ? 1 : 0);

  const choose = (i: number) => {
    if (i < results.length) onPick({ item: results[i] });
    else if (showCreate) onPick({ create: query.trim() });
  };

  return (
    <Modal onClose={onClose} label={title} top>
      <div className="picker">
        <div className="picker-title">{title}</div>
        <input
          autoFocus
          className="picker-input"
          placeholder={t('link.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              choose(index);
              return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = moveSelection(e.nativeEvent, index, total);
              if (next !== null) setIndex(next);
            }
          }}
        />
        <ul className="picker-list" role="listbox">
          {results.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'selected' : ''}
              onMouseEnter={canHover ? () => setIndex(i) : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              <Icon name={TYPE_ICON[item.type]} size={14} />
              <span className="picker-label">{itemLabel(item, lang)}</span>
              <span className="picker-type">{typeName(item.type)}</span>
            </li>
          ))}
          {showCreate && (
            <li
              role="option"
              aria-selected={index === results.length}
              className={index === results.length ? 'selected create' : 'create'}
              onMouseEnter={canHover ? () => setIndex(results.length) : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(results.length);
              }}
            >
              <Icon name="plus" size={14} />
              <span className="picker-label">{t('link.create', { title: query.trim() })}</span>
              {createType && <span className="picker-type">{typeName(createType)}</span>}
            </li>
          )}
        </ul>
      </div>
    </Modal>
  );
}
