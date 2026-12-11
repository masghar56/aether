# Aether — multi-chain testnet DEX

Uniswap-V2-style AMM DEX deployed to 7 EVM testnets, with a React front-end.
**Testnet only. Never use a key that holds real funds.**

## Ground rules

- **Every phase ends with: `pnpm build` + `pnpm test` + `pnpm lint` + `pnpm typecheck` passing, then a git commit.**
  Commit message format: `phase N: <summary>`. Don't start the next phase with a red build.
- **Keep this file updated**: when a phase lands, tick it in the roadmap and update the folder map /
  conventions if anything changed.
- Chain data lives **only** in `packages/contracts/config/chains.ts`. Never hard-code chain ids, RPCs or
  explorer URLs anywhere else; import from there.
- Secrets come from the root `.env` (see `.env.example`). Never commit `.env`.
- TypeScript is `strict` (+ `noUncheckedIndexedAccess`) everywhere. No `any` without a comment saying why.
- Solidity is pinned to exactly `0.8.24` (`pragma solidity 0.8.24;`), and every `.sol` file goes through
  Prettier before its bytecode hashes are recorded (see the `INIT_CODE_PAIR_HASH` gotcha).

## Stack

| Area      | Choice                                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo  | pnpm 10 workspaces, Node ≥ 20                                                                                                                                          |
| Contracts | Hardhat 2 (`hardhat@hh2`) + `@nomicfoundation/hardhat-toolbox` (ethers v6, chai, typechain), Solidity 0.8.24 (optimizer 200 runs, evm `paris`), OpenZeppelin 5, dotenv |
| Web       | Vite 8, React 18, TypeScript, wagmi **v2** + viem 2, TanStack Query 5, Tailwind v4 (`@tailwindcss/vite`), framer-motion, lightweight-charts, zustand, zod 4            |
| Quality   | TypeScript 5.9 strict, ESLint 9 flat config (typescript-eslint strict, react-hooks), Prettier 3 (+ solidity plugin)                                                    |

Version pins worth knowing: wagmi is pinned to v2 (v3 exists); TypeScript is held at 5.9 because
typescript-eslint doesn't support TS 7 yet; Hardhat is the v2 line (v3 has a different config/plugin model).

## Commands (run from repo root)

```bash
pnpm i                      # install
pnpm build                  # hardhat compile + web build
pnpm test                   # all package tests
pnpm lint | pnpm format     # eslint / prettier --write
pnpm typecheck
pnpm contracts <script>     # e.g. pnpm contracts test, pnpm contracts node
pnpm web dev                # Vite dev server
pnpm contracts exec hardhat run scripts/deploy.ts --network baseSepolia
```

## Folder map

```
.
├── CLAUDE.md                 # this file — keep current
├── .env.example              # PRIVATE_KEY, <CHAIN>_RPC_URL ×7, ETHERSCAN_API_KEY, VITE_*
├── eslint.config.mjs         # single flat config for the whole repo
├── tsconfig.base.json        # strict base, extended by every package
├── pnpm-workspace.yaml
├── packages/
│   └── contracts/            # @aether/contracts
│       ├── config/chains.ts  # typed registry of the 7 testnets (single source of truth)
│       ├── contracts/        # Solidity sources
│       │   ├── core/         # AetherERC20 (LP token + permit), AetherPair, AetherFactory
│       │   ├── interfaces/   # IAetherERC20, IAetherPair, IAetherFactory, IAetherCallee, IERC20Balance
│       │   ├── libraries/    # Math (min, sqrt), UQ112x112, TransferHelper
│       │   └── (planned)     # periphery/ (phase 2), tokens/ + farm/ (phase 4)
│       ├── test/             # mocha/chai tests (*.test.ts) + helpers.ts (typed getSigners)
│       ├── scripts/          # deploy / seed scripts (phase 5)
│       ├── deployments/      # per-chain address JSON (phase 5), consumed by web
│       └── hardhat.config.ts # networks generated from config/chains.ts
└── apps/
    └── web/                  # @aether/web
        ├── index.html
        ├── vite.config.ts    # `@/` → src, envDir = repo root
        └── src/
            ├── main.tsx, App.tsx, index.css
            # planned: components/, features/<swap|liquidity|pools|farms|portfolio>/,
            #          hooks/, stores/ (zustand), lib/ (wagmi config, abis, zod schemas)
```

## Supported chains

| Key               | Chain id | Native | Accent    |
| ----------------- | -------- | ------ | --------- |
| `sepolia`         | 11155111 | ETH    | `#627EEA` |
| `baseSepolia`     | 84532    | ETH    | `#0052FF` |
| `arbitrumSepolia` | 421614   | ETH    | `#28A0F0` |
| `optimismSepolia` | 11155420 | ETH    | `#FF0420` |
| `polygonAmoy`     | 80002    | POL    | `#8247E5` |
| `bscTestnet`      | 97       | tBNB   | `#F0B90B` |
| `avalancheFuji`   | 43113    | AVAX   | `#E84142` |

The chain key is also the Hardhat network name (`--network avalancheFuji`).

## Naming conventions

**Solidity**

- Contracts/interfaces/libraries: `PascalCase`, prefixed with `Aether` for protocol contracts
  (`AetherFactory`, `AetherPair`, `AetherRouter`); interfaces `IAether*`; one contract per file, file name = contract name.
- Functions/vars `camelCase`; constants/immutables `UPPER_SNAKE_CASE`; private/internal state `_leadingUnderscore`.
- Custom errors over revert strings, named `<Contract>__<Reason>` and declared in the contract that
  throws them: `AetherPair__InsufficientLiquidity`, `AetherFactory__PairExists`, `TransferHelper__TransferFailed`.
- Core contracts don't inherit their `IAether*` interface (except `AetherERC20 is IAetherERC20`); the
  interfaces are the external surface used by the periphery and off-chain code. Keep them in sync by hand.
- `unchecked` only where overflow is impossible (say why in a comment) or where wrapping is intended
  (the TWAP accumulators).
- Events in past tense / noun form: `Swap`, `Mint`, `Burn`, `PairCreated`.
- NatSpec on every external/public function.

**TypeScript**

- Files: React components `PascalCase.tsx`; hooks `useThing.ts`; stores `thingStore.ts`; everything else `camelCase.ts`.
- Tests: `*.test.ts` next to the domain they test (contracts: `test/<Contract>.test.ts`).
- Types/interfaces `PascalCase` (no `I` prefix in TS); constants `UPPER_SNAKE_CASE`.
- Packages are scoped `@aether/<name>`.
- Prefer named exports; default export only for `App` and route-level pages.

**Git**

- One commit (at least) per phase: `phase N: <summary>`; fixes in between: `fix(<area>): …`, `chore: …`.

## Roadmap

- [x] **0 — Monorepo skeleton** (workspaces, tooling, chain config, hardhat networks, CLAUDE.md)
- [x] **1 — Core AMM**: Factory (CREATE2, `INIT_CODE_PAIR_HASH`), Pair (x·y=k, 0.30% fee, 1/6 protocol fee, TWAP accumulators, flash swaps), LP ERC20 + permit
- [ ] **2 — Periphery / router**: Router (add/remove liquidity, swaps, multi-hop, deadlines, slippage), library, WETH-style wrapped native
- [ ] **3 — Tests**: full unit + integration coverage of core & periphery
- [ ] **4 — Tokens + faucet + farm**: test ERC20s, rate-limited faucet, MasterChef-style farm
- [ ] **5 — Deploy + seed**: deploy scripts for all 7 chains, write `deployments/<chain>.json`, seed pools & farms
- [ ] **6 — Web shell / wallet / chains**: layout, routing, wagmi config from `chains.ts`, connect + chain switcher
- [ ] **7 — Swap**: quote, slippage, approvals, execution, tx toasts
- [ ] **8 — Liquidity + pools**: add/remove liquidity, pool list & detail
- [ ] **9 — Farms + limit orders**
- [ ] **10 — Portfolio + analytics**: balances, LP positions, charts (lightweight-charts)
- [ ] **11 — Animation pass** (framer-motion)
- [ ] **12 — README + polish**

## Notes / gotchas

- pnpm 10 blocks dependency build scripts by default; allowed ones are listed in `onlyBuiltDependencies`
  in `pnpm-workspace.yaml`.
- **All** Hardhat toolbox peers (`@nomicfoundation/hardhat-ethers`, `-chai-matchers`, `-network-helpers`,
  `-ignition*`, `-verify`, `chai@4`, `ethers@6`, `typechain`, `@types/mocha`, …) are direct devDeps of
  `@aether/contracts`. Without that, pnpm resolves two copies of the plugin set and the `hre.ethers` type
  augmentation (e.g. `getSigners`) disappears from `tsc`.
- **`INIT_CODE_PAIR_HASH`** = keccak256 of `AetherPair`'s creation code. It changes whenever the pair's
  bytecode changes: Solidity source, **comments/formatting** (via the metadata hash), compiler version or
  settings. After touching `AetherPair.sol`, `AetherERC20.sol` or anything they import, re-read it from
  the factory and update every hard-coded copy (the periphery library from phase 2).
  Current value: `0xd65818fd26afb2c3147248d1133d680d763026da13deb4938a4588b22e9a5a0d`.
- `AetherPair` is 8,133 B of runtime code (EIP-170 limit is 24,576). `AetherFactory` is 9,887 B, because it
  embeds the pair's creation code.
- Known harmless peer warning: a nested WalletConnect dependency wants `zod@3`; the app uses zod 4.
