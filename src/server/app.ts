// HTTP API over the store. Listens on 127.0.0.1 only; requests must be
// addressed to this machine (guards against DNS rebinding) and writes must be
// same-origin JSON (guards against other websites posting to it). Requests
// from the phone (Tailscale) come in on a second listener and need a sign-in.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { serveStatic } from '@hono/node-server/serve-static';
import { ValidationError } from '../core/items.ts';
import { ConflictError, NotFoundError, type ChangeEvent, type Store } from '../storage/store.ts';
import { displayUrl, FeedError, type Subscriptions } from './subscriptions.ts';
import { AiError, type Assistant } from './ai.ts';
import { readConversation } from '../core/chat.ts';
import { placeFromSettings, type WeatherService } from './weather.ts';
import { HueError, type HueService } from './hue.ts';
import { HueCommandError } from '../core/hue.ts';
import { CommuteError, type CommuteService } from './commute.ts';
import { eventsForDay, homeFromSettings, marginFromSettings } from '../core/commute.ts';
import { diffDays, isDate } from '../core/time.ts';
import { loginLanguage, loginPage, SESSION_COOKIE, SESSION_DAYS, type RemoteAccess } from './remote.ts';
import { detail, type Backups } from './backups.ts';

export interface AppOptions {
  store: Store;
  port: number;
  /** Built web app (dist/web). Served at / when present. */
  staticDir?: string;
  version?: string;
  /** Read-only calendar subscriptions (left out in tests that do not need them). */
  subscriptions?: Subscriptions;
  /** The optional AI assistant. */
  assistant?: Assistant;
  /** Weather for the Today page. */
  weather?: WeatherService;
  /** Philips Hue lights (optional). */
  hue?: HueService;
  /** HSL commute planning (optional). */
  commute?: CommuteService;
  /** Phone access through Tailscale (optional). */
  remote?: RemoteAccess;
  /** Daily backups (optional). */
  backups?: Backups;
  /** Runs under the background supervisor (npm run background). */
  background?: boolean;
}

/** Set by the phone listener (main.ts) on every request it forwards. */
export interface AppBindings {
  remote?: boolean;
}

/** Request body limits (bytes). */
export const LOGIN_BODY_LIMIT = 4 * 1024;
export const IMPORT_BODY_LIMIT = 50 * 1024 * 1024;
export const BODY_LIMIT = 5 * 1024 * 1024;
/** The longest range /api/subscriptions/events answers for, in days. */
export const MAX_EVENTS_RANGE_DAYS = 400;

export function createApp({ store, port, staticDir, version = 'dev', subscriptions, assistant, weather, hue, commute, remote, backups, background = false }: AppOptions): Hono<{ Bindings: AppBindings }> {
  const app = new Hono<{ Bindings: AppBindings }>();
  /** Settings as the browser sees them: without subscription addresses. */
  const publicSettings = (): Record<string, unknown> => {
    const { subscriptions: _hidden, ...rest } = store.settings();
    return rest;
  };
  const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  // The phone listener answers only to the tailnet address, and everything on it
  // needs a sign-in except the files the sign-in page and "Add to Home Screen" use.
  const remoteHosts = remote?.hosts() ?? new Set<string>();
  const publicFiles = new Set(['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/sw.js']);

  // Request bodies are limited before anything reads them: a few KB for the
  // phone sign-in (it is reachable without a session), 50 MB for imports
  // (a whole calendar or a folder of notes), 5 MB for everything else.
  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: 'Request body too large' }, 413) });
  const loginLimit = limit(LOGIN_BODY_LIMIT);
  const importLimit = limit(IMPORT_BODY_LIMIT);
  const defaultLimit = limit(BODY_LIMIT);
  app.use('*', (c, next) => {
    const path = c.req.path;
    const mw = path === '/api/remote/login' ? loginLimit : path.startsWith('/api/import/') ? importLimit : defaultLimit;
    return mw(c, next);
  });

  app.use('*', async (c, next) => {
    const viaRemote = c.env?.remote === true;
    const hosts = viaRemote ? remoteHosts : allowedHosts;
    const host = new URL(c.req.url).host;
    if (!hosts.has(host)) return c.text('Forbidden host', 403);
    const method = c.req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = c.req.header('origin');
      if (origin && origin !== 'null' && !hosts.has(safeHost(origin))) {
        return c.json({ error: 'Cross-origin request refused' }, 403);
      }
      const hasBody = method === 'POST' || method === 'PATCH' || method === 'PUT';
      if (hasBody && !(c.req.header('content-type') ?? '').startsWith('application/json')) {
        return c.json({ error: 'Expected Content-Type: application/json' }, 415);
      }
    }
    if (viaRemote) {
      // Tailscale Funnel would put the address on the public internet: never answer those.
      if (c.req.header('tailscale-funnel-request')) return c.text('Second Brain is not available on the public internet', 403);
      const path = c.req.path;
      if (!remote?.verify(getCookie(c, SESSION_COOKIE)) && !publicFiles.has(path) && path !== '/api/remote/login') {
        c.header('cache-control', 'no-store');
        if (path.startsWith('/api/')) return c.json({ error: 'Sign in with your passcode first', login: true }, 401);
        if (method === 'GET' && !path.startsWith('/assets/')) {
          return c.html(loginPage(loginLanguage(store.settings().language, c.req.header('accept-language'))), 401);
        }
        return c.text('Sign in first', 401);
      }
    }
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof ValidationError) return c.json({ error: err.message, field: err.field }, 400);
    if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
    if (err instanceof ConflictError) return c.json({ error: err.message }, 409);
    if (err instanceof SyntaxError) return c.json({ error: 'Invalid JSON' }, 400);
    console.error(err);
    return c.json({ error: 'Internal error' }, 500);
  });

  /** Run a store command, tagging change events with the calling window's id. */
  const as = <T>(c: Context, fn: () => T): T => store.withOrigin(c.req.header('x-client-id') ?? null, fn);
  const json = async (c: Context): Promise<Record<string, unknown>> => {
    const body = await c.req.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ValidationError('body', 'expected an object');
    return body as Record<string, unknown>;
  };
  /** An item body from the browser: the server sets the timestamps itself. */
  const itemFields = async (c: Context): Promise<Record<string, unknown>> => {
    const { createdAt: _c, updatedAt: _u, completedAt: _d, ...fields } = await json(c);
    return fields;
  };

  app.get('/api/health', (c) => c.json({ ok: true, version, items: store.all().length }));

  app.get('/api/bootstrap', (c) =>
    c.json({
      items: store.all(),
      links: store.links(),
      settings: publicSettings(),
      tz: store.tz,
      today: store.today(),
      ai: assistant?.info() ?? { enabled: false },
      hue: hue?.info() ?? { enabled: false },
      commute: commute?.info() ?? { enabled: false },
      remote: remote?.info(c.env?.remote === true) ?? { enabled: false },
      system: { background, backups: backups?.info() ?? { enabled: false } },
      version,
    }),
  );

  app.get('/api/items', (c) => {
    const type = c.req.query('type');
    const items = store.all();
    return c.json(type ? items.filter((i) => i.type === type) : items);
  });

  app.get('/api/items/:id', (c) => {
    const id = c.req.param('id');
    return c.json({
      item: store.require(id),
      links: store.linksFrom(id),
      backlinks: store.backlinks(id),
      file: store.filePath(id),
    });
  });

  app.post('/api/items', async (c) => {
    const input = await itemFields(c);
    const item = as(c, () => store.create(input));
    return c.json({ item, links: store.linksFrom(item.id) }, 201);
  });

  app.patch('/api/items/:id', async (c) => {
    const patch = await itemFields(c);
    const item = as(c, () => store.update(c.req.param('id'), patch));
    return c.json({ item, links: store.linksFrom(item.id) });
  });

  app.delete('/api/items/:id', (c) => {
    as(c, () => store.remove(c.req.param('id')));
    return c.body(null, 204);
  });

  app.post('/api/items/:id/restore', (c) => {
    const item = as(c, () => store.restore(c.req.param('id')));
    return c.json({ item, links: store.linksFrom(item.id) });
  });

  app.get('/api/trash', (c) => c.json(store.trash()));

  app.delete('/api/trash/:id', (c) => {
    as(c, () => store.purge(c.req.param('id')));
    return c.body(null, 204);
  });

  app.post('/api/capture', async (c) => {
    const { text } = await json(c);
    if (typeof text !== 'string') throw new ValidationError('text', 'expected text');
    const item = as(c, () => store.capture(text));
    return c.json({ item, links: store.linksFrom(item.id) }, 201);
  });

  app.post('/api/journal', async (c) => {
    const { date } = await json(c);
    const item = as(c, () => store.ensureJournal(typeof date === 'string' ? date : undefined));
    return c.json({ item, links: store.linksFrom(item.id) });
  });

  app.post('/api/links', async (c) => {
    const { sourceId, type, targetId, targetTitle } = await json(c);
    const link = as(c, () =>
      store.addLink(String(sourceId), String(type), {
        id: typeof targetId === 'string' ? targetId : null,
        title: typeof targetTitle === 'string' ? targetTitle : null,
      }),
    );
    return c.json(link, 201);
  });

  app.delete('/api/links', (c) => {
    const q = (k: string) => c.req.query(k) ?? null;
    as(c, () => store.removeLink(String(q('sourceId')), String(q('type')), { id: q('targetId'), title: q('targetTitle') }));
    return c.body(null, 204);
  });

  app.get('/api/tags', (c) => c.json(store.tagCounts()));

  // ── Read-only calendar subscriptions ────────────────────────────────
  const subs = () => {
    if (!subscriptions) throw new NotFoundError('calendar subscriptions are not available');
    return subscriptions;
  };
  const describe = (s: Subscriptions) =>
    s.list().map((sub) => ({ id: sub.id, name: sub.name, color: sub.color, enabled: sub.enabled, address: displayUrl(sub.url), status: s.statusOf(sub.id) }));
  app.get('/api/subscriptions', (c) => c.json(describe(subs())));
  app.post('/api/subscriptions', async (c) => {
    try {
      await subs().add(await json(c));
    } catch (err) {
      // The error is a code (e.g. 'not-ics', 'http:404', 'duplicate') that the web app translates.
      if (err instanceof FeedError) return c.json({ error: err.code, code: err.code, message: err.message }, err.code === 'duplicate' ? 409 : 400);
      throw err;
    }
    return c.json(describe(subs()), 201);
  });
  app.patch('/api/subscriptions/:id', async (c) => {
    try {
      subs().update(c.req.param('id'), await json(c));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
    return c.json(describe(subs()));
  });
  app.delete('/api/subscriptions/:id', (c) => {
    subs().remove(c.req.param('id'));
    return c.json(describe(subs()));
  });
  app.post('/api/subscriptions/refresh', async (c) => {
    await subs().refreshAll();
    return c.json(describe(subs()));
  });
  app.get('/api/subscriptions/events', (c) => {
    const from = c.req.query('from') ?? '';
    const to = c.req.query('to') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return c.json({ error: 'expected from and to as YYYY-MM-DD' }, 400);
    if (diffDays(from, to) > MAX_EVENTS_RANGE_DAYS) return c.json({ error: `the range can be at most ${MAX_EVENTS_RANGE_DAYS} days` }, 400);
    return c.json(subscriptions ? subscriptions.occurrences(from, to) : []);
  });

  // ── Philips Hue (optional) ──────────────────────────────────────────
  const hueRoute = async (c: Context, run: (h: HueService) => Promise<unknown>) => {
    if (!hue || !hue.info().enabled) return c.json({ error: 'Philips Hue is not set up. See Settings → Philips Hue.' }, 503);
    try {
      return c.json(await run(hue));
    } catch (err) {
      if (err instanceof HueCommandError) return c.json({ error: err.message }, 400);
      if (err instanceof HueError) return c.json({ error: err.message }, err.status as 400 | 404 | 429 | 502 | 503);
      throw err;
    }
  };
  app.get('/api/hue', async (c) => {
    const info = hue?.info() ?? { enabled: false };
    if (!hue || !info.enabled) return c.json(info);
    try {
      return c.json({ ...info, state: await hue.state() });
    } catch (err) {
      if (err instanceof HueError) return c.json({ ...info, error: err.message });
      throw err;
    }
  });
  app.put('/api/hue/lights/:id', (c) => hueRoute(c, async (h) => h.setLight(c.req.param('id'), await json(c))));
  app.put('/api/hue/groups/:id', (c) => hueRoute(c, async (h) => h.setGroup(c.req.param('id'), await json(c))));
  app.post('/api/hue/scenes/:id', (c) => hueRoute(c, (h) => h.recallScene(c.req.param('id'))));
  app.post('/api/hue/all', (c) =>
    hueRoute(c, async (h) => {
      const { on } = await json(c);
      if (typeof on !== 'boolean') throw new HueCommandError('on must be true or false');
      return h.setAll(on);
    }),
  );

  // ── Commute (HSL) for the Today page ────────────────────────────────
  app.get('/api/commute', async (c) => {
    if (!commute || !commute.info().enabled) return c.json({ error: 'Commute planning is off: SECONDBRAIN_DIGITRANSIT_KEY is not set. See Settings → Commute.' }, 503);
    const date = c.req.query('date') ?? store.today();
    if (!isDate(date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
    const settings = store.settings();
    const home = homeFromSettings(settings.commuteHome);
    // Nothing is sent anywhere before a starting point is chosen.
    if (!home) return c.json({ date, home: null, trips: [], unplaced: [], atStart: [], fetchedAt: null, error: null });
    const events = eventsForDay(store.all(), subscriptions?.occurrences(date, date) ?? [], date, store.tz);
    return c.json(await commute.day(date, events, home, marginFromSettings(settings.commuteMargin)));
  });
  app.get('/api/commute/places', async (c) => {
    if (!commute || !commute.info().enabled) return c.json([]);
    try {
      return c.json(await commute.searchPlaces(c.req.query('q') ?? '', c.req.query('lang') === 'en' ? 'en' : 'fi'));
    } catch (err) {
      if (err instanceof CommuteError) return c.json({ error: err.message }, err.status as 429 | 502 | 503);
      throw err;
    }
  });

  // ── Weather for the Today page ──────────────────────────────────────
  app.get('/api/weather', async (c) => {
    const place = placeFromSettings(store.settings().weatherPlace);
    if (!weather) return c.json({ place, forecast: null, fetchedAt: null, error: null });
    return c.json(await weather.report(place));
  });
  app.get('/api/weather/places', async (c) => {
    if (!weather) return c.json([]);
    try {
      return c.json(await weather.searchPlaces(c.req.query('q') ?? '', c.req.query('lang') === 'fi' ? 'fi' : 'en'));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502);
    }
  });

  // ── The AI assistant (optional) ─────────────────────────────────────
  const ai = async (c: Context, run: (a: Assistant, body: Record<string, unknown>) => Promise<unknown>) => {
    if (!assistant || !assistant.info().enabled) return c.json({ error: 'The assistant is off. See Settings → AI assistant.' }, 503);
    try {
      return c.json(await run(assistant, await json(c)));
    } catch (err) {
      if (err instanceof AiError) return c.json({ error: err.message }, err.status as 400 | 502 | 503);
      throw err;
    }
  };
  app.get('/api/ai', (c) => c.json(assistant?.info() ?? { enabled: false }));
  app.post('/api/ai/summarize', (c) => ai(c, (a, body) => a.summarize(String(body.id))));
  app.post('/api/ai/links', (c) => ai(c, (a, body) => a.suggestLinks(String(body.id))));
  app.post('/api/ai/ask', (c) => ai(c, (a, body) => a.ask(typeof body.question === 'string' ? body.question : '')));
  app.post('/api/ai/chat', (c) =>
    ai(c, (a, body) => {
      let messages;
      try {
        messages = readConversation(body.messages);
      } catch (err) {
        throw new AiError((err as Error).message, 400);
      }
      return a.chat(messages);
    }),
  );

  app.get('/api/export/calendar.ics', (c) => {
    c.header('content-type', 'text/calendar; charset=utf-8');
    c.header('content-disposition', 'attachment; filename="second-brain.ics"');
    return c.body(store.exportIcs());
  });

  app.post('/api/import/ics', async (c) => {
    const { text } = await json(c);
    if (typeof text !== 'string' || !text.includes('BEGIN:VCALENDAR')) return c.json({ error: 'expected the text of an .ics file' }, 400);
    return c.json(store.importIcs(text));
  });

  app.post('/api/import/markdown', async (c) => {
    const { files } = await json(c);
    if (!Array.isArray(files)) return c.json({ error: 'expected files: [{ name, text }]' }, 400);
    const created: string[] = [];
    const errors: string[] = [];
    for (const file of files) {
      const name = typeof file?.name === 'string' ? file.name : '';
      if (!name || typeof file?.text !== 'string') {
        errors.push(`${name || '?'}: not a text file`);
        continue;
      }
      try {
        created.push(store.importMarkdownFile(name, file.text).id);
      } catch (err) {
        errors.push(`${name}: ${(err as Error).message}`);
      }
    }
    return c.json({ created: created.length, ids: created, errors });
  });

  app.get('/api/search', (c) => {
    const limit = Math.max(1, Math.min(200, Number(c.req.query('limit')) || 50));
    const result = store.search(c.req.query('q') ?? '', { limit });
    return c.json({
      total: result.total,
      warnings: result.query.warnings,
      hits: result.hits.map((h) => ({ id: h.item.id, score: h.score, snippet: h.snippet, inside: h.inside })),
    });
  });

  app.get('/api/settings', (c) => c.json(publicSettings()));

  app.patch('/api/settings', async (c) => {
    // Subscriptions have their own endpoints (their addresses can hold secrets).
    const { subscriptions: _ignored, ...patch } = await json(c);
    // The weather place is checked and rounded here; anything invalid clears it.
    if ('weatherPlace' in patch) patch.weatherPlace = patch.weatherPlace === null ? null : placeFromSettings(patch.weatherPlace);
    // So is the commute's starting point; the margin is kept within 0–60 minutes.
    if ('commuteHome' in patch) patch.commuteHome = homeFromSettings(patch.commuteHome);
    if ('commuteMargin' in patch) patch.commuteMargin = marginFromSettings(patch.commuteMargin);
    store.updateSettings(patch);
    return c.json(publicSettings());
  });

  app.post('/api/reconcile', (c) => c.json(as(c, () => store.reconcile())));

  // ── Phone access (Tailscale): sign in and out on the phone listener ──
  app.post('/api/remote/login', async (c) => {
    if (c.env?.remote !== true || !remote) return c.json({ error: 'Not found' }, 404);
    const body = await json(c);
    const result = remote.login(typeof body.passcode === 'string' ? body.passcode : '');
    if ('token' in result) {
      setCookie(c, SESSION_COOKIE, result.token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86_400 });
      return c.body(null, 204);
    }
    if (result.error === 'locked') {
      c.header('retry-after', String(result.retryAfter));
      return c.json({ error: 'Too many wrong passcodes. Try again later.', retryAfter: result.retryAfter }, 429);
    }
    return c.json({ error: 'Wrong passcode', triesLeft: result.triesLeft }, 401);
  });

  // "Back up now" in Settings.
  app.post('/api/backups', (c) => {
    if (!backups?.enabled) return c.json({ error: 'Automatic backups are off' }, 409);
    try {
      backups.runNow();
      return c.json(backups.info());
    } catch (err) {
      console.error(`Backup failed: ${detail(err)}`);
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  app.post('/api/remote/logout', (c) => {
    if (c.env?.remote !== true) return c.json({ error: 'Not found' }, 404);
    deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
    return c.body(null, 204);
  });

  // Live updates for open windows (other windows' edits, files changed outside the app).
  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const listener = (event: ChangeEvent): void => {
        void stream.writeSSE({ event: 'change', data: JSON.stringify(event) });
      };
      store.on('change', listener);
      stream.onAbort(() => {
        store.off('change', listener);
      });
      await stream.writeSSE({ event: 'hello', data: JSON.stringify({ version }) });
      while (!stream.aborted && !stream.closed) {
        await stream.sleep(25_000);
        await stream.writeSSE({ event: 'ping', data: '' });
      }
      store.off('change', listener);
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (staticDir && existsSync(join(staticDir, 'index.html'))) {
    app.use('/*', serveStatic({ root: staticDir }));
    // Read on each request so a rebuild is picked up without restarting.
    app.get('*', (c) => c.html(readFileSync(join(staticDir, 'index.html'), 'utf8')));
  } else {
    app.get('/', (c) =>
      c.html(
        `<!doctype html><meta charset="utf-8"><title>Second Brain</title>
         <body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.5">
         <h1>Second Brain is running</h1>
         <p>The API is up (<a href="/api/health">/api/health</a>). The web interface has not been built yet:
         run <code>npm run build</code>.</p></body>`,
      ),
    );
  }

  return app;
}

function safeHost(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return '';
  }
}
