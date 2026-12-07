// Settings → Phone access (Tailscale): the address to open on the phone, or how to set it up.
import { api } from '../app/api.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';

/** Whether this page was opened through the phone address rather than on the laptop itself. */
export function viaRemote(): boolean {
  return !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

export function RemoteSettings() {
  const s = useStore();
  const { t } = useI18n();
  const remote = s.remote;
  const signOut = async (): Promise<void> => {
    await api('POST', '/api/remote/logout').catch(() => undefined);
    location.reload();
  };
  return (
    <section className="panel remote-settings">
      <h3>{t('remote.title')}</h3>
      {remote.enabled && remote.here ? (
        <>
          <p className="muted">{t('remote.here')}</p>
          <button className="button" onClick={() => void signOut()}>
            {t('remote.signOut')}
          </button>
        </>
      ) : remote.enabled ? (
        <>
          <p>{t('remote.on')}</p>
          <p>
            <a className="remote-url" href={remote.url} target="_blank" rel="noreferrer">
              {remote.url}
            </a>
          </p>
          <p className="muted small">{t('remote.onHelp')}</p>
        </>
      ) : (
        <>
          <p className="muted">{t('remote.off')}</p>
          {remote.problem && <p className="warn-text small">{remote.problem}</p>}
        </>
      )}
    </section>
  );
}
