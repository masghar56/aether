import type { Address } from "viem";
import { minimumOut } from "@/lib/swap/slippage";

/** addLiquidity, or addLiquidityETH when one side is native. */
export type AddLiquidityCall =
  | {
      functionName: "addLiquidity";
      args: readonly [Address, Address, bigint, bigint, bigint, bigint, Address, bigint];
      value?: undefined;
    }
  | {
      functionName: "addLiquidityETH";
      args: readonly [Address, bigint, bigint, bigint, Address, bigint];
      value: bigint;
    };

export interface AddSide {
  /** undefined = native */
  readonly address: Address | undefined;
  readonly amount: bigint;
}

export function buildAddLiquidityCall(p: {
  a: AddSide;
  b: AddSide;
  slippageBps: number;
  recipient: Address;
  deadline: bigint;
}): AddLiquidityCall {
  const minA = minimumOut(p.a.amount, p.slippageBps);
  const minB = minimumOut(p.b.amount, p.slippageBps);
  if (p.a.address && p.b.address) {
    return {
      functionName: "addLiquidity",
      args: [p.a.address, p.b.address, p.a.amount, p.b.amount, minA, minB, p.recipient, p.deadline],
    };
  }
  const [token, native, minToken, minNative] = p.a.address
    ? [p.a, p.b, minA, minB]
    : [p.b, p.a, minB, minA];
  if (!token.address) throw new Error("native + native isn't a pair");
  return {
    functionName: "addLiquidityETH",
    args: [token.address, token.amount, minToken, minNative, p.recipient, p.deadline],
    value: native.amount,
  };
}

export interface PermitSig {
  readonly v: number;
  readonly r: `0x${string}`;
  readonly s: `0x${string}`;
}

export type RemoveLiquidityCall =
  | {
      functionName: "removeLiquidity";
      args: readonly [Address, Address, bigint, bigint, bigint, Address, bigint];
    }
  | {
      functionName: "removeLiquidityETH";
      args: readonly [Address, bigint, bigint, bigint, Address, bigint];
    }
  | {
      functionName: "removeLiquidityWithPermit";
      args: readonly [
        Address,
        Address,
        bigint,
        bigint,
        bigint,
        Address,
        bigint,
        boolean,
        number,
        `0x${string}`,
        `0x${string}`,
      ];
    }
  | {
      functionName: "removeLiquidityETHWithPermit";
      args: readonly [
        Address,
        bigint,
        bigint,
        bigint,
        Address,
        bigint,
        boolean,
        number,
        `0x${string}`,
        `0x${string}`,
      ];
    };

/**
 * The four removal variants: (permit or pre-approved) × (tokens or one side as native ETH).
 * The permit's deadline must equal the call's: the router passes it straight to permit().
 */
export function buildRemoveLiquidityCall(p: {
  tokenA: Address;
  tokenB: Address;
  weth: Address;
  receiveNative: boolean;
  liquidity: bigint;
  minA: bigint;
  minB: bigint;
  recipient: Address;
  deadline: bigint;
  permit?: PermitSig;
}): RemoveLiquidityCall {
  const isWeth = (x: Address) => x.toLowerCase() === p.weth.toLowerCase();
  if (p.receiveNative) {
    if (!isWeth(p.tokenA) && !isWeth(p.tokenB)) throw new Error("pair has no wrapped native side");
    const [token, minToken, minEth] = isWeth(p.tokenA)
      ? [p.tokenB, p.minB, p.minA]
      : [p.tokenA, p.minA, p.minB];
    if (p.permit) {
      const { v, r, s } = p.permit;
      return {
        functionName: "removeLiquidityETHWithPermit",
        args: [token, p.liquidity, minToken, minEth, p.recipient, p.deadline, false, v, r, s],
      };
    }
    return {
      functionName: "removeLiquidityETH",
      args: [token, p.liquidity, minToken, minEth, p.recipient, p.deadline],
    };
  }
  if (p.permit) {
    const { v, r, s } = p.permit;
    return {
      functionName: "removeLiquidityWithPermit",
      args: [
        p.tokenA,
        p.tokenB,
        p.liquidity,
        p.minA,
        p.minB,
        p.recipient,
        p.deadline,
        false,
        v,
        r,
        s,
      ],
    };
  }
  return {
    functionName: "removeLiquidity",
    args: [p.tokenA, p.tokenB, p.liquidity, p.minA, p.minB, p.recipient, p.deadline],
  };
}
