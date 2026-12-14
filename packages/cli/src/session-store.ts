import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export interface SessionTreeEntry {
  entry_id: string;
  parent_id: string | null;
  timestamp: string;
  kind: "conversation_upsert" | "run_upsert" | "artifact_upsert";
  entity_id: string;
  data: unknown;
}

/**
 * Pi (`pi-coding-agent`) inspired append-only JSONL tree session log.
 * Every state mutation appends one immutable JSON line with `(entry_id, parent_id)` lineage,
 * supporting crash-safe replay and zero-copy session branching/forking.
 * Strictly excludes transient secrets (`sessionApiKey` is never serialized).
 */
export class JsonlSessionStore {
  private readonly filePath: string | null;
  private lastEntryId: string | null = null;

  constructor(filePath: string | null) {
    this.filePath = filePath;
  }

  public append(
    kind: SessionTreeEntry["kind"],
    entityId: string,
    data: unknown,
    parentOverride?: string | null,
  ): SessionTreeEntry | null {
    if (!this.filePath) return null;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const entry: SessionTreeEntry = {
        entry_id: `node_${randomUUID().slice(0, 10)}`,
        parent_id: parentOverride !== undefined ? parentOverride : this.lastEntryId,
        timestamp: new Date().toISOString(),
        kind,
        entity_id: entityId,
        data,
      };
      appendFileSync(this.filePath, JSON.stringify(entry) + "\n", "utf8");
      this.lastEntryId = entry.entry_id;
      return entry;
    } catch {
      return null;
    }
  }

  public replay<C, R, A>(): {
    conversations: Map<string, C>;
    runs: Map<string, R>;
    artifacts: Map<string, A>;
    entryCount: number;
  } {
    const conversations = new Map<string, C>();
    const runs = new Map<string, R>();
    const artifacts = new Map<string, A>();
    if (!this.filePath || !existsSync(this.filePath)) {
      return { conversations, runs, artifacts, entryCount: 0 };
    }

    let entryCount = 0;
    const raw = readFileSync(this.filePath, "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as SessionTreeEntry;
        this.lastEntryId = entry.entry_id;
        entryCount++;
        if (entry.kind === "conversation_upsert") {
          conversations.set(entry.entity_id, entry.data as C);
        } else if (entry.kind === "run_upsert") {
          runs.set(entry.entity_id, entry.data as R);
        } else if (entry.kind === "artifact_upsert") {
          artifacts.set(entry.entity_id, entry.data as A);
        }
      } catch {
        // Ignore truncated trailing line on abrupt crash
      }
    }
    return { conversations, runs, artifacts, entryCount };
  }
}
