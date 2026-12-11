// Values the integration globalSetup hands to the tests (vitest provide/inject).
declare module "vitest" {
  export interface ProvidedContext {
    /** JSON of deployments/31337.json from the fresh local deploy. */
    deploymentJson: string;
    rpcUrl: string;
  }
}

export {};
