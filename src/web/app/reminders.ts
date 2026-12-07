// Reminders while the app is open: every 20 seconds, look for reminders that
// came due and show them as a toast and, if allowed, a system notification.
// The local server has no way to reach you, so reminders need Second Brain
// open in a browser tab or installed as an app.
import { remindersBetween } from '../../core/recurrence.ts';
import { dueLabel } from '../lib/format.ts';
import { makeI18n, resolveLang } from './i18n.ts';
import { itemPath, navigate } from './router.ts';
import { store } from './store.ts';
import { toast } from './toasts.ts';

const FIRED_KEY = 'sb.reminders.fired';
const CHECK_MS = 20_000;
/** After opening the app (or waking the computer), catch up on this much. */
const CATCH_UP_MS = 15 * 60_000;

function loadFired(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FIRED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function notify(title: string, body: string, tag: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const fallback = () => {
    try {
      new Notification(title, { body, tag });
    } catch {
      /* some mobile browsers only allow notifications from the service worker */
    }
  };
  if (!navigator.serviceWorker) return fallback();
  navigator.serviceWorker
    .getRegistration()
    .then((reg) => (reg ? reg.showNotification(title, { body, tag, icon: '/icon.svg' }) : fallback()))
    .catch(fallback);
}

/** Check once for reminders between the last check and now. */
function check(since: number, now: number): void {
  if (!store.ready) return;
  const due = remindersBetween(store.items.values(), Math.max(since, now - CATCH_UP_MS), now + 1, store.tz);
  if (due.length === 0) return;
  const fired = loadFired();
  const { t, lang } = makeI18n(resolveLang(store.settings.language));
  for (const reminder of due) {
    const id = `${reminder.itemId}|${reminder.key}|${reminder.offset}`;
    if (fired.has(id)) continue;
    fired.add(id);
    const item = store.get(reminder.itemId);
    if (!item) continue;
    const when = dueLabel(reminder.start, store.today(), lang);
    toast(`${t('reminder.title')}: ${item.title} · ${when}`, {
      ms: 60_000,
      action: { label: t('reminder.open'), run: () => navigate(itemPath(item.id)) },
    });
    notify(item.title, when, id);
  }
  localStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-500)));
}

export function startReminders(): () => void {
  let last = Date.now() - CATCH_UP_MS;
  const tick = () => {
    const now = Date.now();
    check(last, now);
    last = now;
  };
  const first = setTimeout(tick, 1500);
  const timer = setInterval(tick, CHECK_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

export type NotificationState = 'unsupported' | 'default' | 'granted' | 'denied';

export function notificationState(): NotificationState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}
