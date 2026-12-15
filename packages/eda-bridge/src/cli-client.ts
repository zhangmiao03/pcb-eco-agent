import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface EdaCliEnvelope<T = unknown> {
  ok: boolean;
  value?: T;
  error?: { code?: string; message?: string; cause?: unknown };
  logs?: unknown[];
  durationMs?: number;
}

export interface EdaDoctorInfo {
  endpoint: string;
  connected: boolean;
  bridgeVersion: string | null;
  versionMatch: boolean;
  resultChannel: boolean | null;
}

export interface EdaSessionInfo {
  sessionId: string;
  renderId?: number;
  origin: "cli" | "user" | string;
  headless?: boolean;
  path?: string | null;
  title?: string;
}

export function detectLcedaExecutable(explicitPath?: string): string {
  if (explicitPath && existsSync(explicitPath)) return explicitPath;
  if (process.env.LCEDA_PRO_CLI && existsSync(process.env.LCEDA_PRO_CLI)) {
    return process.env.LCEDA_PRO_CLI;
  }
  const macCandidates = [
    "/Applications/嘉立创EDA(专业版).app/Contents/MacOS/LCEDA-Pro",
    "/Applications/EasyEDA Pro.app/Contents/MacOS/easyeda-pro",
  ];
  for (const p of macCandidates) {
    if (existsSync(p)) return p;
  }
  return "lceda-pro";
}

export class LcedaCliClient {
  private static readonly sharedLocks = new Map<string, Promise<unknown>>();
  readonly executable: string;

  constructor(executable?: string) {
    this.executable = detectLcedaExecutable(executable);
  }

  /**
   * Serialize concurrent CLI calls targeting the same JLCEDA session key
   * across all LcedaCliClient instances in this process.
   */
  withSessionLock<T>(sessionKey: string, fn: () => Promise<T>): Promise<T> {
    const mapKey = `${this.executable}::${sessionKey}`;
    const prev = LcedaCliClient.sharedLocks.get(mapKey) ?? Promise.resolve();
    const next = prev.then(
      () => fn(),
      () => fn(),
    );
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    LcedaCliClient.sharedLocks.set(mapKey, tail);
    tail.finally(() => {
      if (LcedaCliClient.sharedLocks.get(mapKey) === tail) {
        LcedaCliClient.sharedLocks.delete(mapKey);
      }
    });
    return next;
  }

  async runJson<T = unknown>(args: string[], timeoutMs = 60_000): Promise<EdaCliEnvelope<T>> {
    try {
      const { stdout } = await execFileAsync(this.executable, args, {
        timeout: timeoutMs,
        maxBuffer: 20 * 1024 * 1024,
      });
      return JSON.parse(stdout.trim()) as EdaCliEnvelope<T>;
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      if (e?.stdout) {
        try {
          return JSON.parse(e.stdout.trim()) as EdaCliEnvelope<T>;
        } catch {
          // fall through
        }
      }
      throw err;
    }
  }

  async doctor(): Promise<EdaCliEnvelope<EdaDoctorInfo>> {
    return this.runJson<EdaDoctorInfo>(["doctor"]);
  }

  async modeQuery(): Promise<EdaCliEnvelope<{ mode: "ONLINE" | "OFFLINE" | "HALF_OFFLINE" }>> {
    return this.runJson(["mode", "query"]);
  }

  async sessionList(): Promise<EdaCliEnvelope<EdaSessionInfo[]>> {
    return this.runJson<EdaSessionInfo[]>(["session", "list"]);
  }

  async open(options: { path?: string; headless?: boolean } = {}): Promise<EdaCliEnvelope<EdaSessionInfo>> {
    const args = ["open"];
    if (options.path) args.push("--path", options.path.replaceAll("\\", "/"));
    if (options.headless !== undefined) args.push("--headless", String(options.headless));
    return this.runJson<EdaSessionInfo>(args);
  }

  async sessionClose(sessionId: string, destroy = true): Promise<EdaCliEnvelope<unknown>> {
    const args = ["session", "close", "--session", sessionId];
    if (destroy) args.push("--destroy");
    return this.runJson(args);
  }

  async invoke<T = unknown>(options: {
    sessionId: string;
    code?: string;
    codeFile?: string;
    args?: Record<string, unknown>;
    timeoutMs?: number;
  }): Promise<EdaCliEnvelope<T>> {
    const cliArgs = ["invoke", "--session", options.sessionId];
    if (options.codeFile) {
      cliArgs.push("--code-file", options.codeFile.replaceAll("\\", "/"));
    } else if (options.code) {
      cliArgs.push("--code", options.code);
    } else {
      throw new Error("invoke requires either code or codeFile");
    }
    if (options.args) {
      cliArgs.push("--args", JSON.stringify(options.args));
    }
    if (options.timeoutMs) {
      cliArgs.push("--timeout", String(options.timeoutMs));
    }
    return this.withSessionLock(options.sessionId, () =>
      this.runJson<T>(cliArgs, (options.timeoutMs ?? 60_000) + 10_000),
    );
  }

  async formatValidate(filePath: string): Promise<EdaCliEnvelope<{ ok: boolean; summary?: unknown; problems?: unknown[] }>> {
    return this.runJson(["format", "validate", "--file", filePath.replaceAll("\\", "/")]);
  }
}
