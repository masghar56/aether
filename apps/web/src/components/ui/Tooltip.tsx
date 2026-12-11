import { cloneElement, useId, useState, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/cn";

interface TooltipChildProps {
  "aria-describedby"?: string;
}

/**
 * Hover/focus tooltip. The child must be focusable (a button or link) so keyboard users get it
 * too; it's linked via aria-describedby. Escape hides it.
 */
export function Tooltip({
  content,
  children,
  side = "bottom",
}: {
  content: ReactNode;
  children: ReactElement<TooltipChildProps>;
  side?: "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span
      className="relative inline-flex"
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      {cloneElement(children, { "aria-describedby": open ? id : undefined })}
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-lg border border-line bg-bg-raised px-2.5 py-1.5 text-xs text-ink-muted shadow-[var(--shadow-panel)] transition-opacity",
          side === "bottom" ? "top-full mt-2" : "bottom-full mb-2",
          open ? "opacity-100" : "invisible opacity-0",
        )}
      >
        {content}
      </span>
    </span>
  );
}
