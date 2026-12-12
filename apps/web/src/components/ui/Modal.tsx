import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "framer-motion";
import { cn } from "@/lib/cn";
import { fadeIn, popIn } from "@/components/motion/transitions";
import { focusableIn } from "./focus";
import { Icon } from "./Icon";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  /**
   * Where focus goes on close when it shouldn't be the opener, e.g. the amount field after a
   * swap (the "Review swap" button is disabled by then). Read at close time.
   */
  returnFocus?: () => HTMLElement | null;
}

const usable = (el: HTMLElement | null): el is HTMLElement =>
  !!el && el.isConnected && !el.matches(":disabled") && el.getClientRects().length > 0;

/**
 * Focus goes back to what opened the modal. If that control is gone or disabled once the page
 * has re-rendered (e.g. "Review swap" after a swap clears the amount), it goes to the nearest
 * usable control around it instead of falling to <body>, where keyboard users lose their place.
 */
function restoreFocus(trigger: HTMLElement | null, preferred?: HTMLElement | null) {
  if (usable(preferred ?? null)) {
    preferred?.focus();
    return;
  }
  trigger?.focus?.();
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active && active !== document.body && usable(active as HTMLElement)) return;
    for (let scope = trigger?.parentElement; scope; scope = scope.parentElement) {
      const target = focusableIn(scope).find(usable);
      if (target) {
        target.focus();
        return;
      }
    }
    document.querySelector<HTMLElement>("main h1, main")?.focus?.();
  }, 0);
}

/**
 * Accessible dialog: portal to <body>, role="dialog" + aria-modal, focus moves inside on open
 * and is trapped (Tab / Shift+Tab wrap), Escape and backdrop click close, focus returns to the
 * element that opened it, and the page behind doesn't scroll.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  className,
  returnFocus,
}: ModalProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // Latest onClose for the key handler, without re-running the open/close effect.
  const onCloseRef = useRef(onClose);
  const returnFocusRef = useRef(returnFocus);
  useEffect(() => {
    onCloseRef.current = onClose;
    returnFocusRef.current = returnFocus;
  }, [onClose, returnFocus]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    // Open-modal count on <html>: the ambient layer pauses under a modal (its full-screen blur
    // over a moving canvas would cost ~60% of the frame budget, measured).
    const root = document.documentElement;
    root.dataset.modals = String(Number(root.dataset.modals ?? 0) + 1);

    const dialog = dialogRef.current;
    if (dialog) (focusableIn(dialog)[0] ?? dialog).focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const items = focusableIn(dialogRef.current);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = overflow;
      const left = Math.max(0, Number(root.dataset.modals ?? 1) - 1);
      if (left === 0) delete root.dataset.modals;
      else root.dataset.modals = String(left);
      restoreFocus(previouslyFocused, returnFocusRef.current?.());
    };
  }, [open]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6">
          {/* The blur is fixed; fading the blurred layer's opacity ramps the blur in. */}
          <m.div
            {...fadeIn}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute inset-0 bg-bg/60 backdrop-blur-md"
            onClick={onClose}
            data-testid="modal-backdrop"
          />
          <m.div
            {...popIn}
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            tabIndex={-1}
            className={cn(
              "glass relative max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-[var(--radius-panel)] bg-bg-raised/80 p-5 outline-none",
              className,
            )}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 id={titleId} className="font-display text-lg font-semibold tracking-wide">
                  {title}
                </h2>
                {description && (
                  <p id={descId} className="mt-1 text-sm text-ink-muted">
                    {description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="-m-1 rounded-lg p-1 text-ink-muted hover:bg-panel-hover hover:text-ink"
              >
                <Icon name="close" />
              </button>
            </div>
            {children}
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
