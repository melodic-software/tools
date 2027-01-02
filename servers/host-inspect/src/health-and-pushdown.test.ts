import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { inflateRawSync } from "node:zlib";

import { runCli } from "./cli.ts";
import type { ResolvedHostInspectConfig, TargetConfig } from "./core/config-types.ts";
import {
  deduplicateDiskMounts,
  parseGpuLines,
  parsePsiContent,
  parseSwapKb,
} from "./core/health-parse.ts";
import { type ExecPort, type ExecResult, nodeExecPort } from "./node/exec.ts";
import { probeHostHealth } from "./node/probe-health.ts";
import { probeGitWorkspaces } from "./node/probe-workspaces.ts";

const okResult = (stdout: string): ExecResult => ({
  stdout,
  stderr: "",
  exitCode: 0,
  timedOut: false,
});

const LINUX_SSH_TARGET: TargetConfig = {
  name: "dev-linux",
  label: "Dev Linux",
  transport: "ssh",
  sshHost: "dev-linux",
  sshCommand: "/usr/bin/ssh",
  os: "linux",
  reposRoot: "/srv/repos",
  worktreeRoots: [],
  timeoutMs: 5000,
};

const WINDOWS_SSH_TARGET: TargetConfig = {
  name: "dev-win",
  label: "Dev Windows",
  transport: "ssh",
  sshHost: "dev-win",
  sshCommand: "/usr/bin/ssh",
  os: "windows",
  reposRoot: "X:\\repos",
  worktreeRoots: [],
  timeoutMs: 5000,
};

function decodePowerShell(remoteCmd: string): string {
  const encMatch = /-EncodedCommand ([A-Za-z0-9+/=]+)/.exec(remoteCmd);
  if (encMatch?.[1] !== undefined) {
    return Buffer.from(encMatch[1], "base64").toString("utf16le");
  }
  const compMatch = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(remoteCmd);
  assert.ok(compMatch?.[1] !== undefined);
  return inflateRawSync(Buffer.from(compMatch[1], "base64")).toString("utf8");
}

describe("extended host health telemetry", () => {
  it("parses Linux swap, PSI, deduplicated /tmp & /var/tmp mounts, and optional nvidia-smi GPU", async () => {
    const exec: ExecPort = {
      async execFile() {
        return okResult(
          [
            "HOSTNAME=melo-wsl",
            "UNAME=Linux 6.18.58.1-microsoft-standard-WSL2 x86_64",
            "UPTIME=3600.00 7200.00",
            "LOADAVG=1.50 1.25 1.00 2/400 1000",
            "CPUS=24",
            "MEM_TOTAL_KB=32768000",
            "MEM_AVAIL_KB=16384000",
            "SWAP_TOTAL_KB=8388608",
            "SWAP_FREE_KB=4194304",
            "PSI_CPU_SOME=12.34 8.56",
            "PSI_MEMORY_SOME=1.20 0.80",
            "PSI_MEMORY_FULL=0.40 0.20",
            "PSI_IO_SOME=5.10 3.25",
            "PSI_IO_FULL=2.05 1.10",
            "DISK_MOUNT=/|2096|104857600 52428800 52428800 50%",
            "DISK_MOUNT=/tmp|42|16777216 2097152 14680064 13%",
            "DISK_MOUNT=/var/tmp|2096|104857600 52428800 52428800 50%",
            "GPU=NVIDIA GeForce RTX 4090, 24564, 4096, 18",
          ].join("\n"),
        );
      },
    };

    const result = await probeHostHealth(LINUX_SSH_TARGET, { exec });
    assert.equal(result.online, true);
    assert.deepEqual(result.swap, { totalMb: 8192, freeMb: 4096, swapUsedPct: 50 });
    assert.deepEqual(result.psi, {
      cpu: { some: { avg10: 12.3, avg60: 8.6 } },
      memory: { some: { avg10: 1.2, avg60: 0.8 }, full: { avg10: 0.4, avg60: 0.2 } },
      io: { some: { avg10: 5.1, avg60: 3.3 }, full: { avg10: 2.1, avg60: 1.1 } },
    });
    assert.equal(result.disks?.length, 2);
    assert.equal(result.disks?.[0]?.mount, "/");
    assert.deepEqual(result.disks?.[0]?.sharedMounts, ["/var/tmp"]);
    assert.equal(result.disks?.[1]?.mount, "/tmp");
    assert.equal(result.disks?.[1]?.sharedMounts, undefined);
    assert.deepEqual(result.gpus, [
      {
        name: "NVIDIA GeForce RTX 4090",
        memoryTotalMb: 24564,
        memoryUsedMb: 4096,
        utilizationPercent: 18,
      },
    ]);
  });

  it("deduplicates /tmp and /var/tmp when both share root mount device ID", () => {
    const deduped = deduplicateDiskMounts([
      {
        mount: "/",
        deviceId: "2096",
        disk: { mount: "/", totalGb: 100, availableGb: 50, usedPercent: 50 },
      },
      {
        mount: "/tmp",
        deviceId: "2096",
        disk: { mount: "/tmp", totalGb: 100, availableGb: 50, usedPercent: 50 },
      },
      {
        mount: "/var/tmp",
        deviceId: "2096",
        disk: { mount: "/var/tmp", totalGb: 100, availableGb: 50, usedPercent: 50 },
      },
    ]);
    assert.equal(deduped.length, 1);
    assert.deepEqual(deduped[0]?.sharedMounts, ["/tmp", "/var/tmp"]);
  });

  it("parses raw /proc/pressure text, swap KB, and GPU CSV lines cleanly", () => {
    assert.deepEqual(
      parsePsiContent(
        "some avg10=5.10 avg60=2.34 avg300=1.00 total=999\nfull avg10=1.05 avg60=0.50 avg300=0.10 total=100\n",
      ),
      { some: { avg10: 5.1, avg60: 2.3 }, full: { avg10: 1.1, avg60: 0.5 } },
    );
    assert.deepEqual(parseSwapKb(0, 0), { totalMb: 0, freeMb: 0, swapUsedPct: 0 });
    assert.equal(parseGpuLines(["not-a-gpu-line"]), undefined);
  });

  it("flags D:-on-C: VHDX sharedBackingDrive in Windows health probe script and parser", async () => {
    const calls: string[] = [];
    const exec: ExecPort = {
      async execFile(_file, args) {
        calls.push(args.at(-1) ?? "");
        return okResult(
          JSON.stringify({
            hostname: "WIN-DEV",
            osCaption: "Microsoft Windows 11 Pro",
            osVersion: "10.0.26100",
            uptimeSeconds: 1000,
            cpuCount: 24,
            cpuLoadPercent: 10,
            memTotalMb: 65536,
            memAvailableMb: 40000,
            disks: [
              { mount: "C:", totalGb: 950, availableGb: 300, usedPercent: 68.4 },
              {
                mount: "D:",
                totalGb: 200,
                availableGb: 120,
                usedPercent: 40,
                sharedBackingDrive: "C:",
              },
            ],
            battery: null,
          }),
        );
      },
    };
    const res = await probeHostHealth(WINDOWS_SSH_TARGET, { exec });
    assert.equal(res.online, true);
    assert.equal(res.disks?.[1]?.mount, "D:");
    assert.equal(res.disks?.[1]?.sharedBackingDrive, "C:");

    const ps = decodePowerShell(calls[0] ?? "");
    assert.ok(ps.includes("File Backed Virtual"));
    assert.ok(ps.includes("sharedBackingDrive"));
  });
});

describe("workspace --repo-slug pushdown and --skip-local CLI flag", () => {
  it("skips git status on unrelated local repositories when repoSlug is provided", async () => {
    const root = mkdtempSync(join(os.tmpdir(), "host-inspect-pushdown-"));
    try {
      const env = {
        ...process.env,
        GIT_CONFIG_GLOBAL: join(root, "empty.gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
      };
      writeFileSync(join(root, "empty.gitconfig"), "", "utf8");
      const targetRepo = join(root, "repos/github.com/acme/target-repo");
      const otherRepo = join(root, "repos/github.com/acme/other-repo");
      const flatMatch = join(root, "worktrees/wt-match");
      const flatOther = join(root, "worktrees/wt-other");

      for (const [dir, url] of [
        [targetRepo, "https://github.com/acme/target-repo.git"],
        [otherRepo, "https://github.com/acme/other-repo.git"],
        [flatMatch, "https://github.com/acme/target-repo.git"],
        [flatOther, "https://github.com/acme/unrelated-repo.git"],
      ] as const) {
        execFileSync("git", ["init", "-q", "-b", "main", dir], { env });
        execFileSync("git", ["-C", dir, "remote", "add", "origin", url], { env });
      }

      const statusCalls: string[] = [];
      const recordingExec: ExecPort = {
        execFile(file, args, options) {
          if (file === "git" && args.includes("status")) {
            const cIdx = args.indexOf("-C");
            statusCalls.push(cIdx >= 0 ? (args[cIdx + 1] ?? "") : "");
          }
          return nodeExecPort.execFile(file, args, {
            ...options,
            env: {
              ...(options.env ?? {}),
              GIT_CONFIG_GLOBAL: join(root, "empty.gitconfig"),
              GIT_CONFIG_NOSYSTEM: "1",
            },
          });
        },
      };

      const res = await probeGitWorkspaces(
        {
          name: "local-test",
          transport: "local",
          sshCommand: "ssh",
          os: "linux",
          reposRoot: join(root, "repos"),
          worktreeRoots: [join(root, "worktrees")],
          timeoutMs: 5000,
        },
        { exec: recordingExec, includeClean: true, repoSlug: "acme/target-repo" },
      );

      assert.equal(res.online, true);
      assert.deepEqual(res.workspaces.map((w) => w.path).sort(), [targetRepo, flatMatch].sort());
      assert.deepEqual(statusCalls.sort(), [targetRepo, flatMatch].sort());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("embeds repoSlug filter in Windows and POSIX workspace scripts before git status", async () => {
    const winCalls: string[] = [];
    await probeGitWorkspaces(WINDOWS_SSH_TARGET, {
      exec: {
        async execFile(_f, args) {
          winCalls.push(args.at(-1) ?? "");
          return okResult("");
        },
      },
      repoSlug: "acme/target-repo",
    });
    const ps = decodePowerShell(winCalls[0] ?? "");
    assert.ok(ps.includes("$targetSlug = 'acme/target-repo'"));
    assert.ok((winCalls[0]?.length ?? 0) < 8191);

    const posixCalls: string[] = [];
    await probeGitWorkspaces(LINUX_SSH_TARGET, {
      exec: {
        async execFile(_f, args) {
          posixCalls.push(args.at(-1) ?? "");
          return okResult("");
        },
      },
      repoSlug: "acme/target-repo",
    });
    const b64 = /printf %s ([A-Za-z0-9+/=]+)/.exec(posixCalls[0] ?? "")?.[1] ?? "";
    const sh = Buffer.from(b64, "base64").toString("utf8");
    assert.ok(sh.includes("acme/target-repo"));
  });

  it("skips transport=local targets when --skip-local is passed to workspaces CLI", async () => {
    const probedFiles: string[] = [];
    const exec: ExecPort = {
      async execFile(file) {
        probedFiles.push(file);
        return okResult(
          "===REPO===\t/srv/repos/github.com/acme/widget\t0\tok\tfeat/remote\t\t0\t0\t1\t0\n",
        );
      },
    };
    const config: ResolvedHostInspectConfig = {
      source: "file",
      configPath: "/srv/config/targets.json",
      sshCommand: "ssh",
      defaultTimeoutMs: 5000,
      targets: [
        {
          name: "local-box",
          transport: "local",
          sshCommand: "ssh",
          os: "linux",
          reposRoot: "/nonexistent-should-not-scan",
          worktreeRoots: [],
          timeoutMs: 5000,
        },
        {
          name: "remote-box",
          transport: "ssh",
          sshHost: "remote-box",
          sshCommand: "ssh",
          os: "linux",
          reposRoot: "/srv/repos",
          worktreeRoots: [],
          timeoutMs: 5000,
        },
      ],
    };

    let stdout = "";
    const code = await runCli(
      ["workspaces", "--format", "preflight-v1", "--skip-local", "--repo-slug", "acme/widget"],
      {
        config,
        exec,
        io: {
          stdout: (t) => {
            stdout += t;
          },
          stderr: () => {},
        },
      },
    );
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout) as {
      workspaces: { host: string }[];
      failures: { source: string }[];
    };
    assert.deepEqual(parsed.failures, []);
    assert.deepEqual(
      parsed.workspaces.map((w) => w.host),
      ["remote-box"],
    );
    assert.deepEqual(probedFiles, ["ssh"]);
  });
});
