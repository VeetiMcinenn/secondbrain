// Tag editor: chips plus an input with suggestions from existing tags.
import { useMemo, useState } from 'react';
import { normalizeTag } from '../../core/text.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { fuzzyRank } from '../lib/fuzzy.ts';
import { Icon } from './Icon.tsx';

export function TagInput({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const store = useStore();
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);

  const suggestions = useMemo(() => {
    if (!text.trim()) return [];
    const all = [...store.tagCounts.keys()].filter((tag) => !tags.includes(tag));
    return fuzzyRank(text.replace(/^#/, ''), all, (tag) => tag, 6);
  }, [text, tags, store.version]);

  const add = (raw: string) => {
    const tag = normalizeTag(raw);
    if (tag && !tags.includes(tag)) onChange([...tags, tag]);
    setText('');
  };

  return (
    <div className="tag-input">
      {tags.map((tag) => (
        <span key={tag} className="chip">
          <a href={`#/tag/${encodeURIComponent(tag)}`}>#{tag}</a>
          <button aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter((x) => x !== tag))}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ))}
      <span className="tag-entry">
        <input
          value={text}
          placeholder={tags.length === 0 ? t('item.addTag') : ''}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (text.trim()) add(text);
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ',' || e.key === ' ') && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Tab' && suggestions[0]) {
              e.preventDefault();
              add(suggestions[0]);
            } else if (e.key === 'Backspace' && !text && tags.length) {
              onChange(tags.slice(0, -1));
            } else if (e.key === 'Escape') {
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {focused && suggestions.length > 0 && (
          <ul className="suggestions">
            {suggestions.map((s) => (
              <li
                key={s}
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(s);
                }}
              >
                #{s}
              </li>
            ))}
          </ul>
        )}
      </span>
    </div>
  );
}
