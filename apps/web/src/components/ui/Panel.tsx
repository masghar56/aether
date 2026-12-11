import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  as?: "section" | "div" | "article" | "aside";
  padded?: boolean;
  children?: ReactNode;
}

/** Translucent glass surface with a 1px luminous border: the base container of the UI. */
export function Panel({ as: Tag = "section", padded = true, className, ...rest }: PanelProps) {
  return (
    <Tag
      className={cn("glass rounded-[var(--radius-panel)]", padded && "p-5", className)}
      {...rest}
    />
  );
}
