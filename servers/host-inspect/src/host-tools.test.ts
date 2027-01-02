import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";

import type { TargetConfig } from "./core/config-types.ts";
import { type ExecPort, type ExecResult, nodeExecPort } from "./node/exec.ts";
import { probeHostTools } from "./node/probe-host-tools.ts";

interface RecordedCall {
  readonly file: string;
  readonly args: readonly string[];
}

function mockExec(handler: () => ExecResult): {
  readonly port: ExecPort;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  return {
    calls,
    port: {
      async execFile(file, args) {
        calls.push({ file, args });
        return handler();
      },
    },
  };
}

const okResult = (stdout: string): ExecResult => ({
  stdout,
  stderr: "",
  exitCode: 0,
  timedOut: false,
});

function decodePowerShell(call: RecordedCall | undefined): string {
  const encoded = /-EncodedCommand ([A-Za-z0-9+/=]+)/.exec(call?.args.at(-1) ?? "")?.[1];
  assert.ok(encoded !== undefined);
  return Buffer.from(encoded, "base64").toString("utf16le");
}

const execWithEnv = (env: Readonly<Record<string, string>>): ExecPort => ({
  execFile: (file, args, options) => nodeExecPort.execFile(file, args, { ...options, env }),
});

describe("probeHostTools", () => {
  const MANIFEST = {
    schema_version: "1.0",
    tools: [
      { command: "host-gate", purpose: "Limits heavy jobs — one at a time.", useWhen: ["Builds"] },
    ],
  };
  const LINUX_SSH_TARGET: TargetConfig = {
    name: "dev-laptop-linux",
    transport: "ssh",
    sshHost: "dev-laptop-linux",
    sshCommand: "/usr/bin/ssh",
    os: "linux",
    worktreeRoots: [],
    timeoutMs: 5000,
  };
  const WINDOWS_SSH_TARGET: TargetConfig = {
    ...LINUX_SSH_TARGET,
    name: "dev-laptop-win",
    sshHost: "dev-laptop-win",
    os: "windows",
  };
  const LOCAL_TARGET: TargetConfig = {
    name: "local",
    transport: "local",
    sshCommand: "ssh",
    os: process.platform === "darwin" ? "darwin" : "linux",
    worktreeRoots: [],
    timeoutMs: 20_000,
  };
  const toBase64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

  function tempHome(t: TestContext) {
    const home = mkdtempSync(join(os.tmpdir(), "host-tools-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const writeManifest = (configDir: string, text: string) => {
      mkdirSync(join(home, configDir, "agents"), { recursive: true });
      writeFileSync(join(home, configDir, "agents", "host-tools.json"), text);
    };
    return { home, writeManifest };
  }

  it("reads the manifest of a local POSIX host from XDG_CONFIG_HOME, else ~/.config", async (t) => {
    if (process.platform === "win32") {
      t.skip("needs a POSIX shell");
      return;
    }
    const { home, writeManifest } = tempHome(t);
    const probe = (xdgConfigHome: string) =>
      probeHostTools(LOCAL_TARGET, {
        exec: execWithEnv({ HOME: home, XDG_CONFIG_HOME: xdgConfigHome }),
      });

    const missing = await probe("");
    assert.partialDeepStrictEqual(missing, { online: true, present: false });
    assert.deepEqual(missing.tools, []);

    writeManifest(".config", `\uFEFF${JSON.stringify(MANIFEST)}`);
    assert.partialDeepStrictEqual(await probe(""), {
      present: true,
      schemaVersion: "1.0",
      tools: MANIFEST.tools,
    });

    writeManifest("xdg dir", JSON.stringify({ schema_version: "1.1", tools: [] }));
    assert.partialDeepStrictEqual(await probe(join(home, "xdg dir")), {
      present: true,
      schemaVersion: "1.1",
    });

    mkdirSync(join(home, "odd", "agents", "host-tools.json"), { recursive: true });
    assert.partialDeepStrictEqual(await probe(join(home, "odd")), {
      online: true,
      present: true,
      error: "Host tool manifest exists but cannot be read.",
    });
  });

  it("runs the Windows script against USERPROFILE", async (t) => {
    const pwshCheck = await nodeExecPort.execFile("pwsh", ["-NoProfile", "-Command", "1"], {
      timeoutMs: 20_000,
    });
    if (pwshCheck.exitCode !== 0) {
      t.skip("needs pwsh");
      return;
    }
    const { home, writeManifest } = tempHome(t);
    const env = execWithEnv({ USERPROFILE: home });
    const exec: ExecPort = {
      execFile: (_file, args, options) => env.execFile("pwsh", args, options),
    };
    const target: TargetConfig = { ...LOCAL_TARGET, transport: "wsl-interop", os: "windows" };

    const missing = await probeHostTools(target, { exec });
    assert.partialDeepStrictEqual(missing, { online: true, present: false });

    writeManifest(".config", JSON.stringify(MANIFEST));
    assert.partialDeepStrictEqual(await probeHostTools(target, { exec }), {
      online: true,
      present: true,
      tools: MANIFEST.tools,
    });
  });

  it("sends the POSIX script over SSH and the PowerShell script to Windows targets", async () => {
    const posix = mockExec(() => okResult("===HOST_TOOLS=== missing\n"));
    await probeHostTools(LINUX_SSH_TARGET, { exec: posix.port });
    assert.equal(posix.calls[0]?.file, "/usr/bin/ssh");
    const command = posix.calls[0]?.args.at(-1) ?? "";
    assert.ok(command.startsWith("sh -c "));
    assert.ok(command.includes("$XDG_CONFIG_HOME"));
    assert.ok(command.includes("/agents/host-tools.json"));

    const windows = mockExec(() => okResult("===HOST_TOOLS=== missing\r\n"));
    await probeHostTools(WINDOWS_SSH_TARGET, { exec: windows.port });
    const script = decodePowerShell(windows.calls[0]);
    assert.ok(script.includes("$env:USERPROFILE"));
    assert.ok(script.includes(".config\\agents\\host-tools.json"));
  });

  it("ignores text printed before the report and CRLF line ends", async () => {
    const content = toBase64(JSON.stringify(MANIFEST)).replace(/.{76}/g, "$&\r\n");
    const { port } = mockExec(() =>
      okResult(`Welcome!\r\n===HOST_TOOLS=== present\r\n${content}\r\n`),
    );
    assert.partialDeepStrictEqual(await probeHostTools(LINUX_SSH_TARGET, { exec: port }), {
      present: true,
      tools: MANIFEST.tools,
    });
  });

  it("reports a malformed or invalid manifest without tools and stays online", async () => {
    const [tool] = MANIFEST.tools;
    const cases: readonly (readonly [string, RegExp])[] = [
      ["", /not valid UTF-8 JSON/],
      ["{ nope", /not valid UTF-8 JSON/],
      ["[]", /schema at \(root\)/],
      [JSON.stringify({ tools: [] }), /schema at schema_version/],
      [JSON.stringify({ ...MANIFEST, schema_version: "2.0" }), /schema_version.*"1\.x"/],
      [JSON.stringify({ schema_version: "1.0" }), /schema at tools/],
      [JSON.stringify({ ...MANIFEST, tools: [{ ...tool, command: "" }] }), /tools\.0\.command/],
      [
        JSON.stringify({ ...MANIFEST, tools: [tool, { ...tool, purpose: 1 }] }),
        /tools\.1\.purpose/,
      ],
      [JSON.stringify({ ...MANIFEST, tools: [{ ...tool, useWhen: "x" }] }), /tools\.0\.useWhen/],
    ];
    for (const [text, expected] of cases) {
      const { port } = mockExec(() => okResult(`===HOST_TOOLS=== present\n${toBase64(text)}\n`));
      const result = await probeHostTools(LINUX_SSH_TARGET, { exec: port });
      assert.partialDeepStrictEqual(result, { online: true, present: true });
      assert.deepEqual(result.tools, []);
      assert.match("error" in result ? result.error : "", expected, text);
    }
  });

  it("fails soft without claiming presence when the probe cannot run", async () => {
    const failures: readonly (readonly [() => ExecResult, RegExp])[] = [
      [() => ({ stdout: "", stderr: "refused", exitCode: 255, timedOut: false }), /refused/],
      [() => okResult("no marker"), /returned no report/],
      [
        () => {
          throw new Error("spawn failed");
        },
        /spawn failed/,
      ],
    ];
    for (const [handler, expected] of failures) {
      const result = await probeHostTools(LINUX_SSH_TARGET, { exec: mockExec(handler).port });
      assert.equal(result.online, false);
      assert.equal(Object.hasOwn(result, "present"), false);
      assert.deepEqual(result.tools, []);
      assert.match("error" in result ? result.error : "", expected);
    }
  });
});
