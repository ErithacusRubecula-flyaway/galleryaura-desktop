import { contextBridge, ipcRenderer, webUtils } from 'electron';

type Reply = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; detail?: string } };

const listeners = new Set<{ event: string; listener: (payload: unknown) => void }>();
ipcRenderer.on('event', (_, name: string, payload: unknown) => {
  for (const entry of [...listeners]) if (entry.event === name) entry.listener(payload);
});

const bridge = {
  /** Resolves with a reply object: Error instances lose their fields when they cross the bridge. */
  invoke: (method: string, args: unknown[]): Promise<Reply> => ipcRenderer.invoke('api', method, args),
  on: (event: string, listener: (payload: unknown) => void): (() => void) => {
    const entry = { event, listener };
    listeners.add(entry);
    return () => void listeners.delete(entry);
  },
  /** Native file drag to Explorer or other apps, copy only. Resolves when the drop is over. */
  dragOut: (imageIds: number[]): Promise<number> => ipcRenderer.invoke('drag-out', imageIds),
  pathForFile: (file: File): string => webUtils.getPathForFile(file)
};

export type Bridge = typeof bridge;

contextBridge.exposeInMainWorld('bridge', bridge);
