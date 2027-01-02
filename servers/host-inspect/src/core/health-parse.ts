import { type HostIdentity, hostIdentity, type TargetConfig } from "./config-types.ts";

interface MemoryHealth {
  readonly totalMb: number;
  readonly availableMb: number;
  readonly usedPercent: number;
}

export interface SwapHealth {
  readonly totalMb: number;
  readonly freeMb: number;
  readonly swapUsedPct: number;
}

interface PsiMetric {
  readonly avg10: number;
  readonly avg60: number;
}

export interface PsiResourceHealth {
  readonly some?: PsiMetric | undefined;
  readonly full?: PsiMetric | undefined;
}

export interface PsiHealth {
  readonly cpu?: PsiResourceHealth | undefined;
  readonly memory?: PsiResourceHealth | undefined;
  readonly io?: PsiResourceHealth | undefined;
}

export interface GpuHealth {
  readonly name: string;
  readonly memoryTotalMb: number;
  readonly memoryUsedMb: number;
  readonly utilizationPercent: number;
}

export interface DiskHealth {
  readonly mount: string;
  readonly totalGb: number;
  readonly availableGb: number;
  readonly usedPercent: number;
  readonly sharedMounts?: readonly string[] | undefined;
  readonly sharedBackingDrive?: string | undefined;
}

export interface BatteryHealth {
  readonly percent: number;
  readonly status: string;
  readonly onAcPower: boolean;
}

export interface HostHealthResult extends HostIdentity {
  readonly online: boolean;
  readonly durationMs: number;
  readonly error?: string | undefined;
  readonly hostname?: string | undefined;
  readonly kernel?: string | undefined;
  readonly uptimeSeconds?: number | undefined;
  readonly cpuCount?: number | undefined;
  readonly loadAvg?: readonly [number, number, number] | undefined;
  readonly cpuLoadPercent?: number | undefined;
  readonly memory?: MemoryHealth | undefined;
  readonly swap?: SwapHealth | undefined;
  readonly psi?: PsiHealth | undefined;
  readonly disks?: readonly DiskHealth[] | undefined;
  readonly gpus?: readonly GpuHealth[] | undefined;
  readonly battery?: BatteryHealth | undefined;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function offlineHealth(
  target: TargetConfig,
  durationMs: number,
  error: string,
): HostHealthResult {
  return { ...hostIdentity(target), online: false, durationMs, error };
}

function parseKeyValues(stdout: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) {
      continue;
    }
    map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  return map;
}

function parseMultiKeyValues(stdout: string, key: string): readonly string[] {
  const prefix = `${key}=`;
  const values: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith(prefix)) {
      const value = line.slice(prefix.length).trim();
      if (value !== "") {
        values.push(value);
      }
    }
  }
  return values;
}

export function parseDiskLine(raw: string | undefined, mount = "/"): DiskHealth | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 4) {
    return undefined;
  }
  const totalKb = Number(parts[0]);
  const availKb = Number(parts[2]);
  const pct = Number((parts[3] ?? "").replace("%", ""));
  if (!Number.isFinite(totalKb) || totalKb <= 0 || !Number.isFinite(availKb)) {
    return undefined;
  }
  return {
    mount,
    totalGb: round1(totalKb / (1024 * 1024)),
    availableGb: round1(availKb / (1024 * 1024)),
    usedPercent: Number.isFinite(pct) ? pct : round1(((totalKb - availKb) / totalKb) * 100),
  };
}

export interface MountDiskSample {
  readonly mount: string;
  readonly deviceId: string;
  readonly disk: DiskHealth;
}

export function deduplicateDiskMounts(samples: readonly MountDiskSample[]): readonly DiskHealth[] {
  const byDevice = new Map<string, { disk: DiskHealth; shared: string[] }>();
  const ordered: { disk: DiskHealth; shared: string[] }[] = [];

  for (const sample of samples) {
    const devKey = sample.deviceId.trim();
    if (devKey !== "") {
      const existing = byDevice.get(devKey);
      if (existing !== undefined) {
        if (existing.disk.mount !== sample.mount && !existing.shared.includes(sample.mount)) {
          existing.shared.push(sample.mount);
        }
        continue;
      }
    }
    const entry = { disk: sample.disk, shared: [] as string[] };
    if (devKey !== "") {
      byDevice.set(devKey, entry);
    }
    ordered.push(entry);
  }

  return ordered.map(({ disk, shared }) =>
    shared.length === 0 ? disk : { ...disk, sharedMounts: shared },
  );
}

function parsePosixMountLines(lines: readonly string[]): readonly DiskHealth[] {
  const samples: MountDiskSample[] = [];
  for (const line of lines) {
    const [mount, deviceId, dfPart] = line.split("|");
    if (mount === undefined || deviceId === undefined || dfPart === undefined) {
      continue;
    }
    const disk = parseDiskLine(dfPart, mount.trim());
    if (disk !== undefined) {
      samples.push({ mount: disk.mount, deviceId: deviceId.trim(), disk });
    }
  }
  return deduplicateDiskMounts(samples);
}

function parsePosixMemory(kv: Map<string, string>): MemoryHealth | undefined {
  const totalKb = Number(kv.get("MEM_TOTAL_KB"));
  const availKb = Number(kv.get("MEM_AVAIL_KB"));
  if (!Number.isFinite(totalKb) || totalKb <= 0 || !Number.isFinite(availKb)) {
    return undefined;
  }
  return {
    totalMb: Math.round(totalKb / 1024),
    availableMb: Math.round(availKb / 1024),
    usedPercent: round1(((totalKb - availKb) / totalKb) * 100),
  };
}

export function parseSwapKb(
  totalKb: number | undefined,
  freeKb: number | undefined,
): SwapHealth | undefined {
  if (
    totalKb === undefined ||
    freeKb === undefined ||
    !Number.isFinite(totalKb) ||
    !Number.isFinite(freeKb) ||
    totalKb < 0 ||
    freeKb < 0
  ) {
    return undefined;
  }
  const usedKb = Math.max(0, totalKb - freeKb);
  return {
    totalMb: Math.round(totalKb / 1024),
    freeMb: Math.round(freeKb / 1024),
    swapUsedPct: totalKb > 0 ? round1((usedKb / totalKb) * 100) : 0,
  };
}

function parsePosixSwap(kv: Map<string, string>): SwapHealth | undefined {
  const totalRaw = kv.get("SWAP_TOTAL_KB");
  const freeRaw = kv.get("SWAP_FREE_KB");
  if (totalRaw === undefined || freeRaw === undefined) {
    return undefined;
  }
  return parseSwapKb(Number(totalRaw), Number(freeRaw));
}

function parsePsiPair(raw: string | undefined): PsiMetric | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const [a10, a60] = raw.trim().split(/\s+/).map(Number);
  if (a10 === undefined || a60 === undefined || !Number.isFinite(a10) || !Number.isFinite(a60)) {
    return undefined;
  }
  return { avg10: round1(a10), avg60: round1(a60) };
}

function parsePsiLine(
  line: string,
): { readonly kind: "some" | "full"; readonly metric: PsiMetric } | undefined {
  const trimmed = line.trim();
  const kind = trimmed.startsWith("some ")
    ? "some"
    : trimmed.startsWith("full ")
      ? "full"
      : undefined;
  if (kind === undefined) {
    return undefined;
  }
  const avg10 = Number(/\bavg10=([0-9.]+)/.exec(trimmed)?.[1]);
  const avg60 = Number(/\bavg60=([0-9.]+)/.exec(trimmed)?.[1]);
  if (!Number.isFinite(avg10) || !Number.isFinite(avg60)) {
    return undefined;
  }
  return { kind, metric: { avg10: round1(avg10), avg60: round1(avg60) } };
}

export function parsePsiContent(raw: string | undefined): PsiResourceHealth | undefined {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  let some: PsiMetric | undefined;
  let full: PsiMetric | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const parsed = parsePsiLine(line);
    if (parsed?.kind === "some") {
      some = parsed.metric;
    } else if (parsed?.kind === "full") {
      full = parsed.metric;
    }
  }
  if (some === undefined && full === undefined) {
    return undefined;
  }
  return { ...(some === undefined ? {} : { some }), ...(full === undefined ? {} : { full }) };
}

function parsePosixPsi(kv: Map<string, string>): PsiHealth | undefined {
  const build = (prefix: string): PsiResourceHealth | undefined => {
    const some = parsePsiPair(kv.get(`${prefix}_SOME`));
    const full = parsePsiPair(kv.get(`${prefix}_FULL`));
    if (some === undefined && full === undefined) {
      return undefined;
    }
    return { ...(some === undefined ? {} : { some }), ...(full === undefined ? {} : { full }) };
  };
  const cpu = build("PSI_CPU");
  const memory = build("PSI_MEMORY");
  const io = build("PSI_IO");
  if (cpu === undefined && memory === undefined && io === undefined) {
    return undefined;
  }
  return {
    ...(cpu === undefined ? {} : { cpu }),
    ...(memory === undefined ? {} : { memory }),
    ...(io === undefined ? {} : { io }),
  };
}

export function parseGpuLines(lines: readonly string[]): readonly GpuHealth[] | undefined {
  const gpus: GpuHealth[] = [];
  for (const line of lines) {
    const parts = line.split(",").map((part) => part.trim());
    if (parts.length < 4) {
      continue;
    }
    const name = parts[0] ?? "";
    const memoryTotalMb = Number(parts[1]);
    const memoryUsedMb = Number(parts[2]);
    const utilizationPercent = Number(parts[3]);
    if (
      name === "" ||
      !Number.isFinite(memoryTotalMb) ||
      !Number.isFinite(memoryUsedMb) ||
      !Number.isFinite(utilizationPercent)
    ) {
      continue;
    }
    gpus.push({
      name,
      memoryTotalMb: Math.round(memoryTotalMb),
      memoryUsedMb: Math.round(memoryUsedMb),
      utilizationPercent: round1(utilizationPercent),
    });
  }
  return gpus.length > 0 ? gpus : undefined;
}

export function parsePosixBattery(kv: Map<string, string>): BatteryHealth | undefined {
  const batCapRaw = kv.get("BATTERY_CAPACITY");
  const batCap = batCapRaw !== undefined && batCapRaw !== "" ? Number(batCapRaw) : Number.NaN;
  if (!Number.isFinite(batCap)) {
    return undefined;
  }
  const status = kv.get("BATTERY_STATUS") || "Unknown";
  const acRaw = kv.get("AC_ONLINE");
  const lowered = status.toLowerCase();
  const onAcPower = acRaw === "1" || lowered === "charging" || lowered === "full";
  return { percent: batCap, status, onAcPower };
}

function parseLoadAvg(raw: string | undefined): readonly [number, number, number] | undefined {
  const parts = (raw ?? "").trim().split(/\s+/).slice(0, 3).map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    return undefined;
  }
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function resolvePosixDisks(
  stdout: string,
  kv: Map<string, string>,
): readonly DiskHealth[] | undefined {
  const mountDisks = parsePosixMountLines(parseMultiKeyValues(stdout, "DISK_MOUNT"));
  if (mountDisks.length > 0) {
    return mountDisks;
  }
  const fallbackRoot = parseDiskLine(kv.get("DISK_ROOT"));
  return fallbackRoot === undefined ? undefined : [fallbackRoot];
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

export function parsePosixHealth(
  target: TargetConfig,
  stdout: string,
  durationMs: number,
): HostHealthResult {
  const kv = parseKeyValues(stdout);
  const uptimeSeconds = parsePositiveInt((kv.get("UPTIME") ?? "").split(/\s+/)[0]);
  const cpuCount = parsePositiveInt(kv.get("CPUS"));
  const loadAvg = parseLoadAvg(kv.get("LOADAVG"));
  const memory = parsePosixMemory(kv);
  const swap = parsePosixSwap(kv);
  const psi = parsePosixPsi(kv);
  const disks = resolvePosixDisks(stdout, kv);
  const gpus = parseGpuLines(parseMultiKeyValues(stdout, "GPU"));
  const battery = parsePosixBattery(kv);

  return {
    ...hostIdentity(target),
    online: true,
    durationMs,
    hostname: kv.get("HOSTNAME") || undefined,
    kernel: kv.get("UNAME") || undefined,
    uptimeSeconds,
    cpuCount,
    ...(loadAvg === undefined ? {} : { loadAvg }),
    ...(memory === undefined ? {} : { memory }),
    ...(swap === undefined ? {} : { swap }),
    ...(psi === undefined ? {} : { psi }),
    ...(disks === undefined ? {} : { disks }),
    ...(gpus === undefined ? {} : { gpus }),
    ...(battery === undefined ? {} : { battery }),
  };
}

interface RawWindowsHealth {
  hostname?: string;
  osCaption?: string;
  osVersion?: string;
  uptimeSeconds?: number;
  cpuCount?: number;
  cpuLoadPercent?: number | null;
  memTotalMb?: number;
  memAvailableMb?: number;
  disks?: DiskHealth[] | DiskHealth;
  gpus?: GpuHealth[] | GpuHealth | null;
  battery?: BatteryHealth | null;
}

function parseWindowsMemory(parsed: RawWindowsHealth): MemoryHealth | undefined {
  if (
    typeof parsed.memTotalMb !== "number" ||
    parsed.memTotalMb <= 0 ||
    typeof parsed.memAvailableMb !== "number"
  ) {
    return undefined;
  }
  return {
    totalMb: Math.round(parsed.memTotalMb),
    availableMb: Math.round(parsed.memAvailableMb),
    usedPercent: round1(((parsed.memTotalMb - parsed.memAvailableMb) / parsed.memTotalMb) * 100),
  };
}

export function parseWindowsHealth(
  target: TargetConfig,
  stdout: string,
  durationMs: number,
): HostHealthResult {
  const parsed = JSON.parse(stdout.trim()) as RawWindowsHealth;
  const disks =
    parsed.disks === undefined
      ? undefined
      : Array.isArray(parsed.disks)
        ? parsed.disks
        : [parsed.disks];
  const gpus =
    parsed.gpus == null
      ? undefined
      : Array.isArray(parsed.gpus)
        ? parsed.gpus.length > 0
          ? parsed.gpus
          : undefined
        : [parsed.gpus];
  const memory = parseWindowsMemory(parsed);
  const kernel = [parsed.osCaption, parsed.osVersion].filter(Boolean).join(" ") || undefined;

  return {
    ...hostIdentity(target),
    online: true,
    durationMs,
    hostname: parsed.hostname,
    kernel,
    uptimeSeconds: parsed.uptimeSeconds,
    cpuCount: parsed.cpuCount,
    ...(typeof parsed.cpuLoadPercent === "number" ? { cpuLoadPercent: parsed.cpuLoadPercent } : {}),
    ...(memory === undefined ? {} : { memory }),
    ...(disks === undefined ? {} : { disks }),
    ...(gpus === undefined ? {} : { gpus }),
    ...(parsed.battery == null ? {} : { battery: parsed.battery }),
  };
}
