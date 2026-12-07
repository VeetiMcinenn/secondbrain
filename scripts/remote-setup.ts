// `npm run remote:setup`: open Second Brain on your phone through Tailscale.
// Asks for a passcode (typed hidden, saved only as a hash in .env), saves this
// computer's tailnet address and points `tailscale serve` at the phone listener
// (127.0.0.1:4312), reachable only from your own devices. Run it again to
// change the passcode, which signs every device out.
// `npm run remote:setup -- --off` turns phone access off again.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setEnvValues } from '../src/server/hue.ts';
import { DEFAULT_REMOTE_PORT, hashPasscode, MIN_PASSCODE, passcodeProblem, urlFromTailscaleStatus } from '../src/server/remote.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const args = process.argv.slice(2);
const port = Number(process.env.SECONDBRAIN_REMOTE_PORT?.trim() || DEFAULT_REMOTE_PORT);

/** Runs the Tailscale command-line tool; the text is its stdout and stderr together. */
function tailscale(cli: string, argv: string[]): { ok: boolean; text: string } {
  const r = spawnSync(cli, argv, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw r.error;
  return { ok: r.status === 0, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

/** The usual install place first, then PATH. */
function findTailscale(): string {
  const candidates =
    process.platform === 'win32'
      ? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale']
      : process.platform === 'darwin'
        ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale']
        : ['tailscale'];
  for (const cli of candidates) {
    try {
      if (tailscale(cli, ['version']).ok) return cli;
    } catch {
      // not here; try the next one
    }
  }
  throw new Error('Tailscale is not installed on this computer. Get it from https://tailscale.com/download, sign in, and run this again.');
}

function saveEnv(values: Record<string, string>): void {
  const current = existsSync('.env') ? readFileSync('.env', 'utf8') : existsSync('.env.example') ? readFileSync('.env.example', 'utf8') : '';
  writeFileSync('.env', setEnvValues(current, values));
}

/** Reads one line without showing it (a * per character). */
function askHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  return new Promise((resolvePromise, reject) => {
    const chars: string[] = [];
    const finish = (error?: Error): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolvePromise(chars.join(''));
    };
    const onData = (chunk: string): void => {
      if (chunk.startsWith('\u001b')) return; // arrow keys and the like
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003') return finish(new Error('Cancelled.'));
        if (ch === '\u007f' || ch === '\b') {
          if (chars.pop() !== undefined) process.stdout.write('\b \b');
        } else if (ch >= ' ') {
          chars.push(ch);
          process.stdout.write('*');
        }
      }
    };
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.resume();
  });
}

async function readStdin(): Promise<string> {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.replace(/\r?\n$/, '');
}

/** A new passcode, or null to keep the current one. */
async function choosePasscode(hasOne: boolean): Promise<string | null> {
  if (args.includes('--passcode-stdin')) {
    const passcode = await readStdin();
    const problem = passcodeProblem(passcode);
    if (problem) throw new Error(problem);
    return passcode;
  }
  if (!process.stdin.isTTY) {
    throw new Error('This terminal cannot hide what you type. Run npm run remote:setup in PowerShell or Windows Terminal.');
  }
  console.log(
    hasOne
      ? '\nType a new passcode, or press Enter to keep the current one.'
      : `\nChoose a passcode for your phone: at least ${MIN_PASSCODE} characters (a few words are easier to type on a phone than random letters).`,
  );
  for (;;) {
    const first = await askHidden('Passcode: ');
    if (!first && hasOne) return null;
    const problem = passcodeProblem(first);
    if (problem) {
      console.log(problem);
      continue;
    }
    if ((await askHidden('Type it again: ')) === first) return first;
    console.log('The two did not match. Try again.');
  }
}

try {
  const cli = findTailscale();
  if (args.includes('--off')) {
    tailscale(cli, ['serve', '--https=443', 'off']);
    saveEnv({ SECONDBRAIN_REMOTE_URL: '', SECONDBRAIN_REMOTE_PASSCODE_HASH: '' });
    console.log('Phone access is off: Tailscale no longer forwards to Second Brain, and the passcode hash is gone from .env.');
    console.log('Restart Second Brain (npm start).');
    process.exit(0);
  }

  const status = tailscale(cli, ['status', '--json']);
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(status.text);
  } catch {
    // not running: urlFromTailscaleStatus explains
  }
  const url = urlFromTailscaleStatus(parsed);
  console.log(`This computer's private Tailscale address: ${url}`);

  const passcode = await choosePasscode(Boolean(process.env.SECONDBRAIN_REMOTE_PASSCODE_HASH?.trim()));
  saveEnv({ SECONDBRAIN_REMOTE_URL: url, ...(passcode === null ? {} : { SECONDBRAIN_REMOTE_PASSCODE_HASH: hashPasscode(passcode) }) });
  console.log(passcode === null ? 'Kept the current passcode.' : 'Saved in .env as a hash (the passcode itself is not stored anywhere).');

  const serve = tailscale(cli, ['serve', '--bg', '--https=443', `http://127.0.0.1:${port}`]);
  if (!serve.ok || /not enabled/i.test(serve.text)) {
    const link = /https:\/\/login\.tailscale\.com\/\S+/.exec(serve.text)?.[0];
    throw new Error(
      link
        ? `Tailscale needs HTTPS switched on for your account first. Open ${link}, approve, and run npm run remote:setup again.`
        : `tailscale serve did not work: ${serve.text}`,
    );
  }
  console.log(`\nTailscale forwards ${url} to Second Brain (127.0.0.1:${port}), only for devices in your tailnet.`);
  console.log('Next:');
  console.log('  1. Restart Second Brain (stop npm start with Ctrl+C and start it again).');
  console.log(`  2. On your phone, switch Tailscale on, open ${url} in Safari and sign in with the passcode.`);
  console.log('  3. Optional: Share → Add to Home Screen, so it opens like an app.');
} catch (err) {
  console.error(`\n${(err as Error).message}`);
  process.exit(1);
}
