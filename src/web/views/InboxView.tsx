// Inbox: everything captured but not yet filed. Process with the keyboard.
import { useState } from 'react';
import type { Item } from '../../core/types.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { Icon } from '../components/Icon.tsx';
import { ItemPicker } from '../components/ItemPicker.tsx';
import { ago } from '../lib/format.ts';
import { EmptyState, ItemRow, Kbd, TagChips } from '../components/ui.tsx';

export function InboxView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow();
  const [index, setIndex] = useState(0);
  const [moving, setMoving] = useState<Item | null>(null);
  const items = s.list((i) => i.inbox).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const selected = items[Math.min(index, items.length - 1)];

  const file = (item: Item) => {
    store.update(item.id, { inbox: false });
    toast(t('inbox.filed', { title: item.title }));
  };
  const makeTask = (item: Item) => {
    store.update(item.id, { type: 'task', inbox: false });
    toast(t('inbox.madeTask', { title: item.title }), { action: { label: t('item.edit'), run: () => navigate(itemPath(item.id)) } });
  };

  useKeydown((e) => {
    if (!isPlainKey(e) || moving) return;
    const next = moveSelection(e, index, items.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
      return;
    }
    if (!selected) return;
    if (e.key === 'Enter') navigate(itemPath(selected.id));
    else if (e.key === 't') makeTask(selected);
    else if (e.key === 'f') file(selected);
    else if (e.key === 'p') setMoving(selected);
    else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'x') store.remove(selected.id);
    else return;
    e.preventDefault();
  });

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('nav.inbox')}</h1>
        {items.length > 0 && <span className="subtitle">{t('inbox.subtitle', { n: items.length })}</span>}
      </header>
      {items.length === 0 ? (
        <EmptyState icon="inbox">{t('inbox.empty')}</EmptyState>
      ) : (
        <>
          <ul className="rows" role="listbox" aria-label={t('nav.inbox')}>
            {items.map((item, i) => (
              <ItemRow
                key={item.id}
                item={item}
                selected={item === selected}
                onSelect={() => setIndex(i)}
                meta={
                  <>
                    <span>{ago(item.createdAt, now, lang, s.today(), s.tz)}</span>
                    <TagChips tags={item.tags} />
                  </>
                }
                actions={
                  <>
                    <button className="button ghost small" onClick={() => makeTask(item)} title="T">
                      <Icon name="task" size={14} /> {t('inbox.task')}
                    </button>
                    <button className="button ghost small" onClick={() => file(item)} title="F">
                      <Icon name="archive" size={14} /> {t('inbox.file')}
                    </button>
                    <button className="icon-button" onClick={() => store.remove(item.id)} aria-label={t('item.delete')} title="Del">
                      <Icon name="trash" size={15} />
                    </button>
                  </>
                }
              />
            ))}
          </ul>
          <p className="help">
            <Kbd>J</Kbd>/<Kbd>K</Kbd> · <Kbd>Enter</Kbd> · <Kbd>T</Kbd> · <Kbd>F</Kbd> · <Kbd>P</Kbd> · <Kbd>Del</Kbd> — {t('inbox.help')}
          </p>
        </>
      )}
      {moving && (
        <ItemPicker
          title={t('item.belongsTo')}
          types={['project', 'course']}
          createType="project"
          onClose={() => setMoving(null)}
          onPick={(pick) => {
            const target = 'item' in pick ? pick.item : store.create({ type: 'project', title: pick.create });
            store.update(moving.id, { parentId: target.id, inbox: false });
            toast(t('inbox.filed', { title: moving.title }));
            setMoving(null);
          }}
        />
      )}
    </div>
  );
}
