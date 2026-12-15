import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JsonlSessionStore } from "./session-store.js";

describe("JsonlSessionStore delete and compact", () => {
  it("supports conversation tombstones on replay and compacts JSONL cleanly", () => {
    const dir = mkdtempSync(join(tmpdir(), "pcb-eco-store-"));
    const logPath = join(dir, "sessions.jsonl");
    try {
      const store = new JsonlSessionStore(logPath);
      store.append("conversation_upsert", "conv_1", { conversation_id: "conv_1", title: "Keep" });
      store.append("conversation_upsert", "conv_2", { conversation_id: "conv_2", title: "DeleteMe" });
      store.append("run_upsert", "run_2", {
        run_id: "run_2",
        conversation_id: "conv_2",
        artifactIds: ["art_2"],
      });
      store.append("artifact_upsert", "art_2", { artifact_id: "art_2", run_id: "run_2" });
      store.append("conversation_delete", "conv_2", { deletedAt: "2026-12-15T00:00:00Z" });

      const replayed = store.replay<{ conversation_id: string }, { conversation_id: string; artifactIds?: string[] }, { run_id?: string }>();
      expect(replayed.conversations.has("conv_1")).toBe(true);
      expect(replayed.conversations.has("conv_2")).toBe(false);
      expect(replayed.runs.has("run_2")).toBe(false);
      expect(replayed.artifacts.has("art_2")).toBe(false);

      store.compact(replayed.conversations, replayed.runs, replayed.artifacts);
      const compactedLines = readFileSync(logPath, "utf8").trim().split("\n");
      expect(compactedLines).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
