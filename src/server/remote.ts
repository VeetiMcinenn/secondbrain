// Phone access through Tailscale. `tailscale serve` forwards this computer's
// private tailnet address (https://<machine>.<tailnet>.ts.net) to a second
// listener on 127.0.0.1:<remote port> (main.ts). Everything that arrives there
// needs the passcode; the laptop's own address keeps working as before. The
// passcode is kept only as a scrypt hash in .env (npm run remote:setup), and a
// sign-in is a signed cookie, so nothing about sessions is stored on disk.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const DEFAULT_REMOTE_PORT = 4312;
export const SESSION_COOKIE = 'sb_session';
export const SESSION_DAYS = 90;
export const MIN_PASSCODE = 6;
/** Wrong passcodes in a row before sign-in pauses, and for how long. */
export const MAX_TRIES = 5;
export const LOCK_MINUTES = 15;

export interface RemoteConfig {
  /** Port of the phone listener (127.0.0.1 only; Tailscale forwards to it). */
  port: number;
  /** The address the phone opens, e.g. https://laptop.tail1234.ts.net. */
  url: string;
  /** `scrypt$<salt>$<hash>` of the passcode (never the passcode itself). */
  passcodeHash: string;
}

export interface RemoteInfo {
  enabled: boolean;
  url?: string;
  /** This request came in through the phone address. */
  here?: boolean;
  problem?: string;
}

export type LoginResult = { token: string } | { error: 'wrong'; triesLeft: number } | { error: 'locked'; retryAfter: number };

export function remoteConfigFromEnv(env: NodeJS.ProcessEnv, localPort: number): { config: RemoteConfig | null; problem: string | null } {
  const url = env.SECONDBRAIN_REMOTE_URL?.trim() ?? '';
  const passcodeHash = env.SECONDBRAIN_REMOTE_PASSCODE_HASH?.trim() ?? '';
  if (!url && !passcodeHash) return { config: null, problem: null };
  const setup = ' (run npm run remote:setup)';
  if (!passcodeHash) return { config: null, problem: `SECONDBRAIN_REMOTE_PASSCODE_HASH is not set${setup}` };
  if (!parseHash(passcodeHash)) return { config: null, problem: `SECONDBRAIN_REMOTE_PASSCODE_HASH is not a passcode hash${setup}` };
  const origin = remoteOrigin(url);
  if (!origin) return { config: null, problem: `SECONDBRAIN_REMOTE_URL must be an https:// address${setup}` };
  const port = Number(env.SECONDBRAIN_REMOTE_PORT?.trim() || DEFAULT_REMOTE_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === localPort) {
    return { config: null, problem: `SECONDBRAIN_REMOTE_PORT must be a port other than ${localPort}` };
  }
  return { config: { port, url: origin, passcodeHash }, problem: null };
}

/** `https://host[:port]` without a path, or null when the text is not an https address. */
export function remoteOrigin(text: string): string | null {
  try {
    const u = new URL(text);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** This computer's tailnet address from `tailscale status --json`. */
export function urlFromTailscaleStatus(status: unknown): string {
  const s = (status ?? {}) as { BackendState?: string; Self?: { DNSName?: string } };
  if (s.BackendState !== 'Running') {
    throw new Error(`Tailscale is not connected (state: ${s.BackendState ?? 'unknown'}). Open Tailscale, sign in, and try again.`);
  }
  const name = s.Self?.DNSName?.trim().replace(/\.$/, '');
  if (!name) throw new Error('Tailscale did not report a name for this computer. Turn on MagicDNS in the Tailscale admin console (DNS page).');
  return `https://${name.toLowerCase()}`;
}

export function passcodeProblem(passcode: string): string | null {
  if (passcode.length < MIN_PASSCODE) return `Use at least ${MIN_PASSCODE} characters.`;
  if (passcode.length > 200) return 'Use at most 200 characters.';
  return null;
}

const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPasscode(passcode: string, salt: Buffer = randomBytes(16)): string {
  const hash = scryptSync(passcode.normalize('NFC'), salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function checkPasscode(passcode: string, stored: string): boolean {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const hash = scryptSync(passcode.normalize('NFC'), parsed.salt, parsed.hash.length, SCRYPT);
  return timingSafeEqual(hash, parsed.hash);
}

function parseHash(stored: string): { salt: Buffer; hash: Buffer } | null {
  const m = /^scrypt\$([A-Za-z0-9_-]{16,})\$([A-Za-z0-9_-]{43})$/.exec(stored);
  return m ? { salt: Buffer.from(m[1], 'base64url'), hash: Buffer.from(m[2], 'base64url') } : null;
}

export class RemoteAccess {
  readonly config: RemoteConfig | null;
  private readonly problem: string | null;
  private readonly key: Buffer | null;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private failures = 0;
  private lockedUntil = 0;

  constructor(config: RemoteConfig | null, options: { problem?: string | null; now?: () => number; log?: (message: string) => void } = {}) {
    this.config = config;
    this.problem = options.problem ?? null;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.log(message));
    // Sessions are signed with a key derived from the passcode hash, so a new passcode signs every device out.
    this.key = config ? createHmac('sha256', config.passcodeHash).update('secondbrain-session-v1').digest() : null;
  }

  info(here = false): RemoteInfo {
    if (!this.config) return { enabled: false, ...(this.problem ? { problem: this.problem } : {}) };
    return { enabled: true, url: this.config.url, here };
  }

  /** Host headers the phone listener answers to: the tailnet address, and the listener itself for checks on this computer. */
  hosts(): Set<string> {
    if (!this.config) return new Set();
    const { port, url } = this.config;
    return new Set([new URL(url).host, `127.0.0.1:${port}`, `localhost:${port}`]);
  }

  login(passcode: string): LoginResult {
    if (!this.config) return { error: 'wrong', triesLeft: 0 };
    const now = this.now();
    if (now < this.lockedUntil) return { error: 'locked', retryAfter: Math.ceil((this.lockedUntil - now) / 1000) };
    if (!checkPasscode(passcode, this.config.passcodeHash)) {
      this.failures++;
      if (this.failures < MAX_TRIES) {
        this.log(`Phone access: wrong passcode (${MAX_TRIES - this.failures} more before a ${LOCK_MINUTES}-minute pause)`);
        return { error: 'wrong', triesLeft: MAX_TRIES - this.failures };
      }
      this.failures = 0;
      this.lockedUntil = now + LOCK_MINUTES * 60_000;
      this.log(`Phone access: ${MAX_TRIES} wrong passcodes in a row, sign-in is paused for ${LOCK_MINUTES} minutes`);
      return { error: 'locked', retryAfter: LOCK_MINUTES * 60 };
    }
    this.failures = 0;
    this.log('Phone access: a device signed in');
    const body = `${(now + SESSION_DAYS * 86_400_000).toString(36)}.${randomBytes(16).toString('base64url')}`;
    return { token: `${body}.${this.mac(body).toString('base64url')}` };
  }

  /** Whether a session cookie was signed by us and has not expired. */
  verify(token: string | undefined): boolean {
    if (!token || !this.key) return false;
    const m = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!m || !(parseInt(m[1], 36) > this.now())) return false;
    const given = Buffer.from(m[3], 'base64url');
    const expected = this.mac(`${m[1]}.${m[2]}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private mac(text: string): Buffer {
    return createHmac('sha256', this.key!).update(text).digest();
  }
}

/** The sign-in page's language: the app's language setting, or the browser's when it is "auto". */
export function loginLanguage(setting: unknown, acceptLanguage: string | undefined): 'en' | 'fi' {
  if (setting === 'en' || setting === 'fi') return setting;
  return /^\s*fi\b/i.test(acceptLanguage ?? '') ? 'fi' : 'en';
}

const LOGIN_TEXT = {
  en: {
    heading: 'Sign in',
    lead: 'Enter your passcode to open Second Brain on this device.',
    label: 'Passcode',
    button: 'Sign in',
    wrong: 'Wrong passcode.',
    locked: 'Too many wrong tries. Try again in {n} min.',
    offline: 'Could not reach Second Brain. Is the laptop awake?',
    note: 'A private connection through Tailscale. To change the passcode, run npm run remote:setup on the laptop.',
  },
  fi: {
    heading: 'Kirjaudu sisään',
    lead: 'Avaa Second Brain tällä laitteella syöttämällä pääsykoodisi.',
    label: 'Pääsykoodi',
    button: 'Kirjaudu',
    wrong: 'Väärä pääsykoodi.',
    locked: 'Liian monta väärää yritystä. Yritä uudelleen {n} min kuluttua.',
    offline: 'Second Brainiin ei saatu yhteyttä. Onko kannettava hereillä?',
    note: 'Yksityinen yhteys Tailscalen kautta. Pääsykoodin voi vaihtaa kannettavalla komennolla npm run remote:setup.',
  },
} as const;

/** A small self-contained page (no app code, no data) that posts the passcode and reloads. */
export function loginPage(lang: 'en' | 'fi'): string {
  const t = LOGIN_TEXT[lang];
  const messages = JSON.stringify({ wrong: t.wrong, locked: t.locked, offline: t.offline }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon-192.png">
<title>Second Brain</title>
<style>
:root { --bg: #f7f7f5; --surface: #fff; --text: #1f2328; --muted: #6b6f76; --border: #e3e3e0; --accent: #3d5bd9; --warn: #b42318; }
@media (prefers-color-scheme: dark) { :root { --bg: #17181b; --surface: #1f2024; --text: #e8e8e6; --muted: #9a9ca3; --border: #33353b; --accent: #7088ff; --warn: #f97066; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { width: 100%; max-width: 380px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 28px 24px; }
img { width: 44px; height: 44px; }
h1 { font-size: 22px; margin: 10px 0 4px; }
p { margin: 0 0 18px; color: var(--muted); }
label { display: block; font-weight: 600; margin-bottom: 6px; }
input { width: 100%; font: inherit; font-size: 17px; padding: 11px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); color: var(--text); }
button { width: 100%; margin-top: 14px; font: inherit; font-weight: 600; padding: 12px; border: 0; border-radius: 10px; background: var(--accent); color: #fff; }
button:disabled { opacity: 0.6; }
.error { color: var(--warn); min-height: 1.5em; margin: 10px 0 0; }
.note { font-size: 13px; margin: 14px 0 0; }
</style>
</head>
<body>
<main>
<img src="/icon.svg" alt="">
<h1>${t.heading}</h1>
<p>${t.lead}</p>
<form id="login">
<label for="passcode">${t.label}</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" required autofocus>
<button type="submit">${t.button}</button>
<p class="error" id="error" role="alert"></p>
</form>
<p class="note">${t.note}</p>
</main>
<script>
const T = ${messages};
const form = document.getElementById('login');
const input = document.getElementById('passcode');
const error = document.getElementById('error');
const button = form.querySelector('button');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  error.textContent = '';
  try {
    const res = await fetch('/api/remote/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: input.value }) });
    if (res.ok) return location.reload();
    const data = await res.json().catch(() => ({}));
    error.textContent = res.status === 429 ? T.locked.replace('{n}', String(Math.ceil((data.retryAfter || 60) / 60))) : T.wrong;
    input.select();
  } catch {
    error.textContent = T.offline;
  }
  button.disabled = false;
});
</script>
</body>
</html>
`;
}
