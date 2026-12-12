// @ts-check
/**
 * Test wallet for the Playwright scripts: an EIP-1193 provider (announced via EIP-6963 and set
 * as window.ethereum) that forwards every request to a local hardhat node, which signs with its
 * unlocked dev accounts. Local chain only; never point it at a real network.
 */

/** Hardhat dev account #0 (a public, well-known key: testnet/local only). */
export const DEV_ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
export const LOCAL_RPC = "http://127.0.0.1:8545";

/** Runs in the page before any app code: a minimal EIP-1193 wallet over the node's RPC. */
export function injectWallet({ rpc, account, chainId = "0x7a69" }) {
  let id = 0;
  // Mutable like a real wallet: the chain can be switched and the wallet locked.
  let chain = chainId;
  let accounts = [account];
  const listeners = {};
  const send = async (method, params) => {
    const r = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }),
    });
    const body = await r.json();
    if (body.error) {
      const e = new Error(body.error.message);
      Object.assign(e, { code: body.error.code, data: body.error.data });
      throw e;
    }
    return body.result;
  };
  const provider = {
    isMetaMask: false,
    request: async ({ method, params }) => {
      switch (method) {
        case "eth_requestAccounts":
          accounts = [account];
          return accounts;
        case "eth_accounts":
          return accounts;
        case "eth_chainId":
          return chain;
        case "wallet_switchEthereumChain":
          // Only the local node exists behind this wallet.
          if (params?.[0]?.chainId !== "0x7a69") {
            const e = new Error("Unrecognized chain");
            Object.assign(e, { code: 4902 });
            throw e;
          }
          chain = "0x7a69";
          provider._emit("chainChanged", chain);
          return null;
        case "wallet_addEthereumChain":
        case "wallet_watchAsset":
          return null;
        case "wallet_requestPermissions":
        case "wallet_getPermissions":
          return [{ parentCapability: "eth_accounts" }];
        default:
          return send(method, params);
      }
    },
    /** Lets a script emit wallet events. */
    _emit: (ev, ...a) => (listeners[ev] ?? []).forEach((f) => f(...a)),
    /** What MetaMask does when it locks: no accounts, accountsChanged []. */
    _lock: () => {
      accounts = [];
      provider._emit("accountsChanged", []);
    },
    on: (ev, fn) => ((listeners[ev] ??= []).push(fn), provider),
    removeListener: (ev, fn) => {
      listeners[ev] = (listeners[ev] ?? []).filter((f) => f !== fn);
      return provider;
    },
  };
  // @ts-expect-error test wallet
  window.ethereum = provider;
  const info = {
    uuid: "00000000-0000-4000-8000-000000000001",
    name: "Aether Test Wallet",
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E",
    rdns: "dev.aether.test",
  };
  const announce = () =>
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }),
    );
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

/** Connects the injected test wallet once (wagmi persists the connection in localStorage). */
export async function connectTestWallet(page, base) {
  await page.goto(`${base}/swap`);
  const connect = page.getByRole("button", { name: /connect wallet/i }).first();
  if (await connect.isVisible().catch(() => false)) {
    await connect.click();
    await page.getByRole("button", { name: /Aether Test Wallet/ }).click();
    await page.waitForTimeout(800);
  }
}
