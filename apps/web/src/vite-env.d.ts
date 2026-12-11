/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WalletConnect Cloud project id. When unset, the WalletConnect connector is left out. */
  readonly VITE_WC_PROJECT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
