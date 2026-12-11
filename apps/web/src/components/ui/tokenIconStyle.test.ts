import { describe, expect, it } from "vitest";
import { tokenIconStyle } from "./tokenIconStyle";

describe("tokenIconStyle", () => {
  it("is deterministic and distinguishes symbols", () => {
    expect(tokenIconStyle("USDC")).toEqual(tokenIconStyle("usdc"));
    expect(tokenIconStyle("USDC").from).not.toBe(tokenIconStyle("USDT").from);
  });
  it("derives a short glyph, dropping the W of wrapped tokens", () => {
    expect(tokenIconStyle("WETH").glyph).toBe("ETH");
    expect(tokenIconStyle("WBTC").glyph).toBe("BTC");
    expect(tokenIconStyle("DAI").glyph).toBe("DAI");
    expect(tokenIconStyle("LINK").glyph).toBe("LIN");
    expect(tokenIconStyle("$$").glyph).toBe("?");
  });
});
