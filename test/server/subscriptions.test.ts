import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { displayUrl, feedUrl, feedUrls, isPrivateAddress, MAX_OCCURRENCES, normalizeUrl, Subscriptions } from '../../src/server/subscriptions.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:ohtu@uni.example',
  'SUMMARY:Ohjelmistotuotanto',
  'DTSTART;TZID=Europe/Helsinki:20261208T121500',
  'DTEND;TZID=Europe/Helsinki:20261208T140000',
  'RRULE:FREQ=WEEKLY;COUNT=3',
  'LOCATION:Exactum B123',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:party@uni.example',
  'SUMMARY:Pikkujoulut',
  'DTSTART;VALUE=DATE:20261211',
  'DTEND;VALUE=DATE:20261212',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('calendar subscriptions', () => {
  let t: TestStore;
  let served: { status: number; body: string } | Error;
  /** Answers for particular addresses (redirects, fallbacks), checked before `served`. */
  let routes: Record<string, () => Response>;
  const requested: string[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requested.push(String(input));
    assert.equal(init?.redirect, 'manual', 'redirects are followed by hand');
    const route = routes[String(input)];
    if (route) return route();
    if (served instanceof Error) throw served;
    return new Response(served.body, { status: served.status });
  }) as typeof fetch;
  const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  const looked: string[] = [];
  const lookup = async (host: string) => {
    looked.push(host);
    if (host === 'intranet.example') return ['192.168.1.10'];
    if (host === 'sneaky.example') return ['203.0.113.5', '::1'];
    return ['203.0.113.7'];
  };
  let subs: Subscriptions;

  beforeEach(() => {
    t = openTestStore();
    served = { status: 200, body: FEED };
    requested.length = 0;
    looked.length = 0;
    routes = {};
    subs = new Subscriptions(t.store, { dataDir: t.dir, fetch: fakeFetch, lookup });
  });
  afterEach(() => {
    subs.stop();
    t.cleanup();
  });

  it('checks and hides addresses', () => {
    assert.equal(feedUrl('webcal://uni.example/cal.ics?token=s3cret'), 'https://uni.example/cal.ics?token=s3cret');
    assert.equal(normalizeUrl(' WEBCAL://Uni.Example/cal.ics'), 'webcal://uni.example/cal.ics');
    assert.deepEqual(feedUrls('webcal://uni.example/cal.ics'), ['https://uni.example/cal.ics', 'http://uni.example/cal.ics']);
    assert.deepEqual(feedUrls('webcals://uni.example/cal.ics'), ['https://uni.example/cal.ics']);
    assert.deepEqual(feedUrls('http://uni.example/cal.ics'), ['http://uni.example/cal.ics']);
    assert.throws(() => feedUrl('file:///etc/passwd'), /must start with/);
    assert.throws(() => feedUrl('not a url'), /not a valid address/);
    assert.equal(displayUrl('https://calendar.google.com/calendar/ical/abc/private-XYZ/basic.ics'), 'calendar.google.com/calendar/…');
    assert.equal(displayUrl('https://uni.example/feed.ics'), 'uni.example/feed.ics');
  });

  it('subscribes, expands occurrences in a range and keeps the items untouched', async () => {
    const { subscription, status } = await subs.add({ name: 'Opetus', url: 'webcal://uni.example/feed.ics', color: 'teal' });
    assert.equal(requested[0], 'https://uni.example/feed.ics');
    assert.deepEqual([status.ok, status.events], [true, 2]);
    const occ = subs.occurrences('2026-12-07', '2026-12-20');
    assert.deepEqual(
      occ.map((o) => [o.title, o.start, o.end, o.allDay, o.calendarName, o.color]),
      [
        ['Ohjelmistotuotanto', '2026-12-08T12:15', '2026-12-08T14:00', false, 'Opetus', 'teal'],
        ['Pikkujoulut', '2026-12-11', '2026-12-11', true, 'Opetus', 'teal'],
        ['Ohjelmistotuotanto', '2026-12-15T12:15', '2026-12-15T14:00', false, 'Opetus', 'teal'],
      ],
    );
    assert.equal(occ[0].location, 'Exactum B123');
    assert.equal(t.store.all().length, 0, 'subscriptions are not items');
    subs.update(subscription.id, { enabled: false });
    assert.deepEqual(subs.occurrences('2026-12-07', '2026-12-20'), []);
  });

  it('keeps the last good copy when a fetch fails, also after a restart', async () => {
    const { subscription } = await subs.add({ url: 'https://uni.example/feed.ics' });
    assert.equal(subscription.name, 'uni.example');
    served = new Error('getaddrinfo ENOTFOUND uni.example');
    const status = await subs.refresh(subscription.id);
    assert.deepEqual([status.ok, status.error, status.events], [false, 'unreachable', 2]);
    assert.equal(subs.occurrences('2026-12-07', '2026-12-13').length, 2);
    served = { status: 200, body: '<html>Login</html>' };
    assert.equal((await subs.refresh(subscription.id)).error, 'not-ics');
    served = { status: 404, body: 'Not found' };
    assert.equal((await subs.refresh(subscription.id)).error, 'http:404');

    const restarted = new Subscriptions(t.store, { dataDir: t.dir, fetch: fakeFetch });
    restarted.loadCache();
    assert.equal(restarted.occurrences('2026-12-07', '2026-12-13').length, 2);
    subs.remove(subscription.id);
    assert.equal(existsSync(join(t.dir, 'subscriptions')), true);
    assert.deepEqual(subs.list(), []);
  });

  it('works over the API', async () => {
    const app = createApp({ store: t.store, port: 4310, subscriptions: subs });
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`http://127.0.0.1:4310${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const added = await call('POST', '/api/subscriptions', { name: 'Opetus', url: 'https://uni.example/feed.ics?token=s3cret' });
    assert.equal(added.status, 201);
    const list = (await added.json()) as { id: string; address: string; status: { events: number } }[];
    assert.deepEqual([list.length, list[0].address, list[0].status.events], [1, 'uni.example/feed.ics/…', 2]);
    assert.ok(!JSON.stringify(list).includes('s3cret'), 'the secret token is not sent back');
    const boot = await (await call('GET', '/api/bootstrap')).text();
    assert.ok(!boot.includes('s3cret') && !boot.includes('"subscriptions"'), 'nor with the settings');
    await call('PATCH', '/api/settings', { subscriptions: [], theme: 'dark' });
    assert.equal(subs.list().length, 1, 'settings cannot overwrite subscriptions');
    const ftp = await call('POST', '/api/subscriptions', { url: 'ftp://x' });
    assert.deepEqual([ftp.status, ((await ftp.json()) as { error: string }).error], [400, 'scheme']);
    const again = await call('POST', '/api/subscriptions', { url: 'webcal://UNI.example/feed.ics?token=s3cret' });
    assert.deepEqual([again.status, ((await again.json()) as { error: string }).error], [409, 'duplicate']);
    served = { status: 404, body: 'Not found' };
    const missing = await call('POST', '/api/subscriptions', { url: 'https://uni.example/other.ics' });
    assert.deepEqual([missing.status, ((await missing.json()) as { error: string }).error], [400, 'http:404']);
    assert.equal(subs.list().length, 1, 'a failing address is not saved');
    const events = (await (await call('GET', '/api/subscriptions/events?from=2026-12-07&to=2026-12-13')).json()) as unknown[];
    assert.equal(events.length, 2);
    assert.equal((await call('GET', '/api/subscriptions/events?from=x&to=y')).status, 400);
    assert.equal((await call('GET', '/api/subscriptions/events?from=2026-01-01&to=2027-02-05')).status, 200, '400 days is fine');
    assert.equal((await call('GET', '/api/subscriptions/events?from=2026-01-01&to=2027-02-06')).status, 400, 'a longer range is refused');
    assert.equal(((await (await call('DELETE', `/api/subscriptions/${list[0].id}`)).json()) as unknown[]).length, 0);
  });

  it('refuses a failing address or a duplicate and saves nothing', async () => {
    served = { status: 200, body: '<html>Login</html>' };
    await assert.rejects(subs.add({ url: 'https://uni.example/page' }), (err: Error & { code?: string }) => err.code === 'not-ics');
    served = { status: 404, body: '' };
    await assert.rejects(subs.add({ url: 'https://uni.example/feed.ics' }), (err: Error & { code?: string }) => err.code === 'http:404');
    assert.deepEqual(subs.list(), []);
    served = { status: 200, body: FEED };
    await subs.add({ url: 'https://uni.example/feed.ics' });
    for (const url of ['https://uni.example/feed.ics', 'webcal://uni.example/feed.ics', 'http://UNI.example:80/feed.ics#x']) {
      await assert.rejects(subs.add({ url }), (err: Error & { code?: string }) => err.code === 'duplicate', url);
    }
    assert.equal(subs.list().length, 1);
  });

  it('tries webcal:// as https:// first, then as http://', async () => {
    routes['https://uni.example/feed.ics'] = () => {
      throw new TypeError('fetch failed');
    };
    const { subscription, status } = await subs.add({ url: 'webcal://uni.example/feed.ics' });
    assert.deepEqual(requested, ['https://uni.example/feed.ics', 'http://uni.example/feed.ics']);
    assert.deepEqual([status.ok, status.events, subscription.url], [true, 2, 'webcal://uni.example/feed.ics']);
    // An http error on https:// is a real answer: no fallback.
    requested.length = 0;
    routes['https://uni.example/feed.ics'] = () => new Response('', { status: 403 });
    assert.equal((await subs.refresh(subscription.id)).error, 'http:403');
    assert.deepEqual(requested, ['https://uni.example/feed.ics']);
  });

  it('follows redirects only to public addresses', async () => {
    assert.ok(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.100.1.1', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '[::1]'].every(isPrivateAddress));
    assert.ok(!['203.0.113.7', '8.8.8.8', '2001:db8::1', '::ffff:8.8.8.8'].some(isPrivateAddress));
    // Numeric host forms are normalised by URL before the check.
    assert.equal(new URL('http://0x7f000001/').hostname, '127.0.0.1');
    assert.equal(new URL('http://2130706433/').hostname, '127.0.0.1');

    const blockedTargets = [
      'http://127.0.0.1:4310/api/export/calendar.ics',
      'http://0x7f000001/x.ics',
      'http://2130706433/x.ics',
      'http://[::1]:4310/x.ics',
      'http://[fe80::1]/x.ics',
      'http://[fd00::1]/x.ics',
      'http://192.168.1.1/x.ics',
      'http://intranet.example/x.ics',
      'http://sneaky.example/x.ics',
      'file:///etc/passwd',
    ];
    for (const target of blockedTargets) {
      routes['https://feeds.example/cal.ics'] = redirect(target);
      await assert.rejects(subs.add({ url: 'https://feeds.example/cal.ics' }), (err: Error & { code?: string }) => err.code === 'redirect-blocked', target);
    }
    assert.ok(!requested.some((u) => !u.startsWith('https://feeds.example')), 'no blocked target was fetched');
    assert.deepEqual(looked, ['intranet.example', 'sneaky.example']);

    // A relative redirect on a public host is followed.
    routes['https://feeds.example/cal.ics'] = redirect('/v2/cal.ics');
    routes['https://feeds.example/v2/cal.ics'] = redirect('https://cdn.example/cal.ics');
    const { status } = await subs.add({ url: 'https://feeds.example/cal.ics' });
    assert.deepEqual([status.ok, status.events], [true, 2]);
    assert.deepEqual(requested.slice(-3), ['https://feeds.example/cal.ics', 'https://feeds.example/v2/cal.ics', 'https://cdn.example/cal.ics']);

    // A loop ends.
    routes['https://loop.example/a.ics'] = redirect('https://loop.example/b.ics');
    routes['https://loop.example/b.ics'] = redirect('https://loop.example/a.ics');
    await assert.rejects(subs.add({ url: 'https://loop.example/a.ics' }), (err: Error & { code?: string }) => err.code === 'too-many-redirects');

    // An address typed in directly may be local (a feed on this computer or the LAN).
    const local = await subs.add({ url: 'http://127.0.0.1:4393/cal.ics' });
    assert.equal(local.status.ok, true);
  });

  it('stops reading a feed past 20 MB', async () => {
    routes['https://big.example/declared.ics'] = () => new Response('BEGIN:VCALENDAR', { headers: { 'content-length': String(30 * 1024 * 1024) } });
    await assert.rejects(subs.add({ url: 'https://big.example/declared.ics' }), (err: Error & { code?: string }) => err.code === 'too-large');
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(65);
    routes['https://big.example/endless.ics'] = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled++;
            controller.enqueue(chunk);
          },
        }),
      );
    await assert.rejects(subs.add({ url: 'https://big.example/endless.ics' }), (err: Error & { code?: string }) => err.code === 'too-large');
    assert.ok(pulled <= 25, `stopped after ${pulled} MB`);
    // Multi-byte characters count as bytes: 7 M three-byte characters is 21 MB.
    routes['https://big.example/wide.ics'] = () => new Response(`BEGIN:VCALENDAR\n${'€'.repeat(7 * 1024 * 1024)}`);
    await assert.rejects(subs.add({ url: 'https://big.example/wide.ics' }), (err: Error & { code?: string }) => err.code === 'too-large');
    assert.deepEqual(subs.list(), []);
  });

  it('caps the occurrences of one answer', async () => {
    const events = Array.from({ length: 40 }, (_, i) => [
      'BEGIN:VEVENT',
      `UID:daily-${i}@uni.example`,
      `SUMMARY:Daily ${i}`,
      'DTSTART;VALUE=DATE:20260101',
      'RRULE:FREQ=DAILY',
      'END:VEVENT',
    ]).flat();
    served = { status: 200, body: ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n') };
    await subs.add({ url: 'https://uni.example/daily.ics' });
    assert.equal(subs.occurrences('2026-01-01', '2026-01-10').length, 400);
    const year = subs.occurrences('2026-01-01', '2026-12-31');
    assert.equal(year.length, MAX_OCCURRENCES, 'at most 500 per event and MAX_OCCURRENCES in all');
  });

  it('with the real fetch: refuses a redirect to this computer and stops an endless body', async () => {
    let written = 0;
    const server = createServer((req, res) => {
      if (req.url === '/feed.ics') return void res.writeHead(200, { 'content-type': 'text/calendar' }).end(FEED);
      if (req.url === '/redirect.ics') return void res.writeHead(302, { location: '/feed.ics' }).end();
      res.writeHead(200, { 'content-type': 'text/calendar' });
      const more = () => {
        while (written < 200 * 1024 * 1024 && res.write(Buffer.alloc(64 * 1024, 65))) written += 64 * 1024;
      };
      res.on('drain', more);
      more();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const real = new Subscriptions(t.store, { dataDir: t.dir });
      assert.equal((await real.add({ url: `${base}/feed.ics` })).status.events, 2, 'a local address typed in directly works');
      await assert.rejects(real.add({ url: `${base}/redirect.ics` }), (err: Error & { code?: string }) => err.code === 'redirect-blocked');
      await assert.rejects(real.add({ url: `${base}/endless.ics` }), (err: Error & { code?: string }) => err.code === 'too-large');
      assert.ok(written < 100 * 1024 * 1024, `the server could write ${written} bytes`);
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});
