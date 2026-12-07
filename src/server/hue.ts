// Philips Hue: the app talks to the Hue Bridge on your home network (the CLIP
// v2 API) with the bridge address and application key from .env. Nothing
// about your lights goes to the internet. The bridge has a self-signed
// certificate, so it is not verified; the traffic is still encrypted and
// stays inside your network. `npm run hue:pair` creates the key.
import http from 'node:http';
import https from 'node:https';
import { hostname } from 'node:os';
import { commandBody, HUE_RESOURCES, isHueId, normalizeHue, type HueResources, type HueState } from '../core/hue.ts';

export interface HueConfig {
  /** e.g. "https://192.168.0.83" (or http://… for an emulator). */
  base: string;
  key: string;
}

export interface HueInfo {
  enabled: boolean;
  /** The bridge's address (host only). */
  bridge?: string;
  /** Why it is off (shown in Settings). */
  problem?: string;
}

/** "192.168.0.83" → "https://192.168.0.83"; full http(s) URLs are kept (emulators, tests). */
export function bridgeBase(value: string): string | null {
  const text = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(text);
    if (url.username || url.password || !url.hostname) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

export function hueConfigFromEnv(env: NodeJS.ProcessEnv): { config: HueConfig | null; problem: string | null } {
  const bridge = env.SECONDBRAIN_HUE_BRIDGE?.trim();
  const key = env.SECONDBRAIN_HUE_KEY?.trim();
  if (!bridge && !key) return { config: null, problem: null };
  if (!bridge) return { config: null, problem: 'SECONDBRAIN_HUE_BRIDGE is not set (run npm run hue:pair)' };
  if (!key) return { config: null, problem: 'SECONDBRAIN_HUE_KEY is not set (run npm run hue:pair)' };
  const base = bridgeBase(bridge);
  if (!base) return { config: null, problem: `SECONDBRAIN_HUE_BRIDGE is not an address: ${bridge}` };
  return { config: { base, key }, problem: null };
}

export type Requester = (method: string, url: string, headers: Record<string, string>, body?: string) => Promise<{ status: number; text: string }>;

/** node:https without certificate checks (the bridge's certificate is self-signed); node:http for http:// addresses. */
export const nodeRequester: Requester = (method, url, headers, body) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const options = {
      method,
      headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) } : {}) },
      timeout: 8000,
    };
    const onResponse = (res: http.IncomingMessage) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    };
    const req = target.protocol === 'http:' ? http.request(target, options, onResponse) : https.request(target, { ...options, rejectUnauthorized: false }, onResponse);
    req.on('timeout', () => {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      req.destroy(err);
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

/** An error to show the user (never contains the key). */
export class HueError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

const STRUCTURE = ['room', 'zone', 'device', 'bridge_home'] as const;
const STATE_TTL = 1500;
const STRUCTURE_TTL = 60_000;

export class HueService {
  private readonly config: HueConfig | null;
  private readonly problem: string | null;
  private readonly request: Requester;
  private readonly clock: () => number;
  private cached: { at: number; state: HueState } | null = null;
  private structure: { at: number; data: Partial<HueResources> } | null = null;
  private inflight: Promise<HueState> | null = null;

  constructor(config: HueConfig | null, options: { request?: Requester; problem?: string | null; now?: () => number } = {}) {
    this.config = config;
    this.problem = options.problem ?? null;
    this.request = options.request ?? nodeRequester;
    this.clock = options.now ?? Date.now;
  }

  info(): HueInfo {
    if (!this.config) return { enabled: false, ...(this.problem ? { problem: this.problem } : {}) };
    return { enabled: true, bridge: new URL(this.config.base).host };
  }

  private async call(method: string, path: string, body?: unknown): Promise<{ data: unknown[]; errors: string[] }> {
    const config = this.config;
    if (!config) throw new HueError('Philips Hue is not set up.', 503);
    const host = new URL(config.base).host;
    let res: { status: number; text: string };
    try {
      res = await this.request(method, `${config.base}${path}`, { 'hue-application-key': config.key, accept: 'application/json' }, body === undefined ? undefined : JSON.stringify(body));
    } catch (err) {
      throw new HueError(
        (err as Error).name === 'TimeoutError' ? `The Hue Bridge at ${host} did not answer in 8 seconds.` : `Could not reach the Hue Bridge at ${host}. Is it on, and on the same network?`,
      );
    }
    let json: { data?: unknown[]; errors?: { description?: string }[] } | null = null;
    try {
      json = JSON.parse(res.text);
    } catch {
      // not JSON: handled by the status below
    }
    const errors = (Array.isArray(json?.errors) ? json.errors : []).map((e) => String(e?.description ?? '')).filter(Boolean);
    if (res.status === 401 || res.status === 403) throw new HueError('The Hue Bridge did not accept the key. Pair again with npm run hue:pair.');
    if (res.status === 404) throw new HueError('The Hue Bridge does not know that light, room or scene. Was it removed?', 404);
    if (res.status === 429) throw new HueError('The Hue Bridge is busy. Try again in a moment.', 429);
    // 207: done, but some lights did not confirm (e.g. switched off at the wall).
    if (res.status !== 207 && (res.status < 200 || res.status >= 300)) throw new HueError(`The Hue Bridge answered ${res.status}${errors[0] ? `: ${errors[0]}` : ''}`);
    if (!json || !Array.isArray(json.data)) throw new HueError('The Hue Bridge sent an unexpected answer.');
    return { data: json.data, errors };
  }

  /** Lights, rooms, zones and scenes, at most 1.5 s old. Room layout is re-read every minute. */
  async state(fresh = false): Promise<HueState> {
    if (!fresh && this.cached && this.clock() - this.cached.at < STATE_TTL) return this.cached.state;
    if (!fresh && this.inflight) return this.inflight;
    const promise = this.readState();
    this.inflight = promise;
    promise.then(
      () => this.inflight === promise && (this.inflight = null),
      () => this.inflight === promise && (this.inflight = null),
    );
    return promise;
  }

  private async readState(): Promise<HueState> {
    const needStructure = !this.structure || this.clock() - this.structure.at >= STRUCTURE_TTL;
    const types = HUE_RESOURCES.filter((t) => needStructure || !(STRUCTURE as readonly string[]).includes(t));
    const lists = await Promise.all(types.map((t) => this.call('GET', `/clip/v2/resource/${t}`).then((r) => r.data)));
    const fetched = Object.fromEntries(types.map((t, i) => [t, lists[i]])) as Partial<HueResources>;
    if (needStructure) this.structure = { at: this.clock(), data: Object.fromEntries(STRUCTURE.map((t) => [t, fetched[t] ?? []])) };
    const state = normalizeHue({ ...this.structure!.data, ...fetched } as HueResources);
    this.cached = { at: this.clock(), state };
    return state;
  }

  private async command(path: 'light' | 'grouped_light' | 'scene', id: string, body: Record<string, unknown>): Promise<{ warnings: string[]; state: HueState }> {
    if (!isHueId(id)) throw new HueError('That is not a Hue id.', 400);
    const { errors } = await this.call('PUT', `/clip/v2/resource/${path}/${id}`, body);
    this.cached = null;
    return { warnings: errors, state: await this.state(true) };
  }

  async setLight(id: string, command: unknown) {
    return this.command('light', id, commandBody(command));
  }

  /** A room or zone, through its grouped_light. */
  async setGroup(groupedLightId: string, command: unknown) {
    return this.command('grouped_light', groupedLightId, commandBody(command));
  }

  async recallScene(id: string) {
    return this.command('scene', id, { recall: { action: 'active' } });
  }

  async setAll(on: boolean) {
    const state = await this.state();
    if (!state.allId) throw new HueError('The Hue Bridge has no group for the whole home.');
    return this.command('grouped_light', state.allId, { on: { on } });
  }
}

// ── Pairing (npm run hue:pair) ──────────────────────────────────────────

/** "secondbrain#<computer>", as the bridge lists it under connected apps (max 40 characters). */
export function deviceTypeFor(host = hostname()): string {
  return `secondbrain#${host.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 19) || 'computer'}`;
}

/**
 * Ask the bridge for a new application key, retrying while the link button
 * has not been pressed. Returns the key; throws when time runs out.
 */
export async function pairBridge(
  request: Requester,
  base: string,
  options: { deviceType: string; tries?: number; wait?: (ms: number) => Promise<void>; onWaiting?: (left: number) => void },
): Promise<string> {
  const tries = options.tries ?? 30;
  const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let i = 0; i < tries; i++) {
    let res: { status: number; text: string };
    try {
      res = await request('POST', `${base}/api`, { accept: 'application/json' }, JSON.stringify({ devicetype: options.deviceType, generateclientkey: true }));
    } catch {
      throw new HueError(`Could not reach the Hue Bridge at ${new URL(base).host}.`);
    }
    let answer: { success?: { username?: string }; error?: { type?: number; description?: string } }[] = [];
    try {
      answer = JSON.parse(res.text);
    } catch {
      // handled below
    }
    const first = Array.isArray(answer) ? answer[0] : undefined;
    if (typeof first?.success?.username === 'string') return first.success.username;
    if (first?.error?.type !== 101) throw new HueError(`The Hue Bridge refused: ${first?.error?.description ?? `HTTP ${res.status}`}`);
    options.onWaiting?.(tries - i - 1);
    if (i < tries - 1) await wait(2000);
  }
  throw new HueError('The button on the Hue Bridge was not pressed in time. Run npm run hue:pair again.');
}

/** Bridges on this network, from Philips' discovery service (used only when no address is set). */
export async function discoverBridges(fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<string[]> {
  const res = await fetcher('https://discovery.meethue.com/', { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`discovery.meethue.com answered ${res.status}`);
  const list = (await res.json()) as { internalipaddress?: unknown }[];
  return (Array.isArray(list) ? list : []).map((b) => b?.internalipaddress).filter((ip): ip is string => typeof ip === 'string' && ip.length > 0);
}

/** Set KEY=value lines in the text of a .env file, keeping everything else (comments included). */
/** The bridge and key from the OpenHue CLI's config (~/.openhue/config.yaml), if it has both. */
export function readOpenHueConfig(text: string): { bridge: string; key: string } | null {
  const field = (name: string) => {
    const m = new RegExp(`^${name}:[ \\t]*(.*?)[ \\t]*$`, 'm').exec(text);
    return m ? m[1].replace(/^(['"])(.*)\1$/, '$2').trim() : '';
  };
  const bridge = field('bridge');
  const key = field('key');
  return bridge && key ? { bridge, key } : null;
}

export function setEnvValues(text: string, values: Record<string, string>): string {
  let out = text;
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const pattern = new RegExp(`^${key}=.*$`, 'm');
    if (pattern.test(out)) out = out.replace(pattern, () => line);
    else out = `${out}${out === '' || out.endsWith('\n') ? '' : '\n'}${line}\n`;
  }
  return out;
}
