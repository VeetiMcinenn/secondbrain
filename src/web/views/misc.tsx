// Settings, trash, the standalone capture window and the shortcut help.
import { useEffect, useState } from 'react';
import type { Item } from '../../core/types.ts';
import { api } from '../app/api.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { store, useStore } from '../app/store.ts';
import { notificationState } from '../app/reminders.ts';
import { toast } from '../app/toasts.ts';
import { Icon, TYPE_ICON } from '../components/Icon.tsx';
import { EmptyState, Kbd, Modal } from '../components/ui.tsx';
import { ImportExport } from '../components/ImportExport.tsx';
import { SubscriptionsPanel } from '../components/external.tsx';
import { AiStatus } from '../components/assistant.tsx';
import { WeatherSettings } from '../components/briefing.tsx';
import { HueSettings } from '../components/hue.tsx';
import { CommuteSettings } from '../components/commute.tsx';
import { RemoteSettings } from '../components/remote.tsx';
import { SystemSettings } from '../components/system.tsx';
import { ago } from '../lib/format.ts';
import { setStyle, useStyle } from '../app/style.ts';
import { STYLE_IDS, STYLE_SCHEME, STYLE_SWATCH } from '../lib/styles.ts';
import type { MessageKey } from '../app/i18n.ts';

/** The style picker: one card per style with its colours; saved on this device. */
function StyleSetting() {
  const { t } = useI18n();
  const style = useStyle();
  return (
    <div className="setting style-setting">
      <span>{t('settings.style')}</span>
      <div className="style-cards" role="radiogroup" aria-label={t('settings.style')}>
        {STYLE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={style === id}
            className={`style-card${style === id ? ' active' : ''}`}
            data-preview={id}
            onClick={() => setStyle(id)}
          >
            <span className="style-swatch" aria-hidden="true">
              {STYLE_SWATCH[id].map((c, i) => (
                <i key={i} style={{ background: c }} />
              ))}
            </span>
            <b>{t(`style.${id}` as MessageKey)}</b>
            <span className="muted small">{t(`style.${id}.text` as MessageKey)}</span>
          </button>
        ))}
      </div>
      <p className="muted small style-hint">{t('settings.styleHint')}</p>
    </div>
  );
}

export function SettingsView() {
  const s = useStore();
  const { t } = useI18n();
  const style = useStyle();
  const choice = (key: string, options: [string | number, string][]) => (
    <div className="segmented">
      {options.map(([value, label]) => (
        <button key={value} className={s.settings[key] === value ? 'active' : ''} onClick={() => store.updateSettings({ [key]: value })}>
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <div className="view narrow">
      <header className="view-header">
        <h1>{t('nav.settings')}</h1>
      </header>
      <section className="settings">
        <div className="setting">
          <span>{t('settings.language')}</span>
          {choice('language', [
            ['auto', t('settings.auto')],
            ['en', 'English'],
            ['fi', 'Suomi'],
          ])}
        </div>
        <StyleSetting />
        <div className="setting">
          <span>{t('settings.theme')}</span>
          {STYLE_SCHEME[style] === 'setting' ? (
            choice('theme', [
              ['system', t('settings.system')],
              ['light', t('settings.light')],
              ['dark', t('settings.dark')],
            ])
          ) : (
            <span className="muted small">{t(STYLE_SCHEME[style] === 'sky' ? 'settings.themeSky' : 'settings.themeDark')}</span>
          )}
        </div>
        <div className="setting">
          <span>{t('settings.staleDays')}</span>
          {choice('staleDays', [
            [7, t('settings.days', { n: 7 })],
            [14, t('settings.days', { n: 14 })],
            [30, t('settings.days', { n: 30 })],
          ])}
        </div>
        <NotificationSetting />
      </section>
      <section className="panel shortcuts-panel">
        <h3>{t('settings.shortcuts')}</h3>
        <ShortcutList />
      </section>
      <section className="panel">
        <h3>{t('settings.data')}</h3>
        <p className="muted">{t('settings.dataText')}</p>
        <p className="muted small">
          {t('settings.version')} {s.serverVersion}
        </p>
      </section>
      <SystemSettings />
      <RemoteSettings />
      <WeatherSettings />
      <CommuteSettings />
      <HueSettings />
      <AiStatus />
      <SubscriptionsPanel />
      <ImportExport />
    </div>
  );
}

function NotificationSetting() {
  const { t } = useI18n();
  const [state, setState] = useState(notificationState());
  return (
    <div className="setting">
      <span>{t('settings.notifications')}</span>
      <span className="setting-value">
        {state === 'default' ? (
          <button className="button" onClick={() => void Notification.requestPermission().then(() => setState(notificationState()))}>
            <Icon name="bell" size={15} /> {t('settings.notificationsAllow')}
          </button>
        ) : (
          <span className="muted">
            {state === 'granted'
              ? t('settings.notificationsOn')
              : state === 'denied'
                ? t('settings.notificationsBlocked')
                : t('settings.notificationsUnsupported')}
          </span>
        )}
        <span className="muted small">{t('settings.notificationsHelp')}</span>
      </span>
    </div>
  );
}

export function ShortcutList() {
  const { t } = useI18n();
  const rows: [React.ReactNode, string][] = [
    [<><Kbd>C</Kbd> / <Kbd>Ctrl</Kbd>+<Kbd>Shift</Kbd>+<Kbd>Space</Kbd></>, t('shortcuts.capture')],
    [<Kbd>N</Kbd>, t('shortcuts.new')],
    [<><Kbd>Ctrl</Kbd>+<Kbd>K</Kbd></>, t('shortcuts.palette')],
    [<Kbd>/</Kbd>, t('shortcuts.search')],
    [<><Kbd>G</Kbd> <Kbd>T</Kbd>/<Kbd>I</Kbd>/<Kbd>K</Kbd>/<Kbd>C</Kbd>/<Kbd>N</Kbd>/<Kbd>P</Kbd>/<Kbd>U</Kbd>/<Kbd>R</Kbd>/<Kbd>G</Kbd>/<Kbd>S</Kbd></>, t('shortcuts.goto')],
    [<><Kbd>G</Kbd> <Kbd>J</Kbd></>, t('shortcuts.daily')],
    [<><Kbd>J</Kbd>/<Kbd>K</Kbd>, <Kbd>↑</Kbd>/<Kbd>↓</Kbd>, <Kbd>Enter</Kbd></>, t('shortcuts.move')],
    [<Kbd>E</Kbd>, t('shortcuts.edit')],
    [<Kbd>[[</Kbd>, t('shortcuts.link')],
    [<Kbd>Esc</Kbd>, t('shortcuts.leave')],
    [<Kbd>?</Kbd>, t('shortcuts.help')],
  ];
  return (
    <table className="shortcuts">
      <tbody>
        {rows.map(([keys, label], i) => (
          <tr key={i}>
            <td>{keys}</td>
            <td>{label}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal onClose={onClose} label={t('shortcuts.title')}>
      <div className="modal-body">
        <h2>{t('shortcuts.title')}</h2>
        <ShortcutList />
      </div>
    </Modal>
  );
}

export function TrashView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow();
  const [items, setItems] = useState<Item[] | null>(null);
  const load = () => api<Item[]>('GET', '/api/trash').then(setItems, () => setItems([]));
  useEffect(() => {
    void load();
  }, [s.version]);

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('nav.trash')}</h1>
      </header>
      {items && items.length === 0 && <EmptyState icon="trash">{t('trash.empty')}</EmptyState>}
      <ul className="rows">
        {(items ?? []).map((item) => (
          <li key={item.id} className="row">
            <Icon name={TYPE_ICON[item.type]} className="row-icon" />
            <div className="row-main">
              <div className="row-title">{item.title}</div>
              <div className="row-meta">{t('trash.deletedAt', { when: ago(item.deletedAt!, now, lang, s.today(), s.tz) })}</div>
            </div>
            <div className="row-actions visible">
              <button
                className="button ghost small"
                onClick={() => {
                  store.restore(item.id);
                  toast(t('common.restored'));
                  setItems(items!.filter((i) => i.id !== item.id));
                }}
              >
                <Icon name="undo" size={14} /> {t('trash.restore')}
              </button>
              <button
                className="button ghost small danger"
                onClick={() => api('DELETE', `/api/trash/${item.id}`).then(load)}
              >
                {t('trash.purge')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Minimal window for the global capture shortcut (#/capture). */
export function CapturePage() {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    document.title = t('capture.title');
  }, [t]);
  return (
    <div className="capture-page">
      <textarea
        autoFocus
        className="capture-input big"
        value={text}
        placeholder={t('capture.placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (store.capture(text)) {
              setText('');
              setSaved((n) => n + 1);
            }
          } else if (e.key === 'Escape') {
            window.close();
          }
        }}
      />
      <div className="capture-hint">
        {saved > 0 ? <strong>{t('capture.savedShort')}</strong> : null} {t('capture.hint')} · {t('capture.windowHint')}
      </div>
    </div>
  );
}
