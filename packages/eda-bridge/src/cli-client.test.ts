import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LcedaCliClient } from "./cli-client.js";
import { DiskDeviceCache, isValidLcscPartId, searchJlcCatalog } from "./live-catalog-search.js";

describe("LcedaCliClient session mutex & live catalog cache", () => {
  it("serializes concurrent operations sharing the same session key", async () => {
    const clientA = new LcedaCliClient("/tmp/fake-lceda-cli");
    const clientB = new LcedaCliClient("/tmp/fake-lceda-cli");
    const order: string[] = [];

    const p1 = clientA.withSessionLock("sess-1", async () => {
      order.push("start-1");
      await new Promise((r) => setTimeout(r, 25));
      order.push("end-1");
      return 1;
    });
    const p2 = clientB.withSessionLock("sess-1", async () => {
      order.push("start-2");
      order.push("end-2");
      return 2;
    });

    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([1, 2]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  it("rejects community pseudo C99xxxxxxx IDs and persists valid parts to disk cache", async () => {
    expect(isValidLcscPartId("C17414")).toBe(true);
    expect(isValidLcscPartId("C9900018477")).toBe(false);

    const dir = mkdtempSync(join(tmpdir(), "pcb-eco-cache-"));
    const cacheFile = join(dir, "cache.json");
    try {
      const cache = new DiskDeviceCache(cacheFile);
      cache.putMany([
        {
          lcscId: "C20917",
          name: "AO3400A_C20917",
          partClass: "Basic Part",
          footprint: "SOT-23",
          description: "MOSFET 30V 5.7A N-CH",
          source: "live-jlc",
        },
        {
          lcscId: "C9900095206",
          name: "FAKE_COMMUNITY",
          partClass: "Extended Part",
          source: "live-jlc",
        },
      ]);

      const res = await searchJlcCatalog({
        query: "AO3400A",
        live: false,
        cachePath: cacheFile,
      });
      expect(res.items.some((i) => i.lcscId === "C20917")).toBe(true);
      expect(res.items.some((i) => i.lcscId === "C9900095206")).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
