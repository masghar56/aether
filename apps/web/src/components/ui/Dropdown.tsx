import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/cn";
import { popIn } from "@/components/motion/transitions";

export interface DropdownItem {
  id: string;
  label: ReactNode;
  onSelect: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  disabled?: boolean;
  /** Marks the current choice (rendered as menuitemradio + aria-checked). */
  selected?: boolean;
  tone?: "default" | "danger";
}

export interface DropdownProps {
  /** Contents of the trigger button. */
  trigger: ReactNode;
  /** Accessible name of the trigger, when its content isn't descriptive text. */
  ariaLabel?: string;
  items: readonly DropdownItem[];
  /** Static content shown above the items (e.g. account details). */
  header?: ReactNode;
  align?: "start" | "end";
  triggerClassName?: string;
  menuClassName?: string;
  /** Radio-style menu (exactly one selected item). */
  selectable?: boolean;
}

/**
 * Menu button: Enter/Space/ArrowDown opens and focuses the first item, arrows/Home/End move,
 * Escape closes and returns focus to the trigger, Tab or a click outside closes.
 */
export function Dropdown({
  trigger,
  ariaLabel,
  items,
  header,
  align = "end",
  triggerClassName,
  menuClassName,
  selectable = false,
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);

  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);

  const focusItem = useCallback((index: number | undefined) => {
    if (index !== undefined) itemRefs.current[index]?.focus();
  }, []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    if (pendingFocus.current !== null) {
      focusItem(pendingFocus.current);
      pendingFocus.current = null;
    }
    function onPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close, focusItem]);

  function openAndFocus(which: "first" | "last" | "selected") {
    const selectedIdx = items.findIndex((it) => it.selected && !it.disabled);
    pendingFocus.current =
      which === "last"
        ? (enabled[enabled.length - 1] ?? null)
        : which === "selected" && selectedIdx >= 0
          ? selectedIdx
          : (enabled[0] ?? null);
    setOpen(true);
  }

  function onTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openAndFocus(selectable ? "selected" : "first");
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openAndFocus("last");
    }
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const current = itemRefs.current.findIndex((el) => el === document.activeElement);
    const pos = enabled.indexOf(current);
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(enabled[(pos + 1) % enabled.length]);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusItem(enabled[(pos - 1 + enabled.length) % enabled.length]);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusItem(enabled[0]);
    } else if (e.key === "End") {
      e.preventDefault();
      focusItem(enabled[enabled.length - 1]);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? close(false) : openAndFocus(selectable ? "selected" : "first"))}
        onKeyDown={onTriggerKeyDown}
        className={triggerClassName}
      >
        {trigger}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            {...popIn}
            id={menuId}
            role="menu"
            aria-label={ariaLabel}
            onKeyDown={onMenuKeyDown}
            className={cn(
              "glass absolute top-full z-50 mt-2 min-w-56 rounded-2xl bg-bg-raised/90 p-1.5",
              align === "end" ? "right-0" : "left-0",
              menuClassName,
            )}
          >
            {header && <div className="px-2.5 pt-2 pb-3">{header}</div>}
            {items.map((item, i) => (
              <button
                key={item.id}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role={selectable ? "menuitemradio" : "menuitem"}
                aria-checked={selectable ? Boolean(item.selected) : undefined}
                disabled={item.disabled}
                tabIndex={-1}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm outline-none transition-colors",
                  "hover:bg-panel-hover focus-visible:bg-panel-hover focus:bg-panel-hover disabled:cursor-not-allowed disabled:opacity-50",
                  item.tone === "danger" ? "text-negative" : "text-ink",
                  item.selected && "bg-panel-strong",
                )}
              >
                {item.leading}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.trailing}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
