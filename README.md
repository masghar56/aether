# Aether

**A Uniswap-V2-style AMM DEX for seven EVM testnets, with a React front-end.** You can swap,
add and remove liquidity, stake LP tokens in a farm, claim test tokens from a faucet, and see
your portfolio and protocol analytics across chains.

> ⚠️ **Testnet only.**
>
> - Every token here is a free test token with no value.
> - The contracts have **not been audited**.
> - Never deploy them to a mainnet, and never put a key that holds real funds in `.env`.

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
· MIT licensed

| Swap                                                         | Pools                                              | Farms                                        |
| ------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------- |
| ![Swap with a live quote](docs/screenshots/swap-desktop.png) | ![Pools table](docs/screenshots/pools-desktop.png) | ![Farms](docs/screenshots/farms-desktop.png) |

| Portfolio                                            | Analytics                                            | Phone (390 px)                                                  |
| ---------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------- |
| ![Portfolio](docs/screenshots/portfolio-desktop.png) | ![Analytics](docs/screenshots/analytics-desktop.png) | ![Pools as cards on a phone](docs/screenshots/pools-mobile.png) |

Every page, at 1440 px and 390 px, is in [`docs/screenshots/`](docs/screenshots). They're real
captures against a local chain (`node apps/web/scripts/screenshots.mjs`), not mock-ups.

## Quickstart

Needs Node ≥ 20 and pnpm 10.

```bash
pnpm i && pnpm dev:local
```

That one command does all of this:

1. Starts a Hardhat node on `127.0.0.1:8545`.
2. Deploys everything: tokens, 7 seeded pools, the funded farm, and Multicall3.
3. Exports the ABIs for the web app.
4. Serves the app at <http://localhost:5173>.

**Ctrl+C stops all of it**, node included. It behaves the same in CMD, PowerShell and bash.

- **Port 8545 taken:** it tells you what holds the port and exits. Stop that process, or deploy
  onto it by hand: `pnpm contracts deploy:local --yes`, `pnpm contracts export-abis --local`,
  `pnpm web dev`.
- **Every run starts a fresh chain**, so it redeploys each time (about 20 s).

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
   (address `0xf39F…2266`, 10 000 ETH). It's also the deployer, and it owns the test tokens.
3. **If a transaction gets stuck as "nonce too high":** every run restarts the chain, so
   MetaMask's cached nonce is stale. Go to _Settings → Advanced → Clear activity tab data_.

> ⚠️ **The Hardhat dev keys are public.** Everyone knows them, and bots sweep any real funds sent
> to them on a live network within seconds. Use this key only on chain 31337, preferably in a
> separate browser profile.

## Architecture

```
packages/contracts   Solidity 0.8.24 + Hardhat 2: AMM, router, tokens, farm, deploy pipeline
apps/web             Vite + React 18 + wagmi v2 / viem: the app
```

`CLAUDE.md` is the detailed engineering notebook: the conventions, every rule each phase set, and
the gotchas.

### Contracts

| Contract                  | What it does                                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AetherFactory`           | Creates one pair per token pair with CREATE2; holds the protocol-fee switch                                                                                           |
| `AetherPair` (+ LP ERC20) | The pool: x·y=k, 0.30% swap fee, optional 1/6 protocol fee, TWAP price accumulators, flash swaps; the LP token supports EIP-2612 `permit`                             |
| `AetherRouter02`          | Add/remove liquidity (incl. native ETH and permit), the 6 swap variants, multi-hop paths, deadlines and slippage limits                                               |
| `WETH9`                   | Deployed per chain with the native symbol (WETH, WPOL, WBNB, WAVAX)                                                                                                   |
| `TestToken`               | USDC, USDT, DAI, WBTC, LINK and AETH: a faucet (1000 per 12 h per address) and a hard supply cap                                                                      |
| `MasterFarm`              | MasterChef-style LP staking that pays AETH from a **pre-funded balance**. It never mints; when the balance runs short it pays what it has and emits `RewardShortfall` |

Errors are custom (`AetherPair__InsufficientLiquidity`, …). The app turns each one into a sentence.
The router never hard-codes `INIT_CODE_PAIR_HASH`; it asks the factory for the pair address, so
recompiling can't silently send funds to the wrong address. The contract tests have 100% line
coverage on core, periphery and libraries. They include a 200-step stateful fuzz test that checks
the invariants after every step.

### AMM math

- **Swap.** Output for an exact input:
  `out = (in·997·R_out) / (R_in·1000 + in·997)`. The 0.30% fee stays in the pool, which is how
  LPs earn.
- **Liquidity.** The first deposit mints `√(x·y) − 1000` LP tokens; the 1000 are locked forever.
  Later deposits mint in proportion to the reserves. Removing liquidity pays out your share of
  both reserves.
- **Protocol fee.** When it's on, the protocol fee is 1/6 of the growth in `√k`, minted to the
  fee address at the next liquidity event (`kLast`).
- **App math.** The app mirrors these formulas exactly with `bigint`, and the mirrors are tested
  against the contracts. Price impact is execution price vs spot price along the path, with the
  LP fee shown separately.

### Frontend data layer

- **Chains.** The app's chains are exactly the exported deployments (`src/generated`).
  - Each chain has a public RPC plus a fallback; reads are batched and go through **Multicall3**.
  - A quote tries four routes: direct, and one hop through WETH, USDC or AETH. It reads them in a
    single `eth_call` and refreshes on every block. Measured on a local node, a quote takes
    **≈ 370 ms** from typing to an on-screen price, including the 250 ms debounce. (It was 4.4 s
    before phase 12.)
- **Prices.** They are **pool-derived**: USDC = $1, and every other price comes through Aether's
  own pools. There is no oracle.
- **History.** Volume, fees, charts and the swap feed come from `eth_getLogs`, scanned in
  adaptive chunks and cached in `localStorage`.
- **Writes.** Every write is simulated before it's sent, so a revert comes back as a sentence
  before your wallet opens. It then goes through one lifecycle (`useTxRunner`): signing →
  pending → confirmed/failed, with a toast, a local history entry, and a screen-reader
  announcement.
- **Bundle.** Routes load lazily. The first chunk is 175 kB (58 kB gzipped), and the wallet SDKs
  load only when you pick that wallet.

### Deploy pipeline

`pnpm contracts deploy:<chain>` is a **dry run**. It prints the plan, the gas × fee estimate plus
the native seeding cost, and a balance check that names the chain's faucet. Add `--yes` to
deploy:

- **Resumable.** State goes to `deployments/<chainId>.json` after every transaction. A tx hash is
  saved before waiting for its receipt, and each step decides "done?" from on-chain state, so an
  interrupted deploy can be resumed and never sends a duplicate.
- **What it deploys.** Tokens, factory, router and WETH9, then the farm (funded with its AETH
  budget), 7 seeded pairs and the farm pools. It then checks the end-of-deploy invariants.
- **Afterwards.** `seed:<chain>` makes real swaps for chart history, `verify:<chain>` verifies on
  the explorer, and `export-abis` writes the typed ABIs and addresses for the web app.

## Deployed addresses

<!-- deployed-addresses:begin (generated: pnpm contracts readme:addresses) -->

| Chain              | Factory                                                                                          | Router                                                                                           | Wrapped native                                                                                   | MasterFarm                                                                                       | Deployed   |
| ------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------- |
| Sepolia (11155111) | [`0x22ca…C223`](https://sepolia.etherscan.io/address/0x22caA6D85322952e0A7F63EDAA212D389E26C223) | [`0x138f…f428`](https://sepolia.etherscan.io/address/0x138fa9184CE2cB35863E9a6aA5407E52deD6f428) | [`0x807B…0867`](https://sepolia.etherscan.io/address/0x807Bd2e90efc792b391d93aB857df907CE120867) | [`0x1D3c…a553`](https://sepolia.etherscan.io/address/0x1D3c89d7fDc4999583c18C97267a1Ca0552da553) | 2026-12-13 |

<details><summary>Sepolia: tokens and pairs</summary>

| Token | Address                                                                                          |     | Pair (farm pid) | Address                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------ | --- | --------------- | ------------------------------------------------------------------------------------------------ |
| WETH  | [`0x807B…0867`](https://sepolia.etherscan.io/address/0x807Bd2e90efc792b391d93aB857df907CE120867) |     | WETH/USDC (0)   | [`0xdfD2…c48e`](https://sepolia.etherscan.io/address/0xdfD2810B82E49942013e643C56C8882046FCc48e) |
| USDC  | [`0x8Bc2…0db8`](https://sepolia.etherscan.io/address/0x8Bc20d8666BE1BbC990676C314dCA39CC3070db8) |     | WETH/AETH (1)   | [`0xdE7B…F34d`](https://sepolia.etherscan.io/address/0xdE7BBf331812DdF17d7548e10e4e64Ce02aCF34d) |
| USDT  | [`0x3Ed7…c681`](https://sepolia.etherscan.io/address/0x3Ed70eA0761c350f0Cb43c13B7f7D0d13a05c681) |     | USDC/USDT (2)   | [`0x8b5B…c6DB`](https://sepolia.etherscan.io/address/0x8b5B5C84aF95A08b66c8d541B4a675A83DE0c6DB) |
| DAI   | [`0xB419…8Fcd`](https://sepolia.etherscan.io/address/0xB419a87dA23d43bb77e7b9B606212841A0068Fcd) |     | USDC/DAI (3)    | [`0x58Fa…A7c9`](https://sepolia.etherscan.io/address/0x58Fa9c26A2fEdBbfbD51e31894d7fe6904C3A7c9) |
| WBTC  | [`0x5CEd…18bB`](https://sepolia.etherscan.io/address/0x5CEd7b58F6D2728D546891526cD3724c080918bB) |     | WBTC/USDC (4)   | [`0x24E3…1109`](https://sepolia.etherscan.io/address/0x24E3E300CbdFbFCB949452ba1aa18add6AD81109) |
| LINK  | [`0xCac3…21c2`](https://sepolia.etherscan.io/address/0xCac3A924b18e0f6eFA38c0636866D44b021921c2) |     | LINK/WETH (5)   | [`0x79AB…7D43`](https://sepolia.etherscan.io/address/0x79AB0193B2894ff0552528E981251624A0727D43) |
| AETH  | [`0x11Cc…f9b2`](https://sepolia.etherscan.io/address/0x11Cc1D0706651B9bF37bAB933E2674E16766f9b2) |     | AETH/USDC (6)   | [`0x5923…c1dD`](https://sepolia.etherscan.io/address/0x59231c93C4Ec83a35f922ca2684E139F0909c1dD) |

</details>

<!-- deployed-addresses:end -->

## Deploying to a new chain

1. **Add the chain** to `packages/contracts/config/chains.ts`, the only place chain data lives:
   - id
   - native currency
   - public RPC + fallback (from different providers)
   - explorer
   - faucets
   - accent colour
   - block time
   - `rpcEnv`

   Then add its deploy parameters in `config/deploy.ts`:
   - wrapped-native name/symbol
   - native USD price (testnet fiction)
   - block time used for `rewardPerBlock`

   The Hardhat network and the npm scripts follow from these. Mirror the existing
   `deploy:<chain>` / `seed:<chain>` / `verify:<chain>` scripts in
   `packages/contracts/package.json`.

2. **Make a fresh testnet-only key**, put it in `.env` as `PRIVATE_KEY`, and fund it from the
   faucet the dry run names.
3. Run `pnpm contracts deploy:<chain>` (dry run). Check the cost and the warnings: shallow WETH
   pools, block-time drift.
4. Run `pnpm contracts deploy:<chain> --yes`. If it's interrupted, rerun the same command; it
   resumes.
5. Optionally, `pnpm contracts seed:<chain> --count 120 --delay 60000` makes real trades for
   chart history.
6. Run `pnpm contracts verify:<chain>`. See `.env.example` for explorer keys.
7. Run `pnpm contracts export-abis` and `pnpm contracts readme:addresses`, then commit
   `deployments/<chainId>.json`, `apps/web/src/generated/` and this README. The app picks the
   chain up from the generated files; nothing else changes.

## Price keeper

Testnet pools drift from real prices: nobody arbitrages them. `packages/keeper` is a small bot
that trades each pool back toward its market price, one cycle per run.

- **Market prices.** Chainlink feeds on Sepolia: BTC/USD (WBTC), ETH/USD (WETH) and LINK/USD. A feed whose
  `updatedAt` is more than 2 hours old is rejected, and that pool is skipped. USDT and DAI target
  exactly $1. **AETH has no real market: its target ($2.50) is a synthetic number in
  `packages/contracts/config/market.ts`.**
- **Exact sizing.** The input that moves a constant-product pool to a target price, with the
  0.30% fee, is solved in closed form (no guess-and-iterate) and tested across reserve shapes.
- **Deadband.** A pool is traded only when it is more than 0.5% off the market, and then only to
  the edge of the band (0.49%), not to the midpoint. Limits in `packages/keeper/src/config.ts`:
  maximum trade size per pool, trades per cycle, native spend per cycle, inventory floors per
  token, and a profitability check (the deviation must beat the fee plus gas).
- **Its own account.** The keeper never uses the deployer's key. `pnpm keeper fund --chain
sepolia` (dry run; add `--yes` to send) tops it up from the deployer: owner-minted test tokens
  and native gas, up to target balances. The keeper warns when a balance nears its floor.

```bash
pnpm keeper cycle --chain local --once            # dry run (the default): table of what it would do
pnpm keeper cycle --chain sepolia --live --once   # simulate, then send (KEEPER_PRIVATE_KEY)
pnpm keeper cycle --chain sepolia --loop --interval 900
KEEPER_DISABLED=1 pnpm keeper cycle ...           # kill switch: exits before reading anything
```

**One-time reprice, before going live.** The pools were seeded at fixed prices (BTC $95,000,
ETH $3,000, LINK $18), which can be far from today's feeds. The keeper's small limits are meant
for drift, not for closing a 50% gap. `pnpm keeper reprice --chain sepolia` moves every priced
pool to its feed price in **one trade per pool**. It ignores the per-cycle caps but still
simulates every send, with a slippage guard and a deadline. It trades from the **deployer**,
which owner-mints the tokens it sells; wrapped-native input is paid in native. A dry run (the
default) prints each pool's price before and after and the amounts it needs; `--yes` sends.
Don't run it while anything else sends from the deployer.

**Hosting.** `.github/workflows/keeper.yml` runs one cycle on a cron. It is a **dry run until the
repository variable `KEEPER_LIVE` is `true`**. Secrets: `KEEPER_PRIVATE_KEY` and, optionally,
`SEPOLIA_RPC_URL`. The repository variable `KEEPER_DISABLED=1` turns it off. The cadence is the
single `cron:` value in that file.

**Gas per day.** A rebalance measured on a local node costs about **188k gas**: a 141k swap plus
a 46k exact approval. A cycle with nothing to do costs nothing, since it only reads. The worst
case is the cycle limit (4 trades) on every run:

| Cadence          | Runs/day | Worst case (4 trades/run) | At 1 gwei     | At 10 gwei   |
| ---------------- | -------- | ------------------------- | ------------- | ------------ |
| every 15 minutes | 96       | 72.2M gas                 | 0.072 ETH/day | 0.72 ETH/day |
| 4 times a day    | 4        | 3.0M gas                  | 0.003 ETH/day | 0.03 ETH/day |

In practice, most runs trade nothing: a pool is only traded once it is more than 0.5% off. A
pool that drifts out of the band once an hour costs about 4.5M gas/day at either cadence
(0.0045 ETH at 1 gwei). Each run is also capped at `maxNativeSpendPerCycle` (0.01 ETH).

## Known limitations

- **Shallow WETH pools.** Only the wrapped-native side of a pool costs real (faucet) money, so
  WETH/USDC, WETH/AETH and LINK/WETH are seeded with 0.02 ETH per side, about $60. Their prices
  are right, but a $100 trade moves them by more than 5%. The app says so, and blocks trades with
  more than 15% impact unless you turn on expert mode. Token/token pools are deep ($0.5–1M per
  side).
- **Sparse chart history.** Charts show only real swaps since the deploy: on-chain timestamps
  can't be backdated, and nothing is fabricated or interpolated. Every chart states how many
  points it has and over what window. Nothing is annualised until there's a day of data.
- **Prices come from the pools, not an oracle.** USD values are only as meaningful as the
  testnet pools. Native USD prices for POL, BNB and AVAX are fixed fictions. The price keeper
  (above) pulls the pools toward Chainlink prices, but only within its 0.5% band and its limits.
- **Limit orders are deferred.** They need an on-chain order book and a keeper to fill orders,
  which haven't been built. There is no `/limit` page rather than a page that does nothing.
- **No bridge.** A real bridge needs a relayer we don't run, and a mock one would be a fake
  feature.
- **No audit.** The contracts are well tested (165 contract tests, fuzzing, 100% line coverage
  on core/periphery), but tests are not an audit. Testnet use only.
- **Farm APR is approximate.** It assumes the configured block time, and on Arbitrum it uses L1
  blocks. A dust-sized stake gives an absurd APR, so it's shown as a bound. When the farm's
  balance runs out, harvests pay what's left and the rest is forfeited. The app warns as the
  runway shrinks.
- **Only Sepolia is deployed.** The other six testnets need faucet funds first. A production
  build shows only the deployed chains.

## Contributing and tests

```bash
pnpm build        # compile contracts (+ typechain) and build the web app
pnpm test         # contracts (mocha) + web unit (vitest/jsdom) + web integration (real hardhat node)
pnpm lint         # ESLint (typescript-eslint strict, react-hooks)
pnpm typecheck    # tsc strict across the workspace
pnpm format       # Prettier (run from the repo root)
```

CI (`.github/workflows/ci.yml`) runs build, typecheck, lint, the format check and every test on
each push and pull request. The **web integration tests** start their own Hardhat node on :8546
and run the real deploy. Swaps, liquidity, farms, the faucet and the portfolio then run against
real contracts, with only the wallet popup mocked.

**Browser checks.** These use Playwright Chromium against `pnpm dev:local`. Run
`pnpm web exec playwright install chromium` once first.

| Script (in `apps/web/scripts/`) | Checks                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `screenshots.mjs`               | Every page at 1440/390 px, horizontal overflow, console errors; also writes the og:image                 |
| `a11y-check.mjs`                | axe-core (WCAG 2.2 AA) on every page and open modal, connected and not                                   |
| `keyboard-check.mjs`            | Swap, add liquidity and stake done keyboard-only: reachability, visible focus, modal trap, announcements |
| `edge-check.mjs`                | RPC down, wallet on an undeployed chain, wallet locked, empty farm, zero balances, first visit           |
| `motion-check.mjs`              | Canvas animation, reduced motion, "Reduce effects", fps per page                                         |
| `quote-timing.mjs`              | Time from typing to an on-screen quote, with the RPC calls it took                                       |
| `load-check.mjs`                | Production build under a throttled phone profile: JS before usable, empty frames per route               |

Before a PR, read the rules in [`CLAUDE.md`](CLAUDE.md). In particular:

- Chain data lives only in `config/chains.ts`.
- Every contract write goes through `simulateAndSend` + `useTxRunner`.
- Every new revert reason gets a sentence in `lib/swap/errors.ts`.
- Animate only transform and opacity.

## License

[MIT](LICENSE)
