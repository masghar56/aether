# Aether

A Uniswap-V2-style AMM DEX for EVM **testnets**, with a React front-end.

## Quickstart (local, one command)

Needs Node ≥ 20 and pnpm 10.

```bash
pnpm i
pnpm dev:local
```

`dev:local` starts a Hardhat node on `127.0.0.1:8545`, waits until it answers, deploys every contract
(tokens, pools, farm), exports the ABIs for the web app, and starts the dev server at
<http://localhost:5173>. **Ctrl+C stops all of it**, node included. It runs the same in Windows CMD,
PowerShell and bash. If port 8545 is already taken it tells you what's there and exits; stop that
process, or deploy onto it by hand (`pnpm contracts deploy:local --yes`,
`pnpm contracts export-abis --local`, `pnpm web dev`).

Each run starts a fresh chain, so it redeploys every time (about 20 s).

### MetaMask on the local chain

1. **Add the network**: MetaMask → network menu → _Add a custom network_:

   | Field           | Value                   |
   | --------------- | ----------------------- |
   | Network name    | Hardhat (local)         |
   | RPC URL         | `http://127.0.0.1:8545` |
   | Chain ID        | `31337`                 |
   | Currency symbol | `ETH`                   |

2. **Import a funded account**: _Add account_ → _Import account_ → paste Hardhat's dev key #0
   `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`
   (address `0xf39F…2266`, 10 000 ETH; it is also the deployer and owns the test tokens).
3. Every run restarts the chain, so MetaMask's cached nonce is stale: _Settings → Advanced →
   Clear activity tab data_ if a transaction gets stuck as "nonce too high".

> ⚠️ **The Hardhat dev keys are public.** Everyone knows them; bots sweep any real funds sent to
> them on any live network within seconds. Use this key only on chain 31337, preferably in a
> separate browser profile, and never send it anything of value. More generally, this project is
> testnet-only: never put a key that holds real funds in `.env`.

## What's here

- `packages/contracts`: Hardhat 2, Solidity 0.8.24. Factory/Pair/Router, test tokens with faucets,
  a MasterChef-style farm, a resumable deploy pipeline.
- `apps/web`: Vite + React 18 + wagmi v2: swap, liquidity, pools, farms.

`pnpm build`, `pnpm test`, `pnpm lint` and `pnpm typecheck` run across the workspace. Project
conventions, the deploy pipeline and the supported testnets are documented in
[`CLAUDE.md`](CLAUDE.md).
