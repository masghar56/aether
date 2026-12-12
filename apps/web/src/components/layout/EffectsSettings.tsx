import { useId } from "react";
import { usePrefersReducedMotion } from "@/hooks/useMotionPrefs";
import { useEffectsSettings } from "@/stores/effectsStore";

/** Settings → Display: "Reduce effects" (persisted in localStorage, aether.effects). */
export function EffectsSettings() {
  const id = useId();
  const on = useEffectsSettings((s) => s.reduceEffects);
  const set = useEffectsSettings((s) => s.setReduceEffects);
  const osReduced = usePrefersReducedMotion();
  return (
    <section aria-label="Display" className="mt-5 border-t border-line pt-5">
      <div className="flex items-start justify-between gap-4">
        <label htmlFor={id} className="flex flex-col gap-1">
          <span className="text-sm font-medium">Reduce effects</span>
          <span className="text-xs text-ink-muted">
            Turns off the starfield and the ambient animation, for slower machines. Buttons, menus
            and numbers still animate.
          </span>
          {osReduced && (
            <span className="text-xs text-ink-subtle">
              Your system asks for reduced motion, so all animation is already off.
            </span>
          )}
        </label>
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(e) => set(e.target.checked)}
          className="mt-1 size-5 accent-[var(--color-primary)]"
        />
      </div>
    </section>
  );
}
