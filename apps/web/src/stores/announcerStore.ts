import { create } from "zustand";

interface Message {
  readonly id: number;
  readonly text: string;
}

interface AnnouncerState {
  polite?: Message;
  assertive?: Message;
}

/**
 * What screen readers should hear. LiveAnnouncer renders it into two live regions that are
 * mounted once with the shell and never unmounted: a region that appears already holding its
 * text (a toast, a status line) is often not read at all.
 */
export const useAnnouncerStore = create<AnnouncerState>()(() => ({}));

let nextId = 1;

/** Speaks `text` through the persistent live region (assertive = interrupts: errors only). */
export function announce(text: string, opts: { assertive?: boolean } = {}): void {
  const msg = { id: nextId++, text: text.trim() };
  if (!msg.text) return;
  useAnnouncerStore.setState(opts.assertive ? { assertive: msg } : { polite: msg });
}
