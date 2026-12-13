declare module "vitest" {
  export interface ProvidedContext {
    deploymentJson: string;
    rpcUrl: string;
    mockAbi: string;
    mockBytecode: string;
  }
}

export {};
