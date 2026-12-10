// The optional AI assistant: summarize a note, suggest links, answer
// questions over your own data. Off unless you configure a provider in .env
// (see .env.example); the key is read from the environment only and is never
// logged, stored or sent to the browser. Nothing is sent anywhere until you
// press one of the assistant's buttons, and then only what that action needs.
//
// Two kinds of provider keep it simple: Anthropic's Messages API, and the
// OpenAI-style chat completions API, which OpenAI and most local model
// servers (Ollama, LM Studio, llama.cpp) speak. With a local server nothing
// leaves your computer.
import { askPrompt, citedItems, keywords, linkPrompt, parseLinkSuggestions, summarizePrompt, unlinkUnknown, type LinkSuggestion, type Prompt } from '../core/assistant.ts';
import { CHAT_TOOLS, chatSystemPrompt, conversationIds, historyForModel, LIGHT_TOOLS, linkify, type ChatMessage } from '../core/chat.ts';
import { msToLocal } from '../core/time.ts';
import { ChatTools } from './chat.ts';
import type { ExternalOccurrence } from './subscriptions.ts';
import type { HueService } from './hue.ts';
import { occurrencesBetween } from '../core/recurrence.ts';
import { addDays } from '../core/time.ts';
import { isOpenTask, type Item } from '../core/types.ts';
import type { Store } from '../storage/store.ts';

export type Provider = 'anthropic' | 'openai';

export interface AiConfig {
  provider: Provider;
  model: string;
  baseUrl: string;
  /** Not needed by local servers. */
  apiKey: string | null;
}

export interface AiInfo {
  enabled: boolean;
  provider?: Provider;
  model?: string;
  /** Where requests go (host only). */
  host?: string;
  /** True when the model runs on this computer. */
  local?: boolean;
  /** Why it is off (shown in Settings). */
  problem?: string;
}

/** The assistant's settings from the environment; null with a reason when it is off. */
export function aiConfigFromEnv(env: NodeJS.ProcessEnv): { config: AiConfig | null; problem: string | null } {
  const provider = env.SECONDBRAIN_AI_PROVIDER?.trim().toLowerCase();
  if (!provider) return { config: null, problem: null };
  if (provider !== 'anthropic' && provider !== 'openai') {
    return { config: null, problem: `SECONDBRAIN_AI_PROVIDER must be "anthropic" or "openai", not "${provider}"` };
  }
  const model = env.SECONDBRAIN_AI_MODEL?.trim();
  if (!model) return { config: null, problem: 'SECONDBRAIN_AI_MODEL is not set' };
  const baseUrl = (env.SECONDBRAIN_AI_BASE_URL?.trim() || (provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1')).replace(/\/+$/, '');
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
  } catch {
    return { config: null, problem: 'SECONDBRAIN_AI_BASE_URL is not a valid http(s) address' };
  }
  const apiKey =
    env.SECONDBRAIN_AI_API_KEY?.trim() || (provider === 'anthropic' ? env.ANTHROPIC_API_KEY?.trim() : env.OPENAI_API_KEY?.trim()) || null;
  if (!apiKey && !isLocal(baseUrl)) return { config: null, problem: 'SECONDBRAIN_AI_API_KEY is not set' };
  return { config: { provider, model, baseUrl, apiKey }, problem: null };
}

function isLocal(baseUrl: string): boolean {
  const host = new URL(baseUrl).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/** An error to show the user (the message never contains the key). */
export class AiError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

/** Tool-use rounds per chat turn: enough to look up, show and create, not to loop forever. */
export const CHAT_ROUNDS = 6;
/** Tool calls run per model reply, and per chat turn; the rest are refused. */
export const MAX_ROUND_CALLS = 10;
export const MAX_TURN_CALLS = 20;

const TOO_MANY_CALLS = `Not run: at most ${MAX_ROUND_CALLS} tool calls per reply and ${MAX_TURN_CALLS} per answer. Tell the user what was done, and that they can ask for the rest.`;
const TOO_MANY_STEPS = 'The assistant needed too many steps and stopped before answering.';
const FINAL_NUDGE = 'That was the last tool step for this answer. Answer the user now from what you have, without calling tools.';

export interface ChatResult {
  message: ChatMessage;
  steps: string[];
  /**
   * The turn ended early, after changes were made (`provider`: the provider
   * failed) or without an answer (`steps`). The cards so far are in message;
   * the browser shows the error but does not offer to send the turn again.
   */
  error?: { code: 'provider' | 'steps'; message: string };
}

/** Some local models think out loud first. */
function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export class Assistant {
  private readonly store: Store;
  private readonly config: AiConfig | null;
  private readonly problem: string | null;
  private readonly fetcher: typeof fetch;
  private readonly external: (from: string, to: string) => ExternalOccurrence[];
  private readonly clock: () => number;
  private readonly hue: HueService | null;

  constructor(
    store: Store,
    config: AiConfig | null,
    options: {
      fetch?: typeof fetch;
      problem?: string | null;
      external?: (from: string, to: string) => ExternalOccurrence[];
      now?: () => number;
      /** Lets the chat control the lights (only when Hue is set up). */
      hue?: HueService | null;
    } = {},
  ) {
    this.store = store;
    this.config = config;
    this.problem = options.problem ?? null;
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.external = options.external ?? (() => []);
    this.clock = options.now ?? Date.now;
    this.hue = options.hue?.info().enabled ? options.hue : null;
  }

  info(): AiInfo {
    if (!this.config) return { enabled: false, ...(this.problem ? { problem: this.problem } : {}) };
    return { enabled: true, provider: this.config.provider, model: this.config.model, host: new URL(this.config.baseUrl).host, local: isLocal(this.config.baseUrl) };
  }

  private requireConfig(): AiConfig {
    if (!this.config) throw new AiError('The assistant is off. Set it up in .env (see Settings).', 503);
    return this.config;
  }

  /** One request to the model; returns its text. */
  async complete(prompt: Prompt, maxTokens = 1024): Promise<string> {
    const config = this.requireConfig();
    const anthropic = config.provider === 'anthropic';
    const body = anthropic
      ? { model: config.model, max_tokens: maxTokens, system: prompt.system, messages: [{ role: 'user', content: prompt.user }] }
      : { model: config.model, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] };
    const data = await this.request(body);
    const text = anthropic
      ? (data?.content ?? []).filter((c: { type?: string }) => c?.type === 'text').map((c: { text: string }) => c.text).join('')
      : data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new AiError('The model returned an empty answer.');
    return stripThinking(text);
  }

  /** POST to the provider; errors become messages fit to show (never containing the key). */
  private async request(body: unknown): Promise<Record<string, any>> {
    const config = this.requireConfig();
    const anthropic = config.provider === 'anthropic';
    const url = anthropic ? `${config.baseUrl}/v1/messages` : `${config.baseUrl}/chat/completions`;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (anthropic) {
      headers['anthropic-version'] = '2023-06-01';
      if (config.apiKey) headers['x-api-key'] = config.apiKey;
    } else if (config.apiKey) {
      headers.authorization = `Bearer ${config.apiKey}`;
    }
    let res: Response;
    try {
      res = await this.fetcher(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    } catch (err) {
      const timeout = (err as Error).name === 'TimeoutError';
      throw new AiError(timeout ? 'The model did not answer in 90 seconds.' : `Could not reach ${new URL(config.baseUrl).host}. Are you online?`);
    }
    const data = (await res.json().catch(() => null)) as Record<string, any> | null;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) throw new AiError('The API key was not accepted (check SECONDBRAIN_AI_API_KEY).');
      if (res.status === 404) throw new AiError(`The model "${config.model}" was not found (check SECONDBRAIN_AI_MODEL).`);
      if (res.status === 429) throw new AiError('The provider is rate limiting or the account is out of credit. Try again later.');
      const detail = typeof data?.error?.message === 'string' ? `: ${data.error.message.slice(0, 200)}` : '';
      throw new AiError(`The provider answered ${res.status}${detail}`.replaceAll(config.apiKey ?? '\u0000', '…'));
    }
    return data ?? {};
  }

  /**
   * One chat turn: the model answers the conversation, calling tools (look
   * things up, show cards, create items, propose changes to confirm) as it
   * goes, for at most CHAT_ROUNDS rounds and MAX_TURN_CALLS calls, then once
   * more without tools so it has to answer. Returns the reply as text and
   * cards. When the provider fails after an item was created, or the model
   * never answered, the cards so far come back with `error` (so Undo works,
   * and the browser does not offer to repeat the turn).
   */
  async chat(messages: ChatMessage[]): Promise<ChatResult> {
    const config = this.requireConfig();
    const tools = new ChatTools({ store: this.store, external: this.external, hue: this.hue, knownIds: conversationIds(messages) });
    const steps: string[] = [];
    const lights = this.hue !== null;
    const available = lights ? [...CHAT_TOOLS, ...LIGHT_TOOLS] : CHAT_TOOLS;
    const system = chatSystemPrompt(msToLocal(this.clock(), this.store.tz), this.store.tz, { lights });
    const history = historyForModel(messages);
    let calls = 0;
    /** Runs one call, or refuses it past the caps (#n is its place in this round). */
    const run = async (name: string, input: unknown, n: number): Promise<{ content: string; error: boolean }> => {
      if (n >= MAX_ROUND_CALLS || calls >= MAX_TURN_CALLS) {
        return { content: JSON.stringify({ error: TOO_MANY_CALLS }), error: true };
      }
      calls++;
      steps.push(name);
      const { result, error } = await tools.run(name, input);
      return { content: JSON.stringify(result), error };
    };
    let answered = false;
    let outOfRounds = false;
    let failure: AiError | null = null;

    try {
      if (config.provider === 'anthropic') {
        const convo: Record<string, any>[] = history.map((t) => ({ role: t.role, content: t.text }));
        const toolSpecs = available.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
        for (let round = 0; round <= CHAT_ROUNDS; round++) {
          const last = round === CHAT_ROUNDS;
          outOfRounds = last;
          // The last request may not call tools (it must answer); the conversation has tool blocks, so tools stay defined.
          if (last) convo.at(-1)!.content.push({ type: 'text', text: FINAL_NUDGE });
          const data = await this.request({ model: config.model, max_tokens: 2000, system, tools: toolSpecs, ...(last ? { tool_choice: { type: 'none' } } : {}), messages: convo });
          const content = Array.isArray(data.content) ? (data.content as Record<string, any>[]) : [];
          for (const c of content) if (c?.type === 'text' && typeof c.text === 'string') tools.addText(stripThinking(c.text));
          const toolCalls = content.filter((c) => c?.type === 'tool_use' && typeof c.id === 'string' && typeof c.name === 'string');
          if (toolCalls.length === 0 || last) {
            answered = content.some((c) => c?.type === 'text' && typeof c.text === 'string' && stripThinking(c.text));
            break;
          }
          convo.push({ role: 'assistant', content });
          const results = [];
          // One at a time, in order: later calls may depend on earlier ones (create, then show).
          for (const [n, c] of toolCalls.entries()) {
            const r = await run(c.name, c.input, n);
            results.push({ type: 'tool_result', tool_use_id: c.id, content: r.content, ...(r.error ? { is_error: true } : {}) });
          }
          convo.push({ role: 'user', content: results });
        }
      } else {
        const convo: Record<string, unknown>[] = [{ role: 'system', content: system }, ...history.map((t) => ({ role: t.role, content: t.text }))];
        const toolSpecs = available.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
        for (let round = 0; round <= CHAT_ROUNDS; round++) {
          const last = round === CHAT_ROUNDS;
          outOfRounds = last;
          if (last) convo.push({ role: 'user', content: FINAL_NUDGE });
          const data = await this.request({ model: config.model, messages: convo, tools: toolSpecs, ...(last ? { tool_choice: 'none' } : {}) });
          const msg = (data?.choices?.[0]?.message ?? {}) as Record<string, any>;
          if (typeof msg.content === 'string') tools.addText(stripThinking(msg.content));
          const toolCalls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).filter((c: any) => typeof c?.id === 'string' && typeof c?.function?.name === 'string');
          if (toolCalls.length === 0 || last) {
            answered = typeof msg.content === 'string' && !!stripThinking(msg.content);
            break;
          }
          convo.push({ role: 'assistant', content: msg.content ?? null, tool_calls: toolCalls });
          for (const [n, c] of (toolCalls as any[]).entries()) {
            let input: unknown = {};
            try {
              input = JSON.parse(c.function.arguments || '{}');
            } catch {
              convo.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify({ error: 'arguments were not valid JSON' }) });
              continue;
            }
            convo.push({ role: 'tool', tool_call_id: c.id, content: (await run(c.function.name, input, n)).content });
          }
        }
      }
    } catch (err) {
      // Items already created stay; their cards must reach the user (with Undo), and the turn must not be repeated.
      if (!(err instanceof AiError) || !tools.changed()) throw err;
      failure = err;
    }

    const parts = tools.parts
      .map((p) =>
        p.kind === 'text'
          ? {
              ...p,
              text: linkify(p.text, {
                ref: (r) => tools.resolve(r),
                item: (id) => !!this.store.get(id) && !this.store.get(id)!.deletedAt,
                title: (title) => this.store.findByTitle(title).length > 0,
              }),
            }
          : p,
      )
      .filter((p) => p.kind !== 'text' || p.text.trim());
    // Out of rounds, and even the request without tools got no answer.
    const stuck = outOfRounds && !answered;
    if (parts.length === 0) throw new AiError(stuck ? TOO_MANY_STEPS : 'The model returned an empty answer.');
    const error: ChatResult['error'] = failure ? { code: 'provider', message: failure.message } : stuck ? { code: 'steps', message: TOO_MANY_STEPS } : undefined;
    return { message: { role: 'assistant', parts, at: new Date(this.clock()).toISOString() }, steps, ...(error ? { error } : {}) };
  }

  async summarize(id: string): Promise<{ summary: string }> {
    const item = this.store.require(id);
    if (item.body.trim().split(/\s+/).length < 40) throw new AiError('This is too short to need a summary.', 400);
    return { summary: await this.complete(summarizePrompt(item), 600) };
  }

  async suggestLinks(id: string): Promise<{ suggestions: LinkSuggestion[] }> {
    const item = this.store.require(id);
    const known = new Set<string>([item.id]);
    for (const link of this.store.linksFrom(item.id)) if (link.targetId) known.add(link.targetId);
    for (const back of this.store.backlinks(item.id)) known.add(back.item.id);
    const words = keywords(`${item.title} ${item.title} ${item.body}`, 15);
    const candidates = this.store.related(words, { limit: 20, exclude: known }).filter((c) => c.type !== 'journal');
    if (candidates.length === 0) return { suggestions: [] };
    const answer = await this.complete(linkPrompt(item, candidates), 500);
    return { suggestions: parseLinkSuggestions(answer, candidates) };
  }

  async ask(question: string): Promise<{ answer: string; sources: { id: string; title: string; type: string }[]; searched: number }> {
    const q = question.trim();
    if (!q) throw new AiError('Ask something first.', 400);
    if (q.length > 2000) throw new AiError('Keep the question under 2000 characters.', 400);
    const items = this.store.related(keywords(q), { limit: 12 });
    const agenda = this.agenda();
    const raw = await this.complete(askPrompt(q, items, agenda, this.store.today(), this.store.tz), 1200);
    const answer = unlinkUnknown(raw, (title) => this.store.findByTitle(title).length > 0);
    const cited = citedItems(answer, [...items, ...agenda.tasks, ...agenda.events.map((e) => e.item)]);
    return { answer, sources: cited.map((i) => ({ id: i.id, title: i.title, type: i.type })), searched: items.length };
  }

  /** Open tasks due within two weeks (and overdue ones), events in the next week. */
  private agenda(): { tasks: Item[]; events: { start: string; end: string | null; item: Item }[] } {
    const today = this.store.today();
    const all = this.store.all();
    const tasks = all
      .filter((i) => i.type === 'task' && isOpenTask(i) && i.due && i.due.slice(0, 10) <= addDays(today, 14))
      .sort((a, b) => (a.due! < b.due! ? -1 : 1))
      .slice(0, 30);
    const until = addDays(today, 7);
    const events = all
      .filter((i) => i.type === 'event' && i.start)
      .flatMap((item) =>
        occurrencesBetween({ start: item.start!, end: item.end, rrule: item.rrule, exdates: item.exdates }, today, until, this.store.tz, 50).map((o) => ({
          start: o.start,
          end: o.end,
          item,
        })),
      )
      .sort((a, b) => (a.start < b.start ? -1 : 1))
      .slice(0, 40);
    return { tasks, events };
  }
}
