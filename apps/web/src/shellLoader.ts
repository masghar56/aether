/** The lazy web3 shell (wagmi, viem, query, router). main.tsx starts it before the first render. */
export const loadShell = () => import("./Shell");
