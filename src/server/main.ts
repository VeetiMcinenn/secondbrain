// Entry point: `npm start`. Opens the data folder, imports any outside edits,
// watches the vault and serves the API + web app on http://127.0.0.1:<port>.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { isValidTimeZone } from '../core/time.ts';
import { Store } from '../storage/store.ts';
import { createApp } from './app.ts';
import { keepDailyNotes } from './daily.ts';
import { Subscriptions } from './subscriptions.ts';
import { aiConfigFromEnv, Assistant } from './ai.ts';
import { WeatherService } from './weather.ts';
import { hueConfigFromEnv, HueService } from './hue.ts';
import { commuteConfigFromEnv, CommuteService } from './commute.ts';
import { RemoteAccess, remoteConfigFromEnv } from './remote.ts';
import { backupConfigFromEnv, Backups, type BackupConfig } from './backups.ts';

export interface ServerConfig {
  dataDir: string;
  port: number;
  tz: string;
  /** Daily backups; left out (off) for the demo and tests. */
  backups?: { config: BackupConfig; problem: string | null };
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env'); // values already set win
  const port = Number(env.SECONDBRAIN_PORT ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid SECONDBRAIN_PORT: ${env.SECONDBRAIN_PORT}`);
  const tz = env.SECONDBRAIN_TZ ?? 'Europe/Helsinki';
  if (!isValidTimeZone(tz)) throw new Error(`Invalid SECONDBRAIN_TZ: ${tz}`);
  return { dataDir: resolve(env.SECONDBRAIN_DATA_DIR ?? 'data'), port, tz, backups: backupConfigFromEnv(env) };
}

export function startServer(config: ServerConfig): { store: Store; close: () => void } {
  const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;
  const store = new Store({ dataDir: config.dataDir, tz: config.tz });
  store.startWatching();
  const stopDailyNotes = keepDailyNotes(store);
  const subscriptions = new Subscriptions(store, { dataDir: config.dataDir });
  subscriptions.start();
  const aiConfig = aiConfigFromEnv(process.env);
  const hueConfig = hueConfigFromEnv(process.env);
  const hue = new HueService(hueConfig.config, { problem: hueConfig.problem });
  const assistant = new Assistant(store, aiConfig.config, {
    problem: aiConfig.problem,
    external: (from, to) => subscriptions.occurrences(from, to),
    hue,
  });
  const weather = new WeatherService({ dataDir: config.dataDir, tz: config.tz });
  const commute = new CommuteService(commuteConfigFromEnv(process.env), { dataDir: config.dataDir, tz: config.tz });
  const remoteEnv = remoteConfigFromEnv(process.env, config.port);
  const remote = new RemoteAccess(remoteEnv.config, { problem: remoteEnv.problem });
  const backups = new Backups({ dataDir: config.dataDir, tz: config.tz, config: config.backups?.config ?? null, problem: config.backups?.problem });
  const background = process.env.SECONDBRAIN_BACKGROUND === '1';
  const app = createApp({ store, port: config.port, staticDir: resolve('dist/web'), version, subscriptions, assistant, weather, hue, commute, remote, backups, background });
  const server = serve({ fetch: app.fetch, port: config.port, hostname: '127.0.0.1' }, (info) => {
    console.log(`Second Brain ${version} → http://127.0.0.1:${info.port}`);
    console.log(`Data folder: ${config.dataDir}`);
    const ai = assistant.info();
    if (ai.enabled) console.log(`AI assistant: ${ai.provider} · ${ai.model} at ${ai.host}${ai.local ? ' (on this computer)' : ''}`);
    else if (ai.problem) console.log(`AI assistant is off: ${ai.problem}`);
    const lights = hue.info();
    if (lights.enabled) console.log(`Philips Hue: bridge at ${lights.bridge}`);
    else if (lights.problem) console.log(`Philips Hue is off: ${lights.problem}`);
    if (commute.info().enabled) console.log('Commute (HSL): on');
    if (remoteEnv.problem) console.log(`Phone access is off: ${remoteEnv.problem}`);
    const backupInfo = backups.info();
    if (backupInfo.enabled) console.log(`Daily backups: ${backupInfo.dir} (keeps ${backupInfo.keep}${backupInfo.copy ? ', with a second copy' : ''})`);
    if (backupInfo.problem) console.log(backupInfo.problem);
    backups.start(); // after the listener is up, so the first backup never delays the start
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} is already in use. Is Second Brain already running, maybe in the background (npm run background -- --status)? (Set SECONDBRAIN_PORT to change the port.)`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
  // Phone access: a second listener that only Tailscale forwards to. Requests on
  // it are marked `remote`, so they need the passcode (app.ts).
  const phone = remoteEnv.config;
  const remoteServer = phone
    ? serve({ fetch: (req, env) => app.fetch(req, { ...env, remote: true }), port: phone.port, hostname: '127.0.0.1' }, () =>
        console.log(`Phone access (Tailscale): ${phone.url} (passcode required)`),
      )
    : null;
  remoteServer?.on('error', (err: NodeJS.ErrnoException) => {
    const reason = err.code === 'EADDRINUSE' ? `port ${phone?.port} is already in use (set SECONDBRAIN_REMOTE_PORT)` : err.message;
    console.error(`Phone access is off: ${reason}`);
  });
  const close = (): void => {
    stopDailyNotes();
    backups.stop();
    subscriptions.stop();
    remoteServer?.close();
    server.close();
    store.close();
  };
  return { store, close };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { close } = startServer(configFromEnv());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      close();
      process.exit(0);
    });
  }
}
