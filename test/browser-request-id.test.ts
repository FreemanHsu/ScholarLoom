import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserRequestId } from "../src/web/browser-request-id.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe("browser request IDs", () => {
  it.each(["secure", "LAN HTTP"])("creates distinct UUID v4 IDs in a %s context", (context) => {
    if (context === "LAN HTTP") {
      // HTTP browsers expose getRandomValues, but not randomUUID.
      vi.stubGlobal("crypto", { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) });
    }
    const ids = Array.from({ length: 256 }, () => createBrowserRequestId());
    expect(ids.every((id) => uuidPattern.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("fails explicitly when no cryptographic random source is available", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => createBrowserRequestId()).toThrow("secure-random-generator-unavailable");
  });
});
