import { describe, expect, it } from "vitest";
import { buildWrapCall } from "./wrap";

describe("wrap calls", () => {
  it("wrap = deposit() with value, unwrap = withdraw(amount)", () => {
    expect(buildWrapCall("wrap", 5n)).toEqual({ functionName: "deposit", args: [], value: 5n });
    expect(buildWrapCall("unwrap", 5n)).toEqual({ functionName: "withdraw", args: [5n] });
    expect(() => buildWrapCall("wrap", 0n)).toThrow();
  });
});
