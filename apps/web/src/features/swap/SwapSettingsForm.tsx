import { useId, useState } from "react";
import { cn } from "@/lib/cn";
import {
  SLIPPAGE_PRESETS_BPS,
  slippageWarning,
  validateDeadline,
  validateSlippage,
} from "@/lib/swap/slippage";
import { useSwapSettings } from "@/stores/swapSettingsStore";
import { Input } from "@/components/ui/Input";

/** Slippage presets + custom, deadline, expert mode. Persisted (swapSettingsStore). */
export function SwapSettingsForm() {
  const s = useSwapSettings();
  const [deadlineInput, setDeadlineInput] = useState(String(s.deadlineMin));
  const expertId = useId();
  const custom = s.customSlippage;
  const customCheck = custom === "" ? undefined : validateSlippage(custom);
  const warning = customCheck
    ? customCheck.ok
      ? customCheck.warning
      : undefined
    : slippageWarning(s.slippageBps);
  const deadlineCheck = validateDeadline(deadlineInput);

  return (
    <div className="flex flex-col gap-6">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Slippage tolerance</legend>
        <p className="mb-3 text-xs text-ink-muted">
          How far the price may move against you between quoting and mining before the swap is
          cancelled.
        </p>
        <div className="flex flex-wrap items-start gap-2">
          {SLIPPAGE_PRESETS_BPS.map((bps) => {
            const active = custom === "" && s.slippageBps === bps;
            return (
              <button
                key={bps}
                type="button"
                aria-pressed={active}
                onClick={() => s.setSlippageBps(bps)}
                className={cn(
                  "num h-10 rounded-[var(--radius-control)] border px-3 text-sm transition-colors",
                  active
                    ? "border-primary/60 bg-primary-soft text-primary"
                    : "border-line bg-panel text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                {(bps / 100).toFixed(1)}%
              </button>
            );
          })}
          <Input
            aria-label="Custom slippage (%)"
            placeholder="Custom"
            numeric
            value={custom}
            className="w-32"
            trailing={<span className="text-sm text-ink-subtle">%</span>}
            error={customCheck && !customCheck.ok ? customCheck.error : undefined}
            onChange={(e) => {
              const v = e.target.value.replace(",", ".");
              if (!/^\d*\.?\d*$/.test(v)) return;
              const check = v === "" ? undefined : validateSlippage(v);
              s.setCustomSlippage(v, check?.ok ? check.bps : undefined);
            }}
          />
        </div>
        {warning && (
          <p role="status" className="mt-2 text-xs text-warning">
            {warning}
          </p>
        )}
      </fieldset>

      <Input
        label="Transaction deadline"
        numeric
        value={deadlineInput}
        className="w-48"
        trailing={<span className="text-sm text-ink-subtle">minutes</span>}
        hint="The swap is cancelled if it isn't mined within this time."
        error={deadlineCheck.ok ? undefined : deadlineCheck.error}
        onChange={(e) => {
          const v = e.target.value;
          if (!/^\d*$/.test(v)) return;
          setDeadlineInput(v);
          const check = validateDeadline(v);
          if (check.ok) s.setDeadlineMin(check.minutes);
        }}
      />

      <div className="flex items-start justify-between gap-4">
        <label htmlFor={expertId} className="flex flex-col gap-1">
          <span className="text-sm font-medium">Expert mode</span>
          <span className="text-xs text-ink-muted">
            Skips the review step and allows swaps with more than 15% price impact.
          </span>
        </label>
        <input
          id={expertId}
          type="checkbox"
          role="switch"
          checked={s.expertMode}
          onChange={(e) => s.setExpertMode(e.target.checked)}
          className="mt-1 size-5 accent-[var(--color-negative)]"
        />
      </div>
    </div>
  );
}
