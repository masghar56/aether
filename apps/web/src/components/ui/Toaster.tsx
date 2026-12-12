import { useEffect } from "react";
import { AnimatePresence, m } from "framer-motion";
import { cn } from "@/lib/cn";
import { MAX_VISIBLE_TOASTS, useToastStore, type Toast, type ToastTone } from "@/stores/toastStore";
import { Icon, type IconName } from "./Icon";

const TONE: Record<ToastTone, { icon: IconName; className: string }> = {
  info: { icon: "info", className: "text-secondary" },
  success: { icon: "check", className: "text-positive" },
  warning: { icon: "alert", className: "text-warning" },
  error: { icon: "alert", className: "text-negative" },
};

function ToastCard({ t }: { t: Toast }) {
  const dismiss = useToastStore((s) => s.dismiss);
  useEffect(() => {
    if (t.durationMs === null) return;
    const timer = window.setTimeout(() => dismiss(t.id), t.durationMs);
    return () => window.clearTimeout(timer);
  }, [t.id, t.durationMs, dismiss]);
  const tone = TONE[t.tone];
  return (
    <m.li
      layout
      initial={{ opacity: 0, x: 32, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.98, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 480, damping: 38 }}
      className="glass pointer-events-auto flex w-full gap-3 rounded-2xl bg-bg-raised/85 p-3.5"
    >
      <Icon name={tone.icon} className={cn("mt-0.5 shrink-0", tone.className)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{t.title}</p>
        {t.description && (
          <p className="mt-0.5 text-sm break-words text-ink-muted">{t.description}</p>
        )}
        {t.link && (
          <a
            href={t.link.href}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-primary hover:text-primary-strong"
          >
            {t.link.label} <Icon name="external" size={13} />
          </a>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => dismiss(t.id)}
        className="-m-1 h-fit rounded-md p-1 text-ink-subtle hover:text-ink"
      >
        <Icon name="close" size={16} />
      </button>
    </m.li>
  );
}

/**
 * Renders the toast queue: the oldest MAX_VISIBLE_TOASTS are shown, the rest wait. Visual only:
 * the store speaks each toast through the LiveAnnouncer (a toast that mounts with its text is
 * often not read).
 */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const visible = toasts.slice(0, MAX_VISIBLE_TOASTS);
  return (
    <ol
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 bottom-24 z-[60] flex flex-col gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-96"
    >
      <AnimatePresence initial={false}>
        {visible.map((t) => (
          <ToastCard key={t.id} t={t} />
        ))}
      </AnimatePresence>
    </ol>
  );
}
