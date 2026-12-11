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
      url: resolveRpcUrl(chain),
      chainId: chain.id,
      accounts,
    };
    return [key, network];
  }),
) as Record<ChainKey, NetworkUserConfig>;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris", // widest compatibility across all 7 testnets
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: { chainId: 31337 },
    ...networks,
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY ?? "",
  },
  sourcify: { enabled: false },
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
