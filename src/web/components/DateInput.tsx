// Typed date entry: "pe 14", "huomenna", "15.12.", "+3"… with a live preview.
import { useEffect, useRef, useState } from 'react';
import { parseDateInput, toLocalValue } from '../../core/dateinput.ts';
import { useI18n } from '../app/i18n.ts';
import { store } from '../app/store.ts';
import { dayLabel, timeLabel } from '../lib/format.ts';

export function formatLocal(value: string | null, lang: 'en' | 'fi', today: string): string {
  if (!value) return '';
  const day = dayLabel(value, lang, today);
  return value.length > 10 ? `${day} ${timeLabel(value, lang)}` : day;
}

export function DateInput({
  value,
  onChange,
  placeholder,
  autoFocus = false,
  allowTime = true,
  onDone,
  className,
  base,
  onValidity,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  allowTime?: boolean;
  onDone?: () => void;
  className?: string;
  /** Date that times and weekdays are read relative to (default: today). */
  base?: string | null;
  /**
   * Told whether the typed text is usable. When given, text that can't be read
   * stays in the field (marked invalid) instead of quietly going back to the
   * old value, so a form can refuse to submit it.
   */
  onValidity?: (valid: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const today = store.today();
  const [text, setText] = useState(formatLocal(value, lang, today));
  const [focused, setFocused] = useState(autoFocus);
  const ref = useRef<HTMLInputElement>(null);
  const parsed = text.trim() ? parseDateInput(text, base || today) : null;
  const preview = parsed ? toLocalValue(allowTime ? parsed : { ...parsed, time: null }) : null;
  const unchanged = text === formatLocal(value, lang, today);
  const invalid = !!text.trim() && !unchanged && !preview;
  const keepInvalid = !!onValidity && invalid;

  useEffect(() => {
    if (!focused && !keepInvalid) setText(formatLocal(value, lang, today));
  }, [value, lang, focused]);
  useEffect(() => {
    if (autoFocus) ref.current?.select();
  }, [autoFocus]);
  useEffect(() => {
    onValidity?.(!invalid);
  }, [invalid]);

  const commit = () => {
    if (!unchanged) {
      if (!text.trim()) onChange(null);
      else if (preview) onChange(preview);
    }
    setFocused(false);
    onDone?.();
  };

  return (
    <span className={`date-input${className ? ` ${className}` : ''}`}>
      <input
        ref={ref}
        value={text}
        autoFocus={autoFocus}
        placeholder={placeholder ?? t('date.placeholder')}
        aria-invalid={invalid}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onBlur={commit}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setText(formatLocal(value, lang, today));
            setTimeout(() => ref.current?.blur());
          }
        }}
      />
      {(focused || keepInvalid) && text.trim() && !unchanged && (
        <span className={`date-preview${preview ? '' : ' invalid'}`}>{preview ? `→ ${formatLocal(preview, lang, '')}` : t('date.unknown')}</span>
      )}
    </span>
  );
}
