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

| Area      | Choice                                                                                                                                                                                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo  | pnpm 10 workspaces, Node ≥ 20                                                                                                                                                                                                                                                                                          |
| Contracts | Hardhat 2 (`hardhat@hh2`) + `@nomicfoundation/hardhat-toolbox` (ethers v6, chai, typechain), Solidity 0.8.24 (optimizer 200 runs, evm `paris`), OpenZeppelin 5, dotenv                                                                                                                                                 |
| Web       | Vite 8, React 18, TypeScript, wagmi **v2** + viem 2, TanStack Query 5, react-router **7**, Tailwind v4 (`@tailwindcss/vite`), framer-motion, lightweight-charts, zustand, zod 4, @fontsource (self-hosted fonts); tests: vitest 5 + React Testing Library + jsdom; Playwright (Chromium) for screenshots/motion checks |
| Quality   | TypeScript 5.9 strict, ESLint 9 flat config (typescript-eslint strict, react-hooks), Prettier 3 (+ solidity plugin)                                                                                                                                                                                                    |

Version pins worth knowing: wagmi is pinned to v2 (v3 exists); react-router is held at 7 (v8 requires React 19); TypeScript is held at 5.9 because
typescript-eslint doesn't support TS 7 yet; Hardhat is the v2 line (v3 has a different config/plugin model).

## Commands (run from repo root)

```bash
pnpm i                      # install
pnpm dev:local              # node :8545 + deploy + export-abis + web dev, one command (scripts/dev-local.mjs)
pnpm build                  # hardhat compile + web build
pnpm test                   # all package tests
pnpm lint | pnpm format     # eslint / prettier --write
pnpm typecheck
pnpm contracts <script>     # e.g. pnpm contracts test, pnpm contracts node
pnpm contracts coverage     # solidity-coverage -> packages/contracts/coverage/ (mocks excluded)
pnpm contracts test:gas     # hardhat-gas-reporter table (REPORT_GAS=true via cross-env)
AETHER_FUZZ_SEED=42 pnpm contracts exec hardhat test test/invariants.test.ts   # fuzz with another seed
pnpm web dev                # Vite dev server (needs at least one exported deployment, see gotchas)
pnpm web test               # unit (jsdom) + integration (spawns its own hardhat node on :8546 + real deploy)
pnpm web test:unit          # unit only (fast); test:watch for watch mode
pnpm web test:integration   # swap against real contracts; AETHER_IT_PORT=<port> if 8546 is taken
# Browser checks (Playwright Chromium; need `pnpm dev:local` running; `pnpm web exec playwright install chromium` once)
node apps/web/scripts/screenshots.mjs [--only swap,farms] [--reduced-motion]   # -> docs/screenshots/
node apps/web/scripts/motion-check.mjs   # canvas animates, reduced motion / Reduce effects, fps per page
# Deploy pipeline (phase 5). <chain> = local | sepolia | baseSepolia | arbitrumSepolia |
#                                      optimismSepolia | amoy | bscTestnet | fuji
pnpm contracts node                       # local chain for deploy:local (separate terminal)
pnpm contracts deploy:<chain>             # DRY RUN: plan + cost estimate, sends nothing
pnpm contracts deploy:<chain> --yes       # deploy, or resume an interrupted deploy
pnpm contracts seed:<chain> --count 120 --delay 60000 [--seed 42]   # real swaps for chart history
pnpm contracts verify:<chain>             # explorer verification (not for local)
pnpm contracts export-abis [--local]      # -> apps/web/src/generated/
```

## Folder map

```
.
├── CLAUDE.md                 # this file — keep current
├── README.md                 # Quickstart (dev:local, MetaMask on 31337)
├── scripts/                  # dev-local.mjs (pnpm dev:local) + lib/exit-with-parent.cjs
├── LICENSE                   # MIT
├── .github/workflows/ci.yml  # build + typecheck + lint + format:check + test on push / PR (no secrets)
├── .github/workflows/keeper.yml # price keeper cron (Sepolia), dry run unless vars.KEEPER_LIVE == 'true'
├── docs/screenshots/         # <page>-desktop|mobile.png from apps/web/scripts/screenshots.mjs (README)
├── .env.example              # PRIVATE_KEY, <CHAIN>_RPC_URL ×7, ETHERSCAN_API_KEY, VITE_*
├── eslint.config.mjs         # single flat config for the whole repo
├── tsconfig.base.json        # strict base, extended by every package
├── pnpm-workspace.yaml
├── packages/
│   └── contracts/            # @aether/contracts
│       ├── config/
│       │   ├── chains.ts     # typed registry of the 7 testnets (single source of truth)
│       │   ├── tokens.ts     # TEST_TOKENS deployed per chain (USDC 6, USDT 6, DAI 18, WBTC 8, LINK 18, AETH 18)
│       │   ├── deploy.ts     # per-chain deploy params (zod): wrapped native, rewardPerBlock derivation,
│       │   │                 #   farm budget, seed prices/depths, PAIRS (pid = index)
│       │   ├── deployment.ts # zod schema + types of deployments/<chainId>.json (imported by apps/web)
│       │   └── market.ts     # phase 13: market source per token (feed / $1 peg / synthetic AETH),
│       │                     #   MARKET (staleness 2h, deadband 0.5%), KEEPER_ADDRESSES, checkFeedRound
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
│       │   ├── dev/          # Multicall3 (canonical aggregate3 subset): placed at its canonical address on
│       │   │                 #   the LOCAL node only (hardhat_setCode), never deployed to public chains
│       ├── test/             # mocha/chai, one <Contract>.test.ts each + libraries.test.ts + invariants.test.ts
│       │   ├── fixtures.ts   # loadFixture targets: deployPeriphery, deploySeededPair(+FeeOn), deployRouterPools
│       │   ├── helpers.ts    # getSigners(n) typed tuple, at(xs, i) checked index
│       │   └── utils.ts      # bigint sqrt, getAmountOut/uqPrice mirrors, seeded prng, signPermit/lpDomain
│       ├── .solcover.js      # coverage config (skips mocks/)
│       ├── scripts/          # CLIs (ts-node): deploy.ts, seed-trades.ts, verify.ts, export-abis.ts,
│       │                     #   readme-addresses.ts (README table from deployments/*.json; --check)
│       │   └── lib/          # deployAether (resumable engine + invariants), seedTrades, exportAbis,
│       │                     #   deploymentFile (atomic JSON IO), args, prng
│       ├── deployments/      # <chainId>.json per chain: committed for public chains; 31337.json gitignored
│       └── hardhat.config.ts # networks generated from config/chains.ts
│   └── keeper/               # @aether/keeper (phase 13): price keeper, one cycle per run
│       ├── src/              # config (limits, inventory), math (exact input to a target price),
│       │                     #   plan (PURE planCycle), chain (viem reads, feeds, sendTrade), keeper
│       │                     #   (runCycle + kill switch), log (JSON lines + table), cli, fund, deployment
│       ├── test/             # unit: math, plan, feeds
│       └── test-integration/ # hardhat node :8547 + real deploy + MockAggregatorV3.sol (solc-js 0.8.24)
└── apps/
    └── web/                  # @aether/web
        ├── index.html
        ├── vite.config.ts    # `@/` → src, envDir = repo root
        ├── vitest.config.ts  # unit tests (jsdom), excludes *.integration.test.*
        ├── vitest.integration.config.ts
        ├── public/           # favicon.svg; og-image.png + apple-touch-icon.png (written by screenshots.mjs)
        ├── scripts/          # Playwright (need dev:local): screenshots.mjs (+ og image), motion-check.mjs,
        │                     #   a11y-check.mjs (axe), keyboard-check.mjs, edge-check.mjs, quote-timing.mjs,
        │                     #   load-check.mjs (vite preview, throttled); lib/testWallet.mjs (EIP-1193
        │                     #   wallet over the node: switchable chain, _lock())
        ├── test-integration/globalSetup.ts  # starts hardhat node :8546, runs the real deploy, provides it
        └── src/
            ├── main.tsx      # fonts, starts the Shell + current page chunk downloads, root render
            ├── App.tsx       # entry: Motion + ambient + Suspense(ShellFrame) → lazy Shell (React only)
            ├── Shell.tsx     # lazy chunk: Wagmi → Query → Router + Toaster + LiveAnnouncer; NoDeployments
            ├── index.css     # THEME TOKENS ONLY (@theme custom properties) + glass/num/safe-bottom utilities
            ├── router.tsx    # route objects (exported for tests) + createAppRouter
            ├── routes.ts     # ROUTES: path, label, icon (drives the tabs)
            ├── pages/        # <Name>Page.tsx route pages (default exports). Real: Swap, Wrap, Liquidity,
            │                 #   AddLiquidity, RemoveLiquidity, Pools, Farms, Faucet, Portfolio,
            │                 #   Analytics. lazyPages.ts: React.lazy pages + preloadPage (hover/focus/idle)
            ├── features/
            │   └── swap/     # SwapWidget (orchestrator), TokenAmountField, TokenSelectModal, SwapDetails,
            │                 #   PriceImpactNotice, ReviewSwapModal (review + tx lifecycle), RecentActivity,
            │                 #   SwapSettingsForm, useSwapExecution, defaultPair
            │   ├── liquidity/ # AddLiquidityPanel, RemoveLiquidityPanel (permit + fallback), MyPositions
            │   ├── pools/    # PoolsTable (sort, search, expand, sparkline, APR tooltip, coverage label)
            │   ├── portfolio/ # PortfolioView (totals, chains, allocation, holdings, LP), ActivityPanel
            │   ├── analytics/ # AnalyticsView (stats, charts, top pools, recent swaps feed)
            │   ├── faucet/   # FaucetPanel (cards, countdown ring, claim all), NativeFaucetPanel
            │   ├── farms/    # FarmsList (funding header, sort, empty state), FarmCard (stake/unstake/harvest,
            │   │             #   outcome + shortfall), PendingReward (live ticker), EmergencyWithdrawModal
            │   └── wrap/     # WrapPanel (ETH ↔ WETH via WETH9 deposit/withdraw)
            ├── components/
            │   ├── ui/       # primitives: Panel, Button, Input, Modal (focus trap), Dropdown (menu),
            │   │             #   Skeleton, Toaster, Tooltip, TokenIcon (generated from symbol), Icon, Spinner,
            │   │             #   TxStatusLine (last tx lifecycle + explorer link), Sparkline,
            │   │             #   TimeSeriesChart (lightweight-charts area/histogram, text fallback w/o canvas),
            │   │             #   CountUp, ImpactBar, TxStateIcon (OrbitLoader, DrawnCheck), LiveAnnouncer
            │   ├── layout/   # AppLayout (Suspense → PageSkeleton), NavTabs, GasIndicator, SettingsButton,
            │   │             #   ShellFrame (static first paint), PageSkeleton, Logo/LogoMark
            │   ├── wallet/   # WalletButton (account menu), ConnectModal (EIP-6963 list, no-wallet state)
            │   ├── chain/    # ChainSwitcher, ChainBanner (+ presentational ChainBannerView), RpcBanner, ChainDot
            │   ├── motion/   # MotionProvider (LazyMotion strict + reducedMotion="user"), motionFeatures, transitions
            │   ├── ambient/  # AmbientBackground (motion level → starfield + aurora, or static), Starfield
            │   └── RouteErrorBoundary, RootErrorPage, NoDeployments
            ├── hooks/        # useActiveChainId, useChainDeployment, useSwitchToChain, useWalletEvents, useCopy,
            │                 #   useTokenList, useTokenBalances, usePoolPrices, useSwapQuote, useDebouncedValue,
            │                 #   useTxRunner (THE tx lifecycle), useChainStatus, usePairState, usePositions,
            │                 #   usePools (snapshot + log-scan activity with progress), useFarms (per-block user reads),
            │                 #   useFaucet, usePortfolio (one query per deployed chain),
            │                 #   useMotionPrefs (useMotionLevel), useCountUp, useRafLoop, useMediaQuery
            ├── stores/       # zustand: effectsStore (Reduce effects), toastStore, announcerStore, swapSettingsStore, tokenPrefsStore (recent + imported tokens),
            │                 #   activityStore (all persisted ones go through lib/safeStorage)
            ├── lib/          # chainMeta (pure), deployedChains (from generated), wagmi, queryClient,
            │                 #   chainBanner, format, walletErrors, safeStorage, cn
            │   └── swap/     # PURE: tokens, amount, math (impact + tiers), routing (paths + best quote),
            │                 #   slippage, nativeMax, swapCall (6 router fns), errors (revert → sentence),
            │                 #   buttonState (every button label), history, prices, tokenSearch.
            │                 #   CHAIN: quote.ts (fetchSwapQuote), execute.ts (allowance/approve/simulate/send)
            │   ├── liquidity/ # PURE: math (mint/burn/quote mirrors, MINIMUM_LIQUIDITY), calls (add ×2, remove ×4),
            │   │             #   buttonState, urlTokens, findPair. CHAIN: actions (pair state, add, remove,
            │   │             #   signLpPermit, readPositions incl. farm userInfo)
            │   ├── portfolio/ # PURE: valuation (buildPortfolio, allocationSlices, aggregateChains).
            │   │             #   CHAIN: read (readChainPortfolio + withTimeout)
            │   ├── analytics/ # PURE: analytics (protocolStats, volume/tvl series, describeSeries,
            │   │             #   decodeSwapRow/recentSwapRows, poolTvlUsd, topBy)
            │   ├── faucet/   # PURE: faucet (formatCountdown, getClaimButtonState, claimAllInSequence, cap).
            │   │             #   CHAIN: actions (readFaucetState multicall + block time, sendFaucetClaim)
            │   ├── farms/    # PURE: math (share, multiplier, user rate, pending ticker, runway, farmAmount),
            │   │             #   buttonState (stake/unstake/harvest/emergency gate), rows (FarmRow + sort).
            │   │             #   CHAIN: actions (readFarmUser, sendFarmWrite, readFarmOutcome from receipt logs)
            │   ├── motion/   # PURE: tween (tweenAt, impactBarFraction), starfield (model, DPR cap, counts)
            │   ├── pools/    # PURE: apr, volume (24h aggregation, coverage label, sparkline).
            │   │             #   CHAIN: snapshot (reserves + farm), scan (chunked Swap/Sync getLogs + cache)
            │   ├── tx.ts     # simulateAndSend: the only way contract writes are sent
            │   └── wrap.ts, wrapActions.ts
            ├── test/         # setup.ts (jest-dom, matchMedia stub), integration/providedContext.ts
            └── generated/    # AUTO-GENERATED by export-abis, don't edit: abis.ts (as const), chain<id>.ts,
                              #   index.ts (import.meta.glob + zod parse at load). chain31337.ts is gitignored.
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
- [x] **5 — Deploy + seed**: resumable/idempotent deploy (32 steps, 7 pairs), seed-trades, verify, typed ABI export, pipeline test. Proven on a local node incl. a real kill-and-resume. **Sepolia deployed 2026-12-13** (all 17 contracts
      verified on Etherscan); the other 6 testnets not yet
- [x] **6 — Web shell / wallet / chains**: wagmi from deployed chains (fallback RPCs, EIP-6963), connect modal + account menu, chain switcher + wrong-network banner, 9 routes (stubs), theme tokens + UI primitives, format helpers. 45 web tests
- [x] **7 — Swap**: multi-path quotes (direct/WETH/USDC/AETH, best of all), exact-in + exact-out, price impact
      tiers, approvals (exact default), simulate-before-send with decoded errors, all 6 router functions,
      settings (slippage/deadline/expert), tx lifecycle + persisted history. Default pair USDC/USDT. 136 unit +
      12 integration tests (real contracts on a local node)
- [x] **8 — Liquidity + pools**: add (URL pair, follower side, first-LP price warning, sequenced approvals,
      ETH variant), remove (slider + exact-balance MAX, EIP-2612 permit with approve fallback, receive as ETH),
      positions (wallet + farm-staked), pools table (reserves, TVL, 24h volume/fees from logs with honest
      coverage, approximate farm APR, sparklines), Wrap/Unwrap. 181 unit + 23 integration tests
- [x] **9 — Farms**: farm list (alloc share, multiplier, total/your stake, live pending, sort by APR /
      your stake, empty state), stake (exact LP approval, exact-balance MAX) / unstake / harvest, emergency
      withdraw behind a forfeit acknowledgement, add-liquidity link when you hold no LP, funding runway +
      low/empty warnings, RewardShortfall surfaced in the tx result, approximate APR (block-time + Arbitrum
      L1 caveat). 201 unit + 30 integration tests.
      **Limit orders are deferred, not part of phase 9**: they need an on-chain `LimitOrderBook` (plus a
      keeper to fill orders), which was never built in the contract phases. `/limit` is marked "Deferred".
- [x] **9b — Faucet page**: a card per TestToken (balance, 1000 per claim, live hh:mm:ss countdown + ring
      from `nextFaucetClaim`, re-enables at zero), claim all in sequence with progress (stops on a wallet
      rejection, reports what succeeded), supply-cap disable, native-gas panel linking the chain's official
      faucet (from `chains.ts`), all wallet/chain/cooldown states, link to /swap after a claim
- [x] **10 — Portfolio + analytics**: multi-chain portfolio (every deployed chain read from its own RPC,
      per-chain breakdown, unavailable ≠ $0), tokens + native, LP split wallet/staked with pending AETH,
      allocation bar, activity with on-chain status + clear; analytics stats with their real windows,
      TVL/volume charts (lightweight-charts) that say how few points they have, top pools, live swap feed
- [x] **11 — Animation + visual pass**: first real-browser pass (Playwright screenshots of every
      page at 1440/390, fixes below); starfield canvas + aurora/scanlines/vignette; CTA sheen + press,
      card/row lift, spring swap flip, count-ups, figure-shaped skeletons, drawn route line, impact bar,
      orbit/check/shake tx states, sliding nav indicators, modal/toast motion, area charts, route
      stagger; prefers-reduced-motion + persisted "Reduce effects"; 60 fps measured. 156 contract,
      246 unit, 36 integration tests
- [x] **12 — Performance, polish, docs**: quotes 4.4 s → 0.37 s on local (Multicall3 in the local
      deploy, no retry backoff on local reverts); initial JS 1,320 kB → 175 kB raw (404 → 58 kB gzip)
      via lazy routes, a pre-router shell frame, zod/mini, LazyMotion and a lazily-loaded Coinbase SDK;
      pools as cards < 640px; axe clean on every page; keyboard-only swap / add liquidity / stake;
      persistent screen-reader announcer; six edge states verified in Chromium (RPC banner, honest
      "Unavailable" portfolio, empty-farm copy, APR bound); /limit removed; README front door with a
      generated addresses table, MIT LICENSE, CI workflow, complete .env.example, favicon + og:image.
      165 contract, 252 unit, 37 integration tests
- [x] **13 — Chainlink price keeper**: `packages/keeper` (Sepolia feeds BTC/USD + ETH/USD with a 2h
      staleness check, $1 pegs, synthetic AETH), closed-form trade size, 0.5% deadband traded to its
      edge, per-pool / per-cycle / native / inventory-floor / profitability limits, simulate-first sends
      with slippage + deadline, JSON logs, kill switch, funding script, GitHub Actions cron (dry run by
      default); market price + deviation + last rebalance on pools and swap. 47 keeper unit, 6 keeper
      integration (mock aggregator), 258 web unit tests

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
- **Deploy pipeline** (phase 5), the rules that make it resumable:
  - State lives in `deployments/<chainId>.json` from the first step (`status: "partial"`) and is rewritten
    **after every transaction**, atomically (tmp + rename).
  - A tx's hash is saved as `pending` **before** waiting for its receipt. A resumed run adopts that tx
    (waits for it, records its contract address) instead of sending a duplicate.
  - Each step decides "done?" from **on-chain state** (code at the address, `getPair`, reserves,
    `isLpRegistered`, balances, allowances), not from the file alone. New steps must follow this pattern.
  - No `--yes` means a dry run: plan, gas × fee (+30%) + native seeding, and a balance check that names the
    chain's faucet (from `chains.ts`). Arguments can't pass through `hardhat run`, so the scripts run under
    `ts-node` with `HARDHAT_NETWORK` set by the package.json script.
  - A resume with a different deployer key is refused.
  - **Invalid state file** (bad JSON or fails `deploymentStateSchema`): `loadStateForDeploy` names the file
    and each bad field. Local chain → renamed to `31337.invalid-<ts>.json` (gitignored) and a fresh deploy
    starts. Public chain → refuses and says to inspect it (it may describe real contracts).
  - **Anything that rewrites the file must write the full state, not a `deploymentSchema` parse of it.**
    zod strips unknown keys, so a `Deployment` object has lost `startedAt`/`steps`. That was the
    "startedAt: expected string" bug: `seed-trades` saved the stripped object and broke the next deploy.
  - To test an interruption on Windows, kill the **node** process (`node -r ts-node/register/transpile-only
scripts/deploy.ts`). `timeout pnpm …` only kills the pnpm wrapper and the deploy keeps running.
  - The end-of-deploy invariants (`assertDeploymentInvariants`) are also run by `test/deploy.test.ts`.
  - **Public deploys need a dedicated RPC** (`<CHAIN>_RPC_URL`: Alchemy/Infura). The first Sepolia deploy
    over publicnode stopped twice: its load balancer sends consecutive reads to servers at different
    heights, so `getPair` returned 0 and then `token1()` returned `0x` right after createPair confirmed.
    The engine now survives that anyway, but don't rely on it:
    - **Exactly-once sends**: `sendTracked` gives every tx an explicit nonce and saves
      `pending {step, nonce}` **before** the broadcast, the hash right after (hardhat's signer can't sign
      without sending). `settlePending` on resume: hash → adopt; hash not found / nonce only → read the
      deployer nonce at a pinned block: used → raise `floorBlock` and let isDone decide; unused for
      3 min → the next tx re-uses that nonce, so a stray copy and the re-send can't both be mined.
    - **Seeds have no on-chain guard** (a second addLiquidity just succeeds), so their isDone is true if
      the add tx is recorded, else reads reserves + totalSupply **pinned at a block ≥ `floorBlock`**
      (`readPinned`; a lagging backend errors on an unknown block and is retried) and says "not seeded"
      only when all three are 0. Test: "a seed whose hash was never saved is not re-sent when 'latest'
      reads are stale" (fails if the reads go back to "latest").
    - Values recorded after a tx come from the receipt (pair address from `PairCreated`; token0/token1
      by sorting) or go through `readUntil` (reserves, pid); never from one "latest" read.
  - `deployments/` is in `.prettierignore`: the tooling rewrites those files after every tx.
- **Two block-number spaces; don't mix them.** `params.farmStartBlock` (MasterFarm's constructor arg) is
  in the EVM's `block.number` space, which is the **L1** block number on Arbitrum. The deployment file's
  `logScanFromBlock` (the factory's deploy block, the frontend's `eth_getLogs` floor) is an **RPC/L2**
  block number. On Arbitrum they differ by ~1e8. Both definitions carry a comment saying so.
- **Farm `startBlock` is 0 on every chain.** An RPC block number would be the L2 number on Arbitrum (~1e8),
  while contracts see L1 numbers there, so the farm would never start. `rewardPerBlock` uses Arbitrum's
  L1 cadence (12 s); the derivation is in `config/deploy.ts`. The deploy samples 1000 blocks and warns if a
  chain's real block time is more than 2× off its configured value.
- **Seeding economics: depth follows cost.** Only the wrapped-native side costs real money (faucets), so:
  - WETH pairs (WETH/USDC, WETH/AETH, LINK/WETH) get `seedNativePerPair` = **0.02 ETH** each: ~$60/side,
    shallow. The price is still right: the reserve _ratio_ sets it, not the depth.
  - Token/token pairs are minted for free (gas only), so they're deep: USDC/USDT, USDC/DAI, WBTC/USDC
    **$1M/side**; **AETH/USDC $500k/side** (pid 6), the reward token's real quote route.
  - ETH chains: 0.06 ETH of seeding + **27.47M gas measured** (49 txs) → total **0.0704 ETH spent** on the
    local run. Fits the 0.1 ETH `nativeBudget` up to ~1.46 gwei actually paid. The dry run prints gas
    cost and native separately; it estimates conservatively (29.7M × eth_gasPrice + 30%) and, over
    budget, prints the break-even gas price. Re-measure the `GAS` table in `deployAether.ts` if
    contracts or PAIRS change.
  - The dry run warns for every pool where a $100 trade moves the price > 5% (all three WETH pairs).
  - Native USD prices for POL/BNB/AVAX are testnet fiction (`nativeUsd`).
  - `PAIRS` order is the farm pid: append new pairs, never insert.
- **Chart history is only as long as `seed-trades` actually ran.** Timestamps on a public chain can't be
  backdated, and we don't fabricate events. **Phase 10's charts must render gracefully with sparse or very
  short history** (a few candles, gaps, a single trade, or none at all). Each run is recorded in
  `deployments/<id>.json → seedTrades[]` (blocks, counts per pair).
- **Explorer verification keys** (Etherscan V2 chainlist, checked 2026-12): one `ETHERSCAN_API_KEY` for
  Sepolia, Arbitrum Sepolia and Amoy (free tier). Base Sepolia, OP Sepolia and BSC Testnet are marked
  "paid plan" for the general API; verification is reportedly still free, but that's unconfirmed until
  the first real verify. Fuji isn't on Etherscan: it goes to Routescan (`SNOWTRACE_API_KEY`, placeholder OK).
  `hardhat.config.ts` switches apiKey to object form on Fuji, because hardhat-verify picks V2 vs per-explorer
  mode from the _type_ of apiKey.
- **`apps/web/src/generated/` is generated**: regenerate with `pnpm contracts export-abis` after every public
  deploy and commit the result. `--local` adds the gitignored `chain31337.ts`. Local addresses are
  deterministic on a fresh `hardhat node`, since they follow the deployer nonce.
- **`kLast` semantics** (checked by tests): it equals `reserve0 · reserve1` after every mint or burn while
  the protocol fee is on, and resets to 0 at the first liquidity event after the fee is turned off. It does
  _not_ reset on a "burn to empty": the pool can never be fully emptied (MINIMUM_LIQUIDITY is locked forever),
  so kLast becomes the residual product.
- Known harmless peer warning: a nested WalletConnect dependency wants `zod@3`; the app uses zod 4.
- **The web app's chains = the exported deployments, nothing else.** `lib/deployedChains.ts` filters
  `chainMeta` (7 testnets + `LOCAL_CHAIN` from `chains.ts`) by `src/generated`. With **no** deployment
  exported, the app renders `NoDeployments` (setup instructions) instead of the shell. Since the Sepolia
  deploy, `chain11155111.ts` is committed, so a production build opens on Sepolia; locally, run
  `deploy:local --yes` + `export-abis --local`. Sepolia is the preferred home chain (banner target), else the first deployed.
- **Browser RPCs are public only.** Each chain has `rpcUrl` + `fallbackRpcUrl` (different providers,
  checked 2026-12; Amoy's official RPC didn't answer, so publicnode is its primary). wagmi uses a
  `fallback` transport with batching + retries. The `<CHAIN>_RPC_URL` env overrides are for deploys only
  and never reach the bundle (`resolveRpcUrl` takes `env` explicitly so `chains.ts` stays browser-safe:
  no `process.env`, no Node imports).
- **Wallets**: EIP-6963 discovery is on, so each extension is its own connector (name + data-URI icon);
  the generic `injected` one is only listed when nothing announced itself but `window.ethereum` exists.
  Coinbase always; WalletConnect only with `VITE_WC_PROJECT_ID`. The connection persists in localStorage
  (`aether.wagmi`). Account/chain changes in the wallet need no reload; `useWalletEvents` toasts them.
- **Wrong chain**: `useAccount().chainId` is the _wallet's_ chain (may be unsupported); `useChainId()` is
  wagmi's config chain. `useActiveChainId` picks the wallet's when connected. The banner logic is the pure
  `getChainBanner` (tested); switching goes through `useSwitchToChain`, which passes
  `addEthereumChainParameter` from `chains.ts`; wagmi's injected connector calls `wallet_addEthereumChain`
  on error 4902 itself.
- **Theme**: `index.css` wipes Tailwind's palette (`--color-*: initial`), so only our tokens exist
  (`bg-bg`, `text-ink-muted`, `border-line`, `text-primary`, …). Chain accents are data, applied inline.
  Every number uses the `num` utility (IBM Plex Mono, tabular-nums). No remote images: TokenIcon is
  generated from the symbol; wallet icons are rendered only if they're `data:image/` URIs.
- **No stub pages.** Every route does something real. `/limit` was **removed entirely** in phase 12
  (route, tab, page, icon): limit orders need an on-chain order book + keeper that don't exist, and a
  tab whose page only says "deferred" is a dead end in the nav. The deferral is stated in README's
  Known limitations; `/limit` now hits the 404 page. Re-add the route only with the contracts.
- **There is no bridge, on purpose.** `/bridge` was removed in phase 7: a mock bridge would be a fake
  feature, and a real one needs a live relayer we don't run. Don't add a bridge page without one.
- `App.smoke.test.tsx` renders the real router + layout + wagmi with a `mock` connector, a stubbed RPC and a
  mocked `@/generated`, so it doesn't depend on locally generated chain files.
- Bundle: see the phase 12 rules (entry 175 kB raw / 58 kB gzip). Vite's >500 kB warning remains for
  lazy chunks (viem core, the Coinbase SDK); it doesn't affect first load.
- **Swap (phase 7) rules**:
  - **Quotes**: `fetchSwapQuote` tries direct + one hop via WETH, USDC, AETH (endpoints skipped) with
    `getAmountsOut`/`getAmountsIn` in one `readContracts`, picks the best (`pickBestQuote`: max out / min in,
    ties → shorter), then reads the winning route's reserves. Public chains have Multicall3
    (`MULTICALL3_ADDRESS` in `chains.ts`, verified on all 7) → one `eth_call`; a fresh hardhat node has none,
    so wagmi falls back to individual reads that the http transport batches into one request.
    Debounced 250 ms; re-quoted on every new block. A superseded quote's AbortSignal stops it at the next
    round trip (viem can't cancel an in-flight HTTP request), and its result is never shown.
  - **Price impact** = execution vs spot along the path, **excluding the 0.30% LP fee** (shown separately),
    from reserves, never from slippage. Tiers (`impactTier`): < 1% quiet, 1–5% amber, 5–15% red + accept
    tick, > 15% blocked unless expert mode. The copy says plainly that the wrapped-native pools are small.
  - **Default pair USDC → USDT** (`defaultPair`), fallback WBTC → USDC; never wrapped-native.
  - **Every send is simulated first** (`execute.ts`); reverts are decoded by `describeSwapError`
    (`lib/swap/errors.ts`: one sentence per custom error). Add new contract errors there.
  - Approvals default to the exact amount (exact-out approves the slippage maximum); "unlimited" is opt-in.
  - Native MAX keeps `gasPrice × 400k` (or 0.005 when unknown) and says so under the field.
  - ETH ↔ WETH is a wrap, not a swap: the button says so (no wrap UI yet).
  - Button states live in the pure `getSwapButtonState`; each failure has its own label (tested).
  - History: `localStorage["aether.activity.<chainId>.<account>"]`, validated on read, capped at 50;
    pending entries are re-checked on load. All storage goes through `safeStorage` (never throws).
  - Settings (`aether.swapSettings`) and imported/recent tokens (`aether.tokens`) persist too.
- **Phase 8 rules**:
  - **All contract writes** go through `simulateAndSend` (lib/tx.ts) and the UI lifecycle through
    `useTxRunner` (signing → pending → confirmed/failed, history, toast, read invalidation). Don't write a
    second one. New revert reasons get a sentence in `lib/swap/errors.ts`.
  - Add liquidity: the pair is in the URL (`?a=USDC&b=USDT`, symbol or address or `native`). The last-typed
    side leads; the other is `deriveOtherAmount` at current reserves and styled as the follower. Empty pool
    or missing pair = the user sets the price (warning + acknowledgement; the router creates the pair).
    Mins = desired × (1 − slippage). Approvals are exact, A then B, each skipped if allowance covers it.
  - Remove: MAX = the exact LP balance (`liquidityForPercent(…, isMax)`), never a percentage. Default path is
    an EIP-2612 permit (domain: pair `name()`, version "1", chainId, verifyingContract = pair; the permit
    deadline must equal the call deadline). No signature at all if the router allowance already covers it.
    A declined/failed signature switches to approve + plain remove and says why.
  - Positions = deployment pairs only: wallet LP **plus** `MasterFarm.userInfo(pid).amount`. Pairs created ad
    hoc by users aren't listed.
  - Pools: prices are pool-implied with USDC = $1 (`poolImpliedUsdPrices`). Volume = USD value of swap
    inputs; fees = 0.30% of it. Logs are scanned from `logScanFromBlock` (L2/RPC block space) in adaptive
    chunks (5k start, halve on error down to 100, double up to 50k) and cached in
    `localStorage["aether.poolLogs.<chainId>.<factory>"]` (≤ 20k events; trimming moves historyStart).
    Coverage < 24h is labelled ("last 37 min of data") and never annualised; fee APR needs a full day.
  - Farm APR = pool's emission share × blocks/year × AETH price ÷ staked TVL, marked "≈", with the
    assumptions in a tooltip. Block time comes from `deployment.params.rewardBlockTimeMs` (written by the
    deploy since phase 8; optional, older files show no APR). Arbitrum: L1 cadence, said in the tooltip.
    Nothing staked → "no stakers", not infinity. The tooltip also shows the farm's remaining funded days.
  - `/wrap` (no tab) is linked from the swap button when ETH ↔ WETH is selected.
- **Phase 9 (farms) rules**:
  - Pool-level farm numbers come from the shared pools snapshot (`fetchPoolsSnapshot`); per-user reads are
    `readFarmUser` (userInfo, pendingReward, LP balance, LP allowance **to the farm**). `useFarms` re-reads
    both on every new block. Farms = deployment pairs (pid = PAIRS index); ad-hoc farm pools aren't listed.
  - **Pending ticker** (`observePending`/`shownPending`): interpolates at the user's per-block rate
    (`userRewardPerBlock`, mirrors MasterFarm's flooring) but at most **one block past the last read**
    (a local node mines only on transactions), and **never goes backwards** within an epoch. The epoch is
    `amount:rewardDebt`, so a stake/unstake/harvest resets it legitimately.
  - Stake approves the farm for the exact amount; MAX is the exact balance (`farmAmount` with `isMax`).
  - Emergency withdraw: modal states the forfeit with the pending amount; confirm is disabled until the
    checkbox is ticked (`getEmergencyConfirmState`).
  - **Funding**: `farmRunway` = balance ÷ rewardPerBlock × block time (an upper bound: unharvested rewards
    are already owed). < 7 days = "low", < 1 block = "empty"; both warn on every card. After each farm tx,
    `readFarmOutcome` decodes the receipt (Harvest paid, RewardShortfall, EmergencyWithdraw) and the card
    says what was paid and what was forfeited. `useTxRunner` returns the receipt for this.
  - New activity kinds: stake, unstake, harvest, emergencyWithdraw. MasterFarm errors have sentences in
    `lib/swap/errors.ts`.
- **Phase 9b (faucet) rules**:
  - Faucet tokens = deployment tokens except `wrappedNative` (WETH9 has no faucet). One multicall reads
    `nextFaucetClaim`, `balanceOf`, `totalSupply`, `MAX_SUPPLY`, `FAUCET_AMOUNT` per token, plus the latest block.
  - **Countdowns use the chain clock**: anchor = max(latest block timestamp, wall clock) at read time,
    then extrapolated (`chainNow`). A local node can be ahead of the wall clock (evm_increaseTime) or have
    an hours-old latest block while idle. One 1 s interval drives every countdown; at zero the button
    re-enables from state alone, no refetch.
  - The button is disabled (with the reason) when `totalSupply + FAUCET_AMOUNT > MAX_SUPPLY`, since the
    revert would be opaque; < 1% of the cap left shows a note. `TestToken__CooldownActive(readyAt)` is
    decoded with its argument (`describeCooldown`), not a static sentence.
  - Claim all: `claimAllInSequence` waits for each receipt before the next (no nonce races); a wallet
    rejection (`useTxRunner` now returns `rejected`) stops the batch, other failures are recorded and it
    goes on. `describeClaimAll` reports succeeded / declined / not sent / failed.
  - Native gas is never "claimable" here: the panel links `chainMeta.faucets` for the wallet's chain (all
    testnets if it's an unknown chain; local says the dev accounts are pre-funded).
  - An integration test that moves chain time must wrap it in `evm_snapshot`/`evm_revert`: the other
    files build router deadlines from the wall clock.
- **Phase 10 (portfolio + analytics) rules**:
  - **One price source**: `derivePrices` (= `poolImpliedUsdPrices`, USDC = $1) everywhere; native is
    priced as its wrapped token. The UI calls them pool-derived, not oracle prices. Unpriced items are
    shown, excluded from totals, and counted.
  - Portfolio = `readChainPortfolio` per deployed chain: pools snapshot + `readFarmUser` + balances +
    native, through that chain's own transport (no network switch), wrapped in a 15 s `withTimeout`.
    `usePortfolio` is one `useQueries` entry per chain, so a slow chain shows "loading…", a dead one
    "unavailable" (`aggregateChains`), and the total says "(partial)"; neither becomes $0.
  - **The swap scan (`lib/pools/scan.ts`) is shared** by pools and analytics. Since phase 10 swaps carry
    `tx`, `logIndex` and `trader` (tx.from via one `getTransaction` per new tx, best effort). The cache is
    **v2**; a v1 cache is ignored and rescanned. `scanWithClient` takes any client (unit-tested with a fake
    RPC that refuses large ranges).
  - Stats carry the window they cover (`coverageLabel`). Trades = distinct txs (multi-hop once); traders
    = distinct tx senders ("unknown", not 0, if none could be read; "+" if some couldn't).
  - Charts: volume buckets include scanned-but-empty buckets as real zeros; TVL replays Sync reserves at
    **today's** prices (liquidity, not price) with one point per bucket that had a Sync, nothing
    interpolated. Every chart has a `describeSeries` caption ("4 points over 37 min (1 min buckets)");
    sparse series get point markers and a "nothing extrapolated" note. Nothing is annualised.
  - The analytics page re-scans on new blocks, throttled to every 10 s (incremental from the cache).
  - Activity: all deployed chains' local history; each row's receipt is re-read (block + status, or "not
    found"); pending entries are settled in the store. "Clear history" only clears localStorage.
- **Phase 11 (motion + visual) rules**:
  - **Motion level** (`useMotionLevel`, mirrored to `html[data-motion]` by AmbientBackground): `full`;
    `functional` = Settings → "Reduce effects" (`aether.effects`): no canvas, no ambient loops (aurora,
    sheen), UI transitions kept; `none` = prefers-reduced-motion: nothing moves, static gradient.
    framer-motion follows the OS via MotionConfig; CSS via the reduced-motion block; canvas and
    count-ups check the level. Verified in Chromium by `motion-check.mjs`, not only in jsdom.
  - Animate **transform and opacity only** (no width/height/top/left, no colour transitions:
    `transition-colors` was removed). Fills and reveals use the two-layer translate trick
    (ImpactBar, DrawnCheck); glows are pseudo-elements fading in. UI feedback < 300 ms; only
    ambient loops and loaders run longer. Table rows use `lift-row` (a pseudo-element on `<tr>`
    becomes a table cell and shifts the row; seen in the screenshots).
  - Every RAF loop goes through `useRafLoop` or cancels in its effect cleanup; tests assert nothing
    is pending after unmount (`test/fakeRaf.ts`). The starfield also stops when the tab is hidden,
    the canvas is offscreen, or a modal is open (`html[data-modals]`, set by Modal).
  - `CountUp`/`useCountUp`: at rest it renders the caller's exact text; frames stay between the value
    on screen and the target. Never on a focused input (TokenAmountField `derived` + not focused) and
    never on the farm reward ticker (`PendingReward`, its own never-backwards logic, now on RAF).
  - **60 fps budget (measured in headless Chromium):** `backdrop-filter` re-blurs every frame when
    anything animates behind it: 27 fps on Analytics/Farms with blurred glass over the starfield +
    aurora, 60 with either removed. So at `full` the glass panels/header drop the blur for a more
    opaque fill (index.css); blur returns when the background is static. A modal pauses the
    starfield, aurora and sheen (24 → 60 fps). Re-run `motion-check.mjs` after visual changes.
  - Skeletons are sized like the figure (line height + `ch` width) and shimmer on transform.
- **Run Prettier from the repo root** (`pnpm format` or `pnpm exec prettier --write apps/web/src` from root).
  From inside `apps/web` it doesn't see the root `.prettierignore` and reformats `src/generated/`.
- **Integration test accounts** (one hardhat dev account per file, so files can't interfere):
  #1 `swap.integration`, #2 `SwapPage.integration`, #3 + #4 (signature-rejecting) `liquidity.integration`,
  #5 `LiquidityPages.integration`, #6 + #7 `farms.integration`, #8 `faucet.integration`, #9 `portfolio.integration`. Use #10+ for new files
  (hardhat has 20 dev accounts: #10–#19 are left). `farms.integration`
  also uses #0 (deployer = owner of MasterFarm and AETH) to underfund the farm, and restores the rate and
  refunds the balance in a `finally`, so later files see the deployed state.
- **`pnpm dev:local`** (`scripts/dev-local.mjs`, plain Node so it needs no TS loader and no shell): port
  check (names what holds 8545, then exits) → `hardhat node` → poll `eth_chainId` → deploy → export-abis
  `--local` → Vite. Children are spawned as `node <script>`, never through pnpm/a shell. The node runs
  under `scripts/lib/exit-with-parent.cjs`, which exits when its stdin pipe closes, so it dies even if
  the parent is killed hard (Windows has no kill-the-group). The deploy treats a 31337.json whose
  contracts have no code as a restarted node and starts fresh. Without a TTY, Vite exits on stdin EOF
  (code 143): test it via `pnpm dev:local`, not a bare `node … < /dev/null`.
- **Integration tests drive a real chain, not a real wallet.** `test-integration/globalSetup.ts` spawns
  `hardhat node` on :8546 (the node process itself, so kill() works on Windows), runs `scripts/deploy.ts`
  with `LOCALHOST_RPC_URL` (honoured by the `localhost` network in `hardhat.config.ts`), and `provide`s the
  deployment. wagmi's `mock` connector forwards `eth_sendTransaction` to the node, which signs with its
  unlocked dev accounts. Contracts, router calls, simulation, revert decoding and the Swap page's
  approve → review → confirm flow are real; the wallet's signing popup is not exercised.
- **Phase 12 (performance, polish, docs) rules**:
  - **Quotes**: measured with `scripts/quote-timing.mjs` (in-page, input event → "Minimum received").
    The 4.4 s was viem retrying hardhat's revert code (-32603) with exponential backoff for every
    candidate path without a pair; public RPCs return code 3, which isn't retried. Fixes: the local
    deploy puts **Multicall3** at its canonical address (`ensureLocalMulticall3`, `hardhat_setCode`,
    no tx, idempotent; `chainMeta` LOCAL_META has `multicall3`), so all paths are one `eth_call` with
    allowFailure; and the local transport has `retryCount: 0`. Public chains keep fallback + retries.
    **Sepolia** (production build, public browser RPC, `quote-timing.mjs --base <vite preview>`):
    **one `eth_call` per quote**: the candidate path quotes and `getReserves` + `token0` of every
    candidate pool (≤ 7) go in the same Multicall3 call. Pool addresses are CREATE2 from the
    deployment's `initCodeHash` (read from the factory by the deploy and re-checked by its
    invariants: deployment data, not a constant in code) and each is checked by its token0; if the
    winning route's pools don't all check out (or there's no hash), it falls back to
    `factory.getPair` + reads (3 round trips). A/B on Sepolia, alternating builds: median
    1,166 / 1,208 ms → 584 / 572 ms (warm; incl. the 250 ms debounce). The first quote of a session
    can still take ~5 s: a cold first call on the public RPC, not the app. Integration tests assert
    1 HTTP request vs 3, and identical quotes with, without and with a wrong hash.
  - **First load**: `main.tsx` → `App` paints `ShellFrame` (static header + `PageSkeleton`) from React
    alone; `Shell` (wagmi, viem, query, router) and the current page are lazy chunks requested before
    render. Each route is `React.lazy` (`pages/lazyPages.ts`) behind `<Suspense fallback={<PageSkeleton/>}>`,
    so no route paints an empty frame (`scripts/load-check.mjs` counts them under throttling: 0).
    Other pages preload on nav hover/focus/touch and in idle time **after** the current page rendered
    (`AfterPageReady`). Keep the entry free of react-router/wagmi/viem/zod: `LogoMark` exists for that.
  - **zod/mini** in `config/deployment.ts` (full zod was 90 kB of the entry): `z.optional(x)`,
    `z._default(x, v)`, `.check(z.minLength(1))`, `z.pipe(…, z.transform(…))`; issues type is `core.$ZodError`.
  - **framer-motion via LazyMotion strict**: use `m.*`, never `motion.*` (strict throws).
  - **Wallet SDKs stay lazy**: wagmi's reconnect calls `getProvider()` on every connector, which loads
    the Coinbase SDK. `onlyIfRecent` (lib/wagmi.ts) answers "not authorized" without loading it unless
    it was the last connector used or the user picks it. The `coinbase-sdk` chunk group in
    vite.config.ts (`codeSplitting`, `includeDependenciesRecursively: false`) keeps its deps together.
  - **Phones (< 640px)**: wide tables become cards (`useMediaQuery(PHONE_QUERY)`; PoolsTable shares its
    cell renderers between both layouts). Every page must have zero horizontal overflow at 390px
    (`screenshots.mjs` reports it).
  - **Accessibility**: `a11y-check.mjs` (axe, WCAG 2.2 AA, every page + modals, connected and not) must
    report 0 serious/critical. Scrollable regions are focusable (`tabIndex=0` + label); touch targets
    ≥ 24px; a field box whose input has no outline uses `focus-ring-within`. Toggles that aren't tabs
    are `aria-pressed` buttons in a `group`.
  - **Announcements**: a live region that mounts already holding its text is often not read. So toasts
    and `TxStatusLine` are visual only; the **LiveAnnouncer** (two persistent regions, mounted by
    Shell) speaks: every toast push / title change (`toastStore`), "Confirm in your wallet: …" and
    rejections (`useTxRunner`), farm outcomes (`FarmCard`). Use `announce()` for new state changes.
  - **Modal focus** returns to the opener; if that's disabled/gone after the re-render it goes to the
    nearest usable control, or `returnFocus` (the swap review returns to "You pay").
  - **Edge states** (`edge-check.mjs`, all must pass): RPC down → `RpcBanner` (polls the block number;
    "a blank or 0 here is not a real zero" + Retry); portfolio with no chain answering shows
    "Unavailable", never $0; undeployed chain → banner + switch; locked wallet (accountsChanged []) →
    disconnected UI without reload; empty farm → "No rewards left to pay" + "0% (unfunded)"; zero
    balances point to the faucet; first visit has empty states. APRs above 1,000,000% show as a bound
    (`formatApr`).
  - **README** is the front door; its addresses table is generated (`pnpm contracts readme:addresses`,
    `--check` in review) between markers. Don't hand-edit that section. The generator runs its output
    through Prettier (repo config), so `format:check` and `--check` agree.
  - **History is clean** (checked in phase 12): only `.env.example` was ever committed; the only key in
    the repo is Hardhat's public dev key #0 in the README Quickstart. Keep it that way.
- **Phase 13 (price keeper) rules**:
  - **Purely additive**: no contract, deploy pipeline or existing page behaviour changed. Feed
    addresses live in `chains.ts` (`priceFeeds`), sources/thresholds in `config/market.ts`, keeper
    limits in `packages/keeper/src/config.ts`. Feed addresses come from docs.chain.link and are checked
    on-chain before being added: `description()` exactly "X / USD", 8 decimals, a sane recent
    answer (BTC, ETH, LINK on Sepolia, verified 2026-12-13). Never add a copied address unchecked.
  - **Staleness by the chain clock**: `checkFeedRound(round, latestBlock.timestamp, 7200)` is shared
    by the keeper and the web app. Stale, non-positive or incomplete → no price → nothing shown / traded.
  - **Sizing**: `inputToReachPrice` is the exact solution of the 0.30%-fee constant-product equation
    (isqrt, bigint), tested to land within one raw unit. Target = band edge × (1 − edgeInset 0.02),
    so a +5% move ends at −0.49%, and the next cycle is a no-op.
  - Caps apply in order: max trade USD (per-pool override), inventory above the floor, trades per cycle,
    native budget (input + gas × gasUnitsPerTrade), dust; then the profitability check
    (|deviation| > 0.3% fee + gas% + minEdgeOverCostPct). Every skip is logged with its code.
    Measured cost: ~141k gas swap + ~46k exact approve; the plan budgets 250k per trade.
  - **The keeper has its own key** (`KEEPER_PRIVATE_KEY`; hardhat #19 locally) and its address must
    match `KEEPER_ADDRESSES`. `fund` refuses keeper == deployer. Never run the keeper or `fund` on a
    chain while another process sends from the same key (nonces).
  - The keeper reads deployments itself (`src/deployment.ts`): `@aether/contracts` only exports
    `config/*`. The CLI loads the root `.env` with `process.loadEnvFile`.
  - **"Last rebalanced"** in the UI = the latest scanned Swap whose `trader` (tx.from) is the
    keeper address, from the shared swap scan; "not in the scanned history" otherwise.
  - **One-time reprice** (`pnpm keeper reprice`, `src/reprice.ts`): pure `planReprice` sizes ONE
    trade per pool straight to the market price (no deadband, no caps; pools within 0.01% are
    left alone). It trades from the deployer: mints the sold tokens first (all mints before any
    swap), then simulates each swap with slippage + deadline, re-reading the pool just before. It
    is meant for the gap between the seed prices and the feeds before the keeper goes live.
    The integration test runs inside `evm_snapshot`/`evm_revert`.
  - Workflow: dry run unless `vars.KEEPER_LIVE == 'true'`; `vars.KEEPER_DISABLED` kill switch;
    one run at a time (`concurrency`). The cadence is the single `cron:` value.
