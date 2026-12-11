// App shell: sidebar, routes, global shortcuts, theme and dialogs.
import { useEffect, useState, type ReactNode } from 'react';
import { titleKey } from '../core/text.ts';
import { useI18n } from './app/i18n.ts';
import { isPlainKey, isTypingTarget, useKeydown } from './app/keys.ts';
import { itemPath, navigate, useRoute, type Route } from './app/router.ts';
import { store, useStore } from './app/store.ts';
import { CaptureDialog } from './components/CaptureDialog.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ExternalEventDialog } from './components/external.tsx';
import { ItemView } from './components/ItemView.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { Kbd, Toasts } from './components/ui.tsx';
import { viaRemote } from './components/remote.tsx';
import { useStyle } from './app/style.ts';
import { useNow } from './app/hooks.ts';
import { gotoMode } from './lib/goto.ts';
import { placeForSun, schemeFor, STYLE_SCHEME } from './lib/styles.ts';
import { rememberVisit } from './lib/recent.ts';
import { InboxView } from './views/InboxView.tsx';
import { CapturePage, SettingsView, ShortcutHelp, TrashView } from './views/misc.tsx';
import { NotesView, TagView } from './views/NotesView.tsx';
import { TodayView } from './views/TodayView.tsx';

/** Extra routes registered by later milestones: first path segment → view. */
export const routes: Record<string, (route: Route) => ReactNode> = {};

/** Extra "g <key>" shortcuts registered by later milestones. */
export const gotoKeys: Record<string, string> = { t: '/', i: '/inbox', n: '/notes', s: '/settings' };

/** Puts the style (per device) and light/dark on <html>; Daylight follows the sun. */
function useAppearance(theme: unknown, settings: Record<string, unknown>, date: string): void {
  const style = useStyle();
  const sky = STYLE_SCHEME[style] === 'sky';
  const now = useNow(sky ? 60_000 : 3_600_000);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const place = sky ? placeForSun(settings) : null;
  const scheme = schemeFor({ style, theme, systemDark, now, date, place });
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = scheme;
    if (style === 'classic') delete root.dataset.style;
    else root.dataset.style = style;
    // Colour the phone's status bar like the style's top bar.
    const css = getComputedStyle(root);
    const color = (css.getPropertyValue('--bar-solid') || css.getPropertyValue('--bg')).trim();
    if (!color) return;
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    metas.forEach((m, i) => {
      if (i > 0) m.remove();
      else {
        m.removeAttribute('media');
        m.content = color;
      }
    });
  }, [scheme, style]);
}

/** The key hints along the bottom (shown by the Console style only). */
function KeyBar() {
  const { t } = useI18n();
  return (
    <footer className="key-bar" aria-hidden="true">
      <span>
        <Kbd>C</Kbd> {t('keybar.capture')}
      </span>
      <span>
        <Kbd>Ctrl K</Kbd> {t('keybar.palette')}
      </span>
      <span>
        <Kbd>G</Kbd> {t('keybar.goto')}
      </span>
      <span>
        <Kbd>/</Kbd> {t('keybar.search')}
      </span>
      <span>
        <Kbd>N</Kbd> {t('keybar.new')}
      </span>
      <span>
        <Kbd>?</Kbd> {t('keybar.help')}
      </span>
    </footer>
  );
}

function View({ route }: { route: Route }) {
  const [first, second] = route.parts;
  if (!first) return <TodayView />;
  if (first === 'inbox') return <InboxView />;
  if (first === 'notes') return <NotesView />;
  if (first === 'item' && second) return <ItemView id={second} />;
  if (first === 'tag' && second) return <TagView tag={second} />;
  if (first === 'settings') return <SettingsView />;
  if (first === 'trash') return <TrashView />;
  const extra = routes[first];
  if (extra) return <>{extra(route)}</>;
  return <TodayView />;
}

export function App() {
  const s = useStore();
  const route = useRoute();
  const { t } = useI18n();
  const [capture, setCapture] = useState(false);
  const [help, setHelp] = useState(false);
  const [palette, setPalette] = useState(false);
  const [goto] = useState(() => gotoMode(1500));
  useAppearance(s.settings.theme, s.settings, s.today());

  // #/new?title=… (from a ghost link): create the note, then open it.
  useEffect(() => {
    if (route.parts[0] !== 'new' || !s.ready) return;
    const title = route.params.get('title') ?? '';
    const existing = title ? s.titleIndex.get(titleKey(title))?.[0] : undefined;
    const item = existing ?? store.create({ type: 'note', title: title || t('item.untitled') });
    navigate(itemPath(item.id), true);
  }, [route, s.ready]);

  useEffect(() => {
    if (route.parts[0] === 'item' && route.parts[1]) rememberVisit(route.parts[1]);
  }, [route]);

  useKeydown((e) => {
    if (e.key === ' ' && e.ctrlKey && e.shiftKey) {
      e.preventDefault();
      setCapture(true);
      return;
    }
    // Ctrl+K (Cmd+K) works everywhere, also while typing.
    if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      setPalette((open) => !open);
      return;
    }
    if (capture || help || palette || !isPlainKey(e) || isTypingTarget(document.activeElement)) return;
    if (goto.active) {
      goto.end();
      const to = gotoKeys[e.key];
      if (to) {
        e.preventDefault();
        navigate(to);
      }
      return;
    }
    if (e.key === 'g') {
      goto.start();
    } else if (e.key === 'c') {
      e.preventDefault();
      setCapture(true);
    } else if (e.key === 'n') {
      e.preventDefault();
      const item = store.create({ type: 'note', title: t('item.untitled') });
      navigate(itemPath(item.id));
    } else if (e.key === '?') {
      e.preventDefault();
      setHelp(true);
    } else if (e.key === '/' && route.parts[0] !== 'search') {
      e.preventDefault();
      navigate('/search');
    }
  });

  if (route.parts[0] === 'capture') {
    return (
      <>
        <CapturePage />
        <Toasts />
      </>
    );
  }

  return (
    <div className="app">
      <Sidebar onCapture={() => setCapture(true)} onPalette={() => setPalette(true)} />
      <main className="main" id="main">
        {s.offline && (
          <div className="offline-banner" role="alert">
            {t(viaRemote() ? 'remote.offline' : 'offline')}
          </div>
        )}
        <View route={route} />
      </main>
      <KeyBar />
      {capture && <CaptureDialog onClose={() => setCapture(false)} />}
      <ExternalEventDialog />
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {palette && (
        <CommandPalette
          ctx={{ route, openCapture: () => setCapture(true), openHelp: () => setHelp(true) }}
          onClose={() => setPalette(false)}
        />
      )}
      <Toasts />
    </div>
  );
}
