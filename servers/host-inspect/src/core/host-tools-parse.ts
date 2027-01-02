import { z } from "zod";

import { type HostIdentity, hostIdentity, type TargetConfig } from "./config-types.ts";

export const HOST_TOOLS_MARKER = "===HOST_TOOLS===";

const REPORT_PATTERN = new RegExp(
  `^${HOST_TOOLS_MARKER} (?<state>missing|unreadable|present)\\r?$(?<content>[\\s\\S]*)`,
  "m",
);

export const HostToolSchema = z.object({
  command: z.string().min(1),
  purpose: z.string().min(1),
  useWhen: z.array(z.string().min(1)),
});

const ManifestSchema = z.object({
  schema_version: z.string().regex(/^1\.\d+$/, 'expected a supported version ("1.x")'),
  tools: z.array(HostToolSchema),
});

type HostTool = z.infer<typeof HostToolSchema>;

type HostToolsOutcome =
  | { readonly online: false; readonly error: string; readonly tools: readonly [] }
  | { readonly online: true; readonly present: false; readonly tools: readonly [] }
  | {
      readonly online: true;
      readonly present: true;
      readonly error: string;
      readonly tools: readonly [];
    }
  | {
      readonly online: true;
      readonly present: true;
      readonly schemaVersion: string;
      readonly tools: readonly HostTool[];
    };

export type HostToolsResult = HostIdentity & { readonly durationMs: number } & HostToolsOutcome;

export function offlineHostTools(
  target: TargetConfig,
  durationMs: number,
  error: string,
): HostToolsResult {
  return { ...hostIdentity(target), online: false, durationMs, error, tools: [] };
}

function rejectedManifest(error: string): HostToolsOutcome {
  return { online: true, present: true, error, tools: [] };
}

function parseManifest(contentBase64: string): HostToolsOutcome {
  let decoded: unknown;
  try {
    const bytes = Uint8Array.from(atob(contentBase64), (char) => char.charCodeAt(0));
    decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return rejectedManifest(`Host tool manifest is not valid UTF-8 JSON: ${reason}`);
  }
  const parsed = ManifestSchema.safeParse(decoded);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join(".") || "(root)";
    return rejectedManifest(
      `Host tool manifest does not match its schema at ${field}: ${issue?.message ?? "invalid"}`,
    );
  }
  return {
    online: true,
    present: true,
    schemaVersion: parsed.data.schema_version,
    tools: parsed.data.tools,
  };
}

export function parseHostTools(
  target: TargetConfig,
  stdout: string,
  durationMs: number,
): HostToolsResult {
  const report = REPORT_PATTERN.exec(stdout)?.groups;
  if (report === undefined) {
    return offlineHostTools(target, durationMs, "Host tool probe returned no report.");
  }
  const base = { ...hostIdentity(target), durationMs };
  if (report.state === "missing") {
    return { ...base, online: true, present: false, tools: [] };
  }
  if (report.state === "unreadable") {
    return { ...base, ...rejectedManifest("Host tool manifest exists but cannot be read.") };
  }
  return { ...base, ...parseManifest(report.content ?? "") };
}
