import type { Bridge } from '../../../preload/index.ts';
import type { Api, AppEvents, ErrorCode } from '@shared/api.ts';
import { tr } from './i18n.svelte.ts';

declare global {
  interface Window {
    bridge: Bridge;
  }
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type Remote<T> = { [S in keyof T]: { [K in keyof T[S]]: T[S][K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never } };

/** Reactive proxies cannot be cloned over IPC. */
const plain = (value: unknown): unknown => (typeof value === 'object' && value !== null ? JSON.parse(JSON.stringify(value)) : value);

async function call(method: string, args: unknown[]): Promise<unknown> {
  const reply = await window.bridge.invoke(method, args.map(plain));
  if (reply.ok) return reply.value;
  throw new ApiError(reply.error.code as ErrorCode, explain(reply.error.code as ErrorCode, reply.error.message, reply.error.detail));
}

export const api = new Proxy({} as Remote<Api>, {
  get: (_, section: string) => new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => call(`${section}.${name}`, args) })
});

/** Unexpected errors of the interface end up in app.log, next to those of the main process. */
export function reportErrors(): void {
  const send = (error: unknown) => void api.desktop.logError(error instanceof Error ? (error.stack ?? error.message) : String(error)).catch(() => {});
  window.addEventListener('error', (e) => send(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => send(e.reason));
}

export const on = <K extends keyof AppEvents>(event: K, listener: (payload: AppEvents[K]) => void): (() => void) =>
  window.bridge.on(event, listener as (payload: unknown) => void);

function explain(code: ErrorCode, message: string, detail?: string): string {
  const english: Record<ErrorCode, string> = {
    safe_mode: 'Files are protected. Unlock editing first.',
    extension: message,
    not_found: 'Not found.',
    exists: 'That name already exists.',
    invalid_name: 'This name is not allowed.',
    invalid_input: 'This input is not valid.',
    name_taken: 'That name is already taken.',
    aura_disabled: 'The direct frame connection is turned off.',
    aura_auth: 'Please sign in to your frame account again.',
    aura_api: 'The frame service reported an error.',
    network: 'No connection.',
    io: 'The file could not be read or written.',
    internal: 'Unexpected error.'
  };
  return tr(message, `${english[code] ?? message}${detail ? ` (${detail})` : ''}`);
}

export const media = {
  thumb: (i: { id: number; thumb_hash?: string }): string => `media://thumb/${i.id}?v=${i.thumb_hash ?? ''}`,
  image: (id: number): string => `media://image/${id}`,
  disk: (path: string): string => `media://disk/${encodeURIComponent(path)}`
};
