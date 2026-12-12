import { lazy, Suspense } from "react";
import { AmbientBackground } from "@/components/ambient/AmbientBackground";
import { ShellFrame } from "@/components/layout/ShellFrame";
import { MotionProvider } from "@/components/motion/MotionProvider";

import { loadShell } from "./shellLoader";

/** Entry: the frame paints from React alone; the web3 shell streams in behind it. */
const Shell = lazy(loadShell);

export default function App() {
  return (
    <MotionProvider>
      <AmbientBackground />
      <Suspense fallback={<ShellFrame />}>
        <Shell />
      </Suspense>
    </MotionProvider>
  );
}
