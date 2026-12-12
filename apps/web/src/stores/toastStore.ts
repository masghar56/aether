import { create } from "zustand";
import { announce } from "./announcerStore";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly title: string;
  readonly description?: string;
  /** Optional link, e.g. a transaction on the block explorer. */
  readonly link?: { readonly href: string; readonly label: string };
  /** Auto-dismiss delay; null keeps it until dismissed (e.g. a pending transaction). */
  readonly durationMs: number | null;
}

export type ToastInput = Omit<Toast, "id" | "durationMs"> & { durationMs?: number | null };

/** How many toasts are on screen at once; the rest wait in the queue, oldest first. */
export const MAX_VISIBLE_TOASTS = 3;
const DEFAULT_DURATION_MS = 5_000;

interface ToastState {
  toasts: readonly Toast[];
  push: (t: ToastInput) => number;
  update: (id: number, patch: Partial<ToastInput>) => void;
  dismiss: (id: number) => void;
  clear: () => void;
}

let nextId = 1;

/** Toasts are visual; screen readers hear them through the persistent announcer. */
const speak = (t: Pick<Toast, "tone" | "title" | "description">) =>
  announce(t.description ? `${t.title}. ${t.description}` : t.title, {
    assertive: t.tone === "error",
  });

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = nextId++;
    speak(t);
    set((s) => ({
      toasts: [...s.toasts, { ...t, id, durationMs: t.durationMs ?? DEFAULT_DURATION_MS }],
    }));
    return id;
  },
  update: (id, patch) => {
    const before = get().toasts.find((t) => t.id === id);
    if (before && patch.title !== undefined && patch.title !== before.title)
      speak({ ...before, ...patch, title: patch.title });
    set((s) => ({
      toasts: s.toasts.map((t) =>
        t.id === id ? { ...t, ...patch, durationMs: patch.durationMs ?? t.durationMs } : t,
      ),
    }));
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  clear: () => set({ toasts: [] }),
}));

/** Imperative helpers for non-React code paths (e.g. mutation callbacks). */
export const toast = {
  info: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: "info", title, description }),
  success: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: "success", title, description }),
  warning: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: "warning", title, description }),
  error: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: "error", title, description, durationMs: 8_000 }),
};
