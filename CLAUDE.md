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
pnpm contracts coverage     # solidity-coverage -> packages/contracts/coverage/ (mocks excluded)
pnpm contracts test:gas     # hardhat-gas-reporter table (REPORT_GAS=true via cross-env)
AETHER_FUZZ_SEED=42 pnpm contracts exec hardhat test test/invariants.test.ts   # fuzz with another seed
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
│       ├── config/
│       │   ├── chains.ts     # typed registry of the 7 testnets (single source of truth)
│       │   └── tokens.ts     # TEST_TOKENS deployed per chain in phase 5 (USDC 6, USDT 6, DAI 18, WBTC 8, LINK 18, AETH 18)
│       ├── contracts/        # Solidity sources
│       │   ├── core/         # AetherERC20 (LP token + permit), AetherPair, AetherFactory
│       │   ├── periphery/    # AetherRouter02, WETH9
│       │   ├── interfaces/   # IAetherERC20, IAetherPair, IAetherFactory, IAetherCallee, IERC20Balance, IWETH
│       │   ├── libraries/    # Math, UQ112x112, TransferHelper, AetherLibrary (pricing + pair lookup)
│       │   ├── mocks/        # TEST-ONLY, never deployed: MockERC20 (open mint), AetherLibraryHarness,
│       │   │                 #   LibrariesHarness, FlashBorrower, ReentrantCallee, EtherRejecter,
│       │   │                 #   ReturnsFalseToken, NoReturnToken (USDT-style)
│       │   ├── tokens/       # TestToken (OZ ERC20 + faucet 1000/12h + owner mint + MAX_SUPPLY cap)
│       │   ├── farm/         # MasterFarm (MasterChef-style LP staking, pays AETH from a pre-funded balance)
│       ├── test/             # mocha/chai, one <Contract>.test.ts each + libraries.test.ts + invariants.test.ts
│       │   ├── fixtures.ts   # loadFixture targets: deployPeriphery, deploySeededPair(+FeeOn), deployRouterPools
│       │   ├── helpers.ts    # getSigners(n) typed tuple, at(xs, i) checked index
│       │   └── utils.ts      # bigint sqrt, getAmountOut/uqPrice mirrors, seeded prng, signPermit/lpDomain
│       ├── .solcover.js      # coverage config (skips mocks/)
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
  Version suffixes are dropped from the prefix: `AetherRouter02` throws `AetherRouter__Expired`.
  Errors thrown by internal library functions (e.g. `AetherLibrary__PairNotFound`) show up in the calling
  contract's ABI, so tests can use `revertedWithCustomError(router, "AetherLibrary__…")`.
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
- [x] **2 — Periphery / router**: AetherLibrary (factory-lookup `pairFor`, pricing), WETH9, AetherRouter02 (add/remove liquidity incl. ETH + permit, 6 swap variants, multi-hop, deadlines, slippage, quote passthroughs)
- [x] **3 — Tests**: 111 tests: pair, LP/permit, router (all functions, 2- and 3-token paths), libraries, 200-op stateful fuzz. 100% line coverage on core/periphery/libraries
- [x] **4 — Tokens + faucet + farm**: TestToken (faucet, cooldown, cap), token deploy config, MasterFarm (pre-funded rewards, duplicate-LP guard, exact emergencyWithdraw). 135 tests, 100% lines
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
- **The periphery never hard-codes `INIT_CODE_PAIR_HASH`.** `AetherLibrary.pairFor` asks the factory
  (`getPair`) and reverts with `AetherLibrary__PairNotFound` when it gets address(0). The CREATE2 formula
  lives in `AetherLibrary.pairForCreate2(factory, a, b, initCodeHash)`, which takes the hash as an argument
  and is for tests and off-chain tooling only. Reason: the hash is keccak256 of `AetherPair`'s creation
  code, which changes with any edit to the pair's source (comments and formatting too, via the metadata
  hash), the compiler version or its settings. A stale copy would make the router silently use a wrong
  address. Gas doesn't matter on testnets. Off-chain code that wants CREATE2 must read
  `factory.INIT_CODE_PAIR_HASH()` at runtime, never a constant.
  (Current value, for reference only: `0xd65818fd26afb2c3147248d1133d680d763026da13deb4938a4588b22e9a5a0d`.)
- **Fee-on-transfer swaps are intentionally not implemented** (no `…SupportingFeeOnTransferTokens` router
  functions). Our test tokens (phase 4) are standard ERC20s, and those variants work out amounts from
  balance deltas, which makes the router invariant tests more complicated for no benefit. Revisit only if
  we list a taxed token.
- **WETH9 is deployed per chain by phase 5**, with a chain-appropriate name/symbol passed to the constructor
  (WETH, WPOL, WBNB, WAVAX…). We don't depend on any canonical testnet WETH, whose addresses and
  behaviour differ across these 7 chains.
- **Typechain**: incremental `hardhat compile` can leave `typechain-types/` partly written (index files
  pointing at modules that weren't regenerated). `build` and `typecheck` therefore also run
  `hardhat typechain`. If types look wrong, run `pnpm contracts exec hardhat clean`.
- Runtime bytecode sizes (the EIP-170 limit is 24,576 B): `AetherPair` 8,133 · `AetherFactory` 9,887 (embeds the
  pair's creation code) · `AetherRouter02` 11,340 · `WETH9` 1,944 · `MasterFarm` 4,983 · `TestToken` 2,791.
- **Testing conventions** (phase 3):
  - Every test starts from a `loadFixture(...)` in `test/fixtures.ts`; don't deploy ad hoc in `beforeEach`.
  - Randomised tests use the seeded `prng` from `utils.ts` and print the seed in failure messages, so any
    failure can be replayed. Never use `Math.random`.
  - Anything that depends on block timestamps (oracle) pins them with `time.setNextBlockTimestamp`. Hardhat's
    automatic timestamps follow wall-clock time and flake under coverage.
  - The oracle wrap test writes `price0CumulativeLast` directly at **storage slot 7** (it checks the slot
    against the getter first). If you add or reorder state variables in `AetherERC20`/`AetherPair`, update it.
  - Coverage target: ≥ 95% lines on core and periphery (currently 100%; branches ~91%, the remaining ones
    are e.g. the chain-id-changed `DOMAIN_SEPARATOR` path and the `assert` in `_addLiquidity`).
  - Coverage instrumentation changes `AetherPair`'s bytecode and so its `INIT_CODE_PAIR_HASH`. Tests must
    never compare against a literal hash; read it from the factory (another reason `pairFor` uses `getPair`).
- **The farm never mints. Funding it is a phase 5 deploy step.** `MasterFarm` pays AETH out of its own
  balance. An **unfunded farm pays nothing**: harvests succeed but pay 0 and emit
  `RewardShortfall(user, requested, paid)`. When the balance runs short, the user gets what's there and
  **forfeits the rest** (their rewardDebt is advanced in full; nothing is owed later). Phase 5 must: deploy
  AETH → deploy MasterFarm(AETH, rewardPerBlock, startBlock) → `AETH.mint(farm, budget)` → `add` pools.
  Size the budget as at least `rewardPerBlock × planned run length in blocks`.
- **`rewardPerBlock` is per chain.** Block times differ (≈12 s Sepolia, 2 s Base/OP/Amoy/Fuji, 3 s BSC), and on
  **Arbitrum `block.number` is an estimate of the L1 block number**, not the L2 one. Pick the rate per chain in
  phase 5 from the AETH you want emitted per day, not one global value.
- **MasterFarm vs MasterChef**, deliberate differences: no minting (see above); `isLpRegistered` rejects
  duplicate LPs; the reward token can't be an LP; each pool tracks `totalStaked` (LP sent straight to
  the farm can't skew accounting); `add`/`set`/`setRewardPerBlock` always `massUpdatePools` first;
  `emergencyWithdraw` settles the pool (`updatePool`) before removing the stake. **That last one was a bug
  found in phase 4**: without it, the remaining stakers retroactively received the leaver's forfeited share
  of the blocks since the last update. Keep the regression test.
- **`kLast` semantics** (checked by tests): it equals `reserve0 · reserve1` after every mint or burn while
  the protocol fee is on, and resets to 0 at the first liquidity event after the fee is turned off. It does
  _not_ reset on a "burn to empty": the pool can never be fully emptied (MINIMUM_LIQUIDITY is locked forever),
  so kLast becomes the residual product.
- Known harmless peer warning: a nested WalletConnect dependency wants `zod@3`; the app uses zod 4.
