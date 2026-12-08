// Settings → Always on and backups: whether the app runs in the background,
// when the last backup was made, and a "Back up now" button.
import { useState } from 'react';
import { api } from '../app/api.ts';
import { useI18n } from '../app/i18n.ts';
import { useNow } from '../app/hooks.ts';
import { store, useStore, type BackupStatusInfo } from '../app/store.ts';
import { ago } from '../lib/format.ts';
import { viaRemote } from './remote.tsx';

/** Shows `npm run …` commands as code that never breaks across lines. */
function WithCommands({ text }: { text: string }) {
  return (
    <>
      {text.split(/(npm (?:start|run [\w:]+(?: -- --\w+)?))/).map((part, i) =>
        i % 2 ? (
          <code key={i} className="command">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function SystemSettings() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const system = s.system;
  if (!system) return null; // an older server without this feature
  const b = system.backups;
  const onLaptop = !viaRemote();
  const backUpNow = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      store.setBackups(await api<BackupStatusInfo>('POST', '/api/backups'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel system-settings">
      <h3>{t('system.title')}</h3>
      <p>{system.background ? t('system.background') : t('system.terminal')}</p>
      {onLaptop && (
        <p className="muted small">
          <WithCommands text={system.background ? t('system.backgroundHelp') : t('system.terminalHelp')} />
        </p>
      )}
      {b.enabled ? (
        <>
          <p>{b.last ? t('system.lastBackup', { when: ago(b.last, now, lang, s.today(), s.tz) }) : t('system.noBackup')}</p>
          <p className="muted small">
            {t('system.backupHelp', { n: b.keep ?? 14 })}
            {b.copy ? ` ${t('system.backupCopy')}` : ''}
          </p>
          {onLaptop && b.dir && <p className="muted small system-path">{b.dir}</p>}
          {b.error && (
            <p className="warn-text small">
              {t('system.backupFailed')} {b.error}
            </p>
          )}
          <button className="button" disabled={busy} onClick={() => void backUpNow()}>
            {busy ? t('system.backingUp') : t('system.backUpNow')}
          </button>
          {error && <p className="warn-text small">{error}</p>}
        </>
      ) : (
        <p className="muted">
          <WithCommands text={t('system.backupsOff')} />
        </p>
      )}
      {b.problem && <p className="warn-text small">{b.problem}</p>}
    </section>
  );
}
