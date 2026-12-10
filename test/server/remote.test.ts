import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import {
  checkPasscode,
  hashPasscode,
  LOCK_MINUTES,
  loginLanguage,
  loginPage,
  MAX_TRIES,
  passcodeProblem,
  RemoteAccess,
  remoteConfigFromEnv,
  remoteOrigin,
  SESSION_COOKIE,
  SESSION_DAYS,
  urlFromTailscaleStatus,
} from '../../src/server/remote.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

// A fictional tailnet and passcode; the hash is made when the tests run.
const PASSCODE = 'correct horse battery';
const HASH = hashPasscode(PASSCODE);
const URL_ = 'https://laptop.tail0000.ts.net';
const CONFIG = { port: 4312, url: URL_, passcodeHash: HASH };
const quiet = { log: () => {} };

describe('passcode hashing', () => {
  it('checks a passcode against its hash', () => {
    assert.match(HASH, /^scrypt\$[\w-]+\$[\w-]{43}$/);
    assert.ok(checkPasscode(PASSCODE, HASH));
    assert.ok(!checkPasscode('wrong horse battery', HASH));
    assert.ok(!checkPasscode(PASSCODE, 'not-a-hash'));
    assert.notEqual(hashPasscode(PASSCODE), HASH, 'a new salt every time');
  });

  it('treats composed and decomposed letters the same', () => {
    assert.ok(checkPasscode('pa\u0308a\u0308sykoodi', hashPasscode('pääsykoodi')));
  });

  it('asks for at least six characters', () => {
    assert.match(passcodeProblem('12345') ?? '', /at least 6/);
    assert.equal(passcodeProblem('123456'), null);
  });
});

describe('phone access settings from env', () => {
  const env = (vars: Record<string, string>) => remoteConfigFromEnv(vars as NodeJS.ProcessEnv, 4310);

  it('is off when nothing is set', () => {
    assert.deepEqual(env({}), { config: null, problem: null });
    assert.deepEqual(env({ SECONDBRAIN_REMOTE_URL: ' ', SECONDBRAIN_REMOTE_PASSCODE_HASH: '', SECONDBRAIN_REMOTE_PORT: '' }), { config: null, problem: null });
  });

  it('reads the address, the hash and the port', () => {
    assert.deepEqual(env({ SECONDBRAIN_REMOTE_URL: `${URL_}/`, SECONDBRAIN_REMOTE_PASSCODE_HASH: HASH, SECONDBRAIN_REMOTE_PORT: '' }).config, CONFIG);
    assert.equal(env({ SECONDBRAIN_REMOTE_URL: URL_, SECONDBRAIN_REMOTE_PASSCODE_HASH: HASH, SECONDBRAIN_REMOTE_PORT: '4400' }).config?.port, 4400);
  });

  it('explains what is missing or wrong', () => {
    assert.match(env({ SECONDBRAIN_REMOTE_URL: URL_ }).problem ?? '', /PASSCODE_HASH is not set/);
    assert.match(env({ SECONDBRAIN_REMOTE_URL: URL_, SECONDBRAIN_REMOTE_PASSCODE_HASH: 'hunter22' }).problem ?? '', /not a passcode hash/);
    assert.match(env({ SECONDBRAIN_REMOTE_URL: 'http://laptop.tail0000.ts.net', SECONDBRAIN_REMOTE_PASSCODE_HASH: HASH }).problem ?? '', /https:\/\//);
    assert.match(env({ SECONDBRAIN_REMOTE_PASSCODE_HASH: HASH }).problem ?? '', /https:\/\//);
    assert.match(env({ SECONDBRAIN_REMOTE_URL: URL_, SECONDBRAIN_REMOTE_PASSCODE_HASH: HASH, SECONDBRAIN_REMOTE_PORT: '4310' }).problem ?? '', /other than 4310/);
  });

  it('accepts only https addresses', () => {
    assert.equal(remoteOrigin(`${URL_}/some/path`), URL_);
    assert.equal(remoteOrigin('https://me:pw@laptop.tail0000.ts.net'), null);
    assert.equal(remoteOrigin('laptop.tail0000.ts.net'), null);
  });

  it("reads this computer's address from tailscale status", () => {
    assert.equal(urlFromTailscaleStatus({ BackendState: 'Running', Self: { DNSName: 'Laptop.tail0000.ts.net.' } }), URL_);
    assert.throws(() => urlFromTailscaleStatus({ BackendState: 'NeedsLogin' }), /not connected \(state: NeedsLogin\)/);
    assert.throws(() => urlFromTailscaleStatus(null), /not connected/);
    assert.throws(() => urlFromTailscaleStatus({ BackendState: 'Running', Self: {} }), /MagicDNS/);
  });
});

describe('RemoteAccess', () => {
  it('signs in with the right passcode and checks the session', () => {
    let clock = Date.parse('2026-12-08T12:00:00Z');
    const remote = new RemoteAccess(CONFIG, { now: () => clock, ...quiet });
    const result = remote.login(PASSCODE);
    assert.ok('token' in result);
    assert.ok(remote.verify(result.token));
    assert.ok(!remote.verify(undefined));
    const [expires, random, mac] = result.token.split('.');
    assert.ok(!remote.verify([expires, random, `${mac.slice(0, -2)}${mac.endsWith('AA') ? 'BB' : 'AA'}`].join('.')), 'a changed signature');
    assert.ok(!remote.verify([(parseInt(expires, 36) + 1000).toString(36), random, mac].join('.')), 'a changed expiry');
    clock += SESSION_DAYS * 86_400_000 + 1;
    assert.ok(!remote.verify(result.token), 'expired');
  });

  it('signs every device out when the passcode changes', () => {
    const before = new RemoteAccess(CONFIG, quiet).login(PASSCODE);
    assert.ok('token' in before);
    assert.ok(new RemoteAccess(CONFIG, quiet).verify(before.token), 'survives a restart');
    assert.ok(!new RemoteAccess({ ...CONFIG, passcodeHash: hashPasscode(PASSCODE) }, quiet).verify(before.token));
  });

  it('pauses sign-in after five wrong passcodes', () => {
    let clock = 0;
    const log: string[] = [];
    const remote = new RemoteAccess(CONFIG, { now: () => clock, log: (m) => log.push(m) });
    for (let i = 1; i < MAX_TRIES; i++) assert.deepEqual(remote.login('nope nope'), { error: 'wrong', triesLeft: MAX_TRIES - i });
    assert.deepEqual(remote.login('nope nope'), { error: 'locked', retryAfter: LOCK_MINUTES * 60 });
    clock += 60_000;
    assert.deepEqual(remote.login(PASSCODE), { error: 'locked', retryAfter: (LOCK_MINUTES - 1) * 60 }, 'even the right passcode waits');
    clock += LOCK_MINUTES * 60_000;
    assert.ok('token' in remote.login(PASSCODE));
    assert.equal(log.length, MAX_TRIES + 1);
    assert.match(log.at(-2) ?? '', /paused for 15 minutes/);
    assert.ok(!log.join('\n').includes('nope'), 'the log never shows what was typed');
  });

  it('is off without settings', () => {
    const remote = new RemoteAccess(null, { problem: 'SECONDBRAIN_REMOTE_PASSCODE_HASH is not set' });
    assert.deepEqual(remote.info(), { enabled: false, problem: 'SECONDBRAIN_REMOTE_PASSCODE_HASH is not set' });
    assert.ok(!remote.verify('x'));
    assert.equal(remote.hosts().size, 0);
  });

  it('shows the sign-in page in the app language', () => {
    assert.equal(loginLanguage('fi', 'en-US'), 'fi');
    assert.equal(loginLanguage('auto', 'fi-FI,fi;q=0.9,en;q=0.8'), 'fi');
    assert.equal(loginLanguage('auto', 'en-GB'), 'en');
    assert.equal(loginLanguage(undefined, undefined), 'en');
    assert.match(loginPage('fi'), /Pääsykoodi/);
    assert.match(loginPage('en'), /type="password"/);
  });
});

describe('phone access over the API', () => {
  let t: TestStore;
  beforeEach(() => {
    t = openTestStore();
  });
  afterEach(() => t.cleanup());

  const LOCAL = 'http://127.0.0.1:4310';
  // Tailscale serve forwards plain HTTP to the phone listener, keeping the tailnet name as the Host.
  const PHONE = 'http://laptop.tail0000.ts.net';
  type App = ReturnType<typeof createApp>;
  const make = (now?: () => number): App => createApp({ store: t.store, port: 4310, remote: new RemoteAccess(CONFIG, { ...quiet, now }) });
  const phone = (app: App, path: string, init: RequestInit = {}) => app.request(`${PHONE}${path}`, init, { remote: true });
  const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const remoteOf = async (res: Response): Promise<unknown> => ((await res.json()) as { remote: unknown }).remote;
  const signIn = async (app: App): Promise<string> => {
    const res = await phone(app, '/api/remote/login', post({ passcode: PASSCODE }));
    assert.equal(res.status, 204);
    return (res.headers.get('set-cookie') ?? '').split(';')[0];
  };

  it("leaves the laptop's own address as it was", async () => {
    const app = make();
    assert.equal((await app.request(`${LOCAL}/api/health`)).status, 200);
    const boot = await (await app.request(`${LOCAL}/api/bootstrap`)).text();
    assert.deepEqual(JSON.parse(boot).remote, { enabled: true, url: URL_, here: false });
    assert.ok(!boot.includes(HASH.split('$')[2]), 'the passcode hash never reaches the browser');
    assert.equal((await app.request(`${LOCAL}/api/remote/login`, post({ passcode: PASSCODE }))).status, 404);
    assert.equal((await app.request(`${PHONE}/api/health`)).status, 403, 'the tailnet name only works on the phone listener');
    assert.deepEqual(await remoteOf(await createApp({ store: t.store, port: 4310 }).request(`${LOCAL}/api/bootstrap`)), { enabled: false });
  });

  it('needs a sign-in for everything on the phone listener', async () => {
    const app = make();
    const api = await phone(app, '/api/bootstrap');
    assert.equal(api.status, 401);
    assert.deepEqual(await api.json(), { error: 'Sign in with your passcode first', login: true });
    const page = await phone(app, '/');
    assert.equal(page.status, 401);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(await page.text(), /type="password"/);
    assert.equal((await phone(app, '/assets/index-abc123.js')).status, 401);
    assert.equal((await phone(app, '/api/items', post({ type: 'note', title: 'x' }, { origin: URL_ }))).status, 401);
    assert.equal(t.store.all().length, 0);
    // The files "Add to Home Screen" needs pass (404 here: tests have no built web app).
    assert.equal((await phone(app, '/manifest.webmanifest')).status, 404);
  });

  it('signs in, then serves data and takes edits', async () => {
    const app = make();
    const wrong = await phone(app, '/api/remote/login', post({ passcode: 'wrong passcode' }));
    assert.deepEqual([wrong.status, wrong.headers.get('set-cookie')], [401, null]);

    const res = await phone(app, '/api/remote/login', post({ passcode: PASSCODE }, { origin: URL_ }));
    assert.equal(res.status, 204);
    const setCookie = res.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.startsWith(`${SESSION_COOKIE}=`));
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${SESSION_DAYS * 86_400}`]) assert.ok(setCookie.includes(part), part);
    const cookie = setCookie.split(';')[0];

    const boot = await phone(app, '/api/bootstrap', { headers: { cookie } });
    assert.equal(boot.status, 200);
    assert.deepEqual(await remoteOf(boot), { enabled: true, url: URL_, here: true });
    const created = await phone(app, '/api/items', post({ type: 'note', title: 'From the phone' }, { cookie, origin: URL_ }));
    assert.equal(created.status, 201);
    assert.deepEqual(t.store.all().map((i) => i.title), ['From the phone']);

    const out = await phone(app, '/api/remote/logout', post({}, { cookie, origin: URL_ }));
    assert.equal(out.status, 204);
    assert.match(out.headers.get('set-cookie') ?? '', new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`));
  });

  it('refuses other websites, other host names and Funnel', async () => {
    const app = make();
    const cookie = await signIn(app);
    const note = { type: 'note', title: 'x' };
    assert.equal((await phone(app, '/api/items', post(note, { cookie, origin: 'https://evil.example' }))).status, 403);
    assert.equal((await phone(app, '/api/items', post(note, { cookie, origin: LOCAL }))).status, 403, 'the laptop origin is not the phone origin');
    assert.equal((await app.request('http://evil.example/api/bootstrap', { headers: { cookie } }, { remote: true })).status, 403);
    assert.equal((await phone(app, '/api/bootstrap', { headers: { cookie, 'tailscale-funnel-request': '?1' } })).status, 403);
    const otherPasscode = createApp({ store: t.store, port: 4310, remote: new RemoteAccess({ ...CONFIG, passcodeHash: hashPasscode('another passcode') }, quiet) });
    assert.equal((await phone(otherPasscode, '/api/bootstrap', { headers: { cookie } })).status, 401);
    assert.equal(t.store.all().length, 0);
  });

  it('answers 429 while sign-in is paused', async () => {
    const app = make(() => 0);
    for (let i = 0; i < MAX_TRIES; i++) await phone(app, '/api/remote/login', post({ passcode: 'nope nope' }));
    const res = await phone(app, '/api/remote/login', post({ passcode: PASSCODE }));
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), String(LOCK_MINUTES * 60));
    assert.equal(res.headers.get('set-cookie'), null);
    // A huge body is refused before it is read, also while sign-in is paused.
    assert.equal((await phone(app, '/api/remote/login', post({ passcode: 'x'.repeat(5000) }))).status, 413);
  });

  it('refuses a sign-in body over 4 KB before reading it', async () => {
    const app = make();
    const res = await phone(app, '/api/remote/login', post({ passcode: 'x'.repeat(5000) }));
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('set-cookie'), null);
    await signIn(app);
  });
});
