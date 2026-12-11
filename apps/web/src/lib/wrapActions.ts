import type { Address, Hash } from "viem";
import type { Config } from "wagmi";
import { weth9Abi } from "@/generated/abis";
import { simulateAndSend, type ContractWrite } from "@/lib/tx";
import type { WrapCall } from "./wrap";

export function sendWrap(
  config: Config,
  p: { chainId: number; weth: Address; account: Address; call: WrapCall },
): Promise<Hash> {
  return simulateAndSend(config, {
    chainId: p.chainId,
    account: p.account,
    address: p.weth,
    abi: weth9Abi,
    functionName: p.call.functionName,
    args: p.call.args,
    value: p.call.value,
  } as ContractWrite);
}
