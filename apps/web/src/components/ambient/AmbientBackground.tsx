import { useEffect } from "react";
import { useMotionLevel } from "@/hooks/useMotionPrefs";
import { Starfield } from "./Starfield";

/**
 * The page's world, behind everything: starfield canvas, drifting aurora (CSS), scanlines and a
 * vignette. Motion level "functional" (Reduce effects) and "none" (prefers-reduced-motion) both
 * render the static gradient instead: no canvas, no ambient animation.
 */
export function AmbientBackground() {
  const level = useMotionLevel();
  // index.css keys the ambient CSS loops (CTA sheen, aurora) off this attribute.
  useEffect(() => {
    document.documentElement.dataset.motion = level;
  }, [level]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {level === "full" ? (
        <>
          <Starfield />
          <div className="aurora aurora-a" />
          <div className="aurora aurora-b" />
          <div className="aurora aurora-c" />
        </>
      ) : (
        <div data-testid="ambient-static" className="ambient-static absolute inset-0" />
      )}
      <div className="scanlines absolute inset-0" />
      <div className="vignette absolute inset-0" />
    </div>
  );
}
