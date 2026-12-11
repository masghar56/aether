import type { Deployment } from "@/generated";
import { sameAddress } from "@/lib/swap/tokens";

type DeployedPair = Deployment["pairs"][number];

/** A deployment pair by address (from ?pair=), or undefined. */
export function findDeployedPair(
  pairs: readonly DeployedPair[],
  address: string | null,
): DeployedPair | undefined {
  return address ? pairs.find((p) => sameAddress(p.address, address)) : undefined;
}
