/** Turns wallet/viem errors into one short sentence. User rejections are not errors. */
export function isUserRejection(error: unknown): boolean {
  let e: unknown = error;
  for (let depth = 0; depth < 5 && e && typeof e === "object"; depth++) {
    const o = e as { code?: unknown; name?: unknown; cause?: unknown };
    if (o.code === 4001 || o.name === "UserRejectedRequestError") return true;
    e = o.cause;
  }
  return false;
}

export function walletErrorMessage(error: unknown): string {
  if (isUserRejection(error)) return "Request rejected in the wallet.";
  if (error && typeof error === "object") {
    const o = error as { shortMessage?: unknown; message?: unknown };
    if (typeof o.shortMessage === "string") return o.shortMessage;
    if (typeof o.message === "string") return o.message.split("\n")[0] ?? "Unknown error";
  }
  return "Something went wrong.";
}
