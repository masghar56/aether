import path from "node:path";
import * as dotenv from "dotenv";
import "@nomicfoundation/hardhat-toolbox";
import type { HardhatUserConfig, NetworkUserConfig } from "hardhat/types";
import { CHAINS, type ChainKey, resolveRpcUrl } from "./config/chains";

// Root .env is shared by the whole monorepo.
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const PRIVATE_KEY = process.env.PRIVATE_KEY?.trim();
const accounts = PRIVATE_KEY
  ? [PRIVATE_KEY.startsWith("0x") ? PRIVATE_KEY : `0x${PRIVATE_KEY}`]
  : [];

const networks = Object.fromEntries(
  (Object.keys(CHAINS) as ChainKey[]).map((key) => {
    const chain = CHAINS[key];
    const network: NetworkUserConfig = {
      url: resolveRpcUrl(chain, process.env),
      chainId: chain.id,
      accounts,
    };
    return [key, network];
  }),
) as Record<ChainKey, NetworkUserConfig>;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris", // widest compatibility across all 7 testnets
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: { chainId: 31337 },
    // `hardhat node`. LOCALHOST_RPC_URL lets the web integration tests use their own node/port.
    localhost: { url: process.env.LOCALHOST_RPC_URL || "http://127.0.0.1:8545" },
    ...networks,
  },
  // Explorer verification (scripts/verify.ts). hardhat-verify switches modes on the *shape* of
  // apiKey: a string selects the Etherscan V2 multichain API; an object selects per-explorer
  // endpoints. Fuji isn't on Etherscan, so on that network we use the object form, pointing at
  // Routescan (SnowTrace's backend), which accepts any placeholder key.
  etherscan: {
    apiKey:
      process.env.HARDHAT_NETWORK === "avalancheFuji"
        ? { avalancheFuji: process.env.SNOWTRACE_API_KEY || "verifyContract" }
        : (process.env.ETHERSCAN_API_KEY ?? ""),
    customChains: [
      {
        // Not in hardhat-verify 2.1's built-in list.
        network: "optimismSepolia",
        chainId: CHAINS.optimismSepolia.id,
        urls: {
          apiURL: "https://api.etherscan.io/v2/api",
          browserURL: CHAINS.optimismSepolia.explorer.url,
        },
      },
      {
        network: "avalancheFuji",
        chainId: CHAINS.avalancheFuji.id,
        urls: {
          apiURL: `https://api.routescan.io/v2/network/testnet/evm/${CHAINS.avalancheFuji.id}/etherscan`,
          browserURL: CHAINS.avalancheFuji.explorer.url,
        },
      },
    ],
  },
  sourcify: { enabled: false },
  // `pnpm contracts test:gas` (REPORT_GAS=true) prints a per-method gas table; mocks are excluded.
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    excludeContracts: [
      "MockERC20",
      "AetherLibraryHarness",
      "FlashBorrower",
      "ReentrantCallee",
      "EtherRejecter",
      "LibrariesHarness",
      "ReturnsFalseToken",
      "NoReturnToken",
    ],
    reportPureAndViewMethods: false,
    darkMode: false,
    noColors: true,
  },
  typechain: {
    outDir: "typechain-types",
    target: "ethers-v6",
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
