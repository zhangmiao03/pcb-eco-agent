import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export interface SessionTreeEntry {
  entry_id: string;
  parent_id: string | null;
  timestamp: string;
  kind: "conversation_upsert" | "conversation_delete" | "run_upsert" | "artifact_upsert";
  entity_id: string;
  data: unknown;
}

/**
 * Pi (`pi-coding-agent`) inspired append-only JSONL tree session log.
 * Every state mutation appends one immutable JSON line with `(entry_id, parent_id)` lineage,
 * supporting crash-safe replay, zero-copy session branching/forking, and tombstone compaction.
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

  public compact<C, R extends { conversation_id?: string }, A extends { run_id?: string }>(
    conversations: Iterable<[string, C]>,
    runs: Iterable<[string, R]>,
    artifacts: Iterable<[string, A]>,
  ): boolean {
    if (!this.filePath) return false;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const lines: string[] = [];
      let prevId: string | null = null;
      const pushLine = (kind: SessionTreeEntry["kind"], entityId: string, data: unknown) => {
        const entry: SessionTreeEntry = {
          entry_id: `node_${randomUUID().slice(0, 10)}`,
          parent_id: prevId,
          timestamp: new Date().toISOString(),
          kind,
          entity_id: entityId,
          data,
        };
        prevId = entry.entry_id;
        lines.push(JSON.stringify(entry));
      };

      for (const [id, c] of conversations) pushLine("conversation_upsert", id, c);
      for (const [id, r] of runs) pushLine("run_upsert", id, r);
      for (const [id, a] of artifacts) pushLine("artifact_upsert", id, a);

      this.lastEntryId = prevId;
      const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, lines.length > 0 ? lines.join("\n") + "\n" : "", "utf8");
      renameSync(tmp, this.filePath);
      return true;
    } catch {
      return false;
    }
  }

  public replay<
    C,
    R extends { conversation_id?: string; artifactIds?: string[] },
    A extends { run_id?: string },
  >(): {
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
        } else if (entry.kind === "conversation_delete") {
          conversations.delete(entry.entity_id);
          const removedRunIds = new Set<string>();
          for (const [rid, run] of runs) {
            if (run?.conversation_id === entry.entity_id) {
              removedRunIds.add(rid);
              runs.delete(rid);
              for (const aid of run.artifactIds ?? []) artifacts.delete(aid);
            }
          }
          for (const [aid, art] of artifacts) {
            if (art?.run_id && removedRunIds.has(art.run_id)) {
              artifacts.delete(aid);
            }
          }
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
