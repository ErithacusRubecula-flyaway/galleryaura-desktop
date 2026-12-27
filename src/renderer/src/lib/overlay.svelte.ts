import type { Component } from 'svelte';
import { tr } from './i18n.svelte.ts';

export interface MenuItem {
  label: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: Component<any>;
  hint?: string;
  color?: string;
  danger?: boolean;
  disabled?: boolean;
  action?: () => unknown;
  items?: MenuEntry[] | (() => MenuEntry[]);
}
export type MenuEntry = MenuItem | null;

interface Ask {
  title: string;
  text?: string;
  ok: string;
  danger?: boolean;
  input?: { value: string; label: string; type?: string; stem?: boolean; optional?: boolean };
  done: (value: string | null) => void;
}

interface Toast {
  id: number;
  text: string;
  error: boolean;
  action?: { label: string; run: () => unknown };
}

class Overlay {
  /** Open dialogs, the topmost last. Only that one reacts to Escape. */
  readonly dialogs: symbol[] = [];
  menu = $state.raw<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  ask = $state.raw<Ask | null>(null);
  toasts = $state.raw<Toast[]>([]);
  private seq = 0;

  openMenu(event: MouseEvent, items: MenuEntry[]): void {
    event.preventDefault();
    event.stopPropagation();
    this.menu = { x: event.clientX, y: event.clientY, items };
  }

  toast(text: string, opts: { error?: boolean; action?: Toast['action'] } = {}): void {
    const id = ++this.seq;
    this.toasts = [...this.toasts.slice(-3), { id, text, error: opts.error ?? false, ...(opts.action ? { action: opts.action } : {}) }];
    setTimeout(() => this.dismiss(id), opts.action || opts.error ? 7000 : 3200);
  }
  dismiss(id: number): void {
    this.toasts = this.toasts.filter((t) => t.id !== id);
  }

  confirm(title: string, text: string, ok: string, danger = false): Promise<boolean> {
    return new Promise((resolve) => {
      this.ask = { title, text, ok, danger, done: (v) => resolve(v !== null) };
    });
  }
  prompt(title: string, input: NonNullable<Ask['input']>, ok = tr('Speichern', 'Save')): Promise<string | null> {
    return new Promise((resolve) => {
      this.ask = { title, ok, input, done: resolve };
    });
  }
  answer(value: string | null): void {
    const ask = this.ask;
    this.ask = null;
    ask?.done(value);
  }
}
export const overlay = new Overlay();

export const fail = (error: unknown): void => overlay.toast(error instanceof Error ? error.message : String(error), { error: true });

/** Runs an action and reports its failure instead of losing it. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    fail(error);
    return undefined;
  }
}
