// Settings → Import and export: download the calendar as .ics, and import
// .ics and markdown files (several at once).
import { useRef, useState } from 'react';
import { api } from '../app/api.ts';
import { useI18n } from '../app/i18n.ts';
import { toast } from '../app/toasts.ts';
import { Icon } from './Icon.tsx';

interface IcsResult {
  created: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

export function ImportExport() {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);

  const importFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    const messages: string[] = [];
    let events = 0;
    let updated = 0;
    let imported = 0;
    try {
      const markdown: { name: string; text: string }[] = [];
      const other: string[] = [];
      for (const file of Array.from(files)) {
        const text = await file.text();
        if (/\.ics$/i.test(file.name) || text.trimStart().startsWith('BEGIN:VCALENDAR')) {
          const result = await api<IcsResult>('POST', '/api/import/ics', { text });
          events += result.created;
          updated += result.updated;
          messages.push(...result.warnings);
        } else if (/\.(md|markdown|txt)$/i.test(file.name)) {
          markdown.push({ name: file.name, text });
        } else {
          other.push(file.name);
        }
      }
      if (markdown.length) {
        const result = await api<{ created: number; errors: string[] }>('POST', '/api/import/markdown', { files: markdown });
        imported += result.created;
        messages.push(...result.errors);
      }
      if (other.length) messages.push(t('import.skipped', { names: other.join(', ') }));
      toast(t('import.done', { events, updated, notes: imported }));
    } catch (err) {
      toast((err as Error).message, { kind: 'error' });
    } finally {
      setNotes(messages);
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <section className="panel import-export">
      <h3>{t('import.title')}</h3>
      <p className="muted">{t('import.exportText')}</p>
      <a className="button ghost" href="/api/export/calendar.ics" download="second-brain.ics">
        <Icon name="calendar" size={15} /> {t('import.download')}
      </a>
      <p className="muted">{t('import.importText')}</p>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".ics,.md,.markdown,.txt,text/calendar,text/markdown"
        onChange={(e) => void importFiles(e.target.files)}
      />
      <button className="button ghost" disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="plus" size={15} /> {busy ? t('import.busy') : t('import.choose')}
      </button>
      {notes.length > 0 && (
        <details className="import-notes">
          <summary>{t('import.warnings', { n: notes.length })}</summary>
          <ul>
            {notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
