import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [draft = "", number = ""] = process.argv.slice(2);
const tool = join(draft, "tools/screen-feedback");
const faults = JSON.parse(readFileSync(join(import.meta.dirname, "faults.json"), "utf8"));
const tell = (words) => process.stdout.write(`${words}\n`);
const run = (command, words) =>
  spawnSync(command, words, { cwd: tool, encoding: "utf8", maxBuffer: 2 ** 28 });

for (const { fault, edits, older, tests } of faults.filter(
  (one) => one.number === Number(number),
)) {
  for (const [name, now, planted] of edits) {
    const before = readFileSync(join(tool, name), "utf8");
    if (before.split(now).length !== 2) {
      throw new Error(`${fault}: ${name} has the place not once`);
    }
    writeFileSync(
      join(tool, name),
      before.replace(now, () => planted),
    );
  }
  if (older) {
    run("git", ["checkout", "a08dea3819b896f8220a586c3587248e13ef36e9", "--", older]);
  }
  const { stdout, status } = run("node", [
    "--test",
    "--test-reporter=spec",
    "--test-concurrency=1",
    ...tests,
  ]);
  const failing = stdout.slice(stdout.indexOf("failing tests:")).split("\n").slice(0, 150);
  tell(`FAULT ${fault}: ${status === 0 ? "NOT NOTICED" : "noticed"}`);
  tell(status === 0 ? stdout.slice(-500) : failing.join("\n"));
  tell(
    stdout
      .split("\n")
      .filter((line) => /^. (?:tests|pass|fail|skipped) /.test(line))
      .join(" "),
  );
  if (status === 0) {
    process.exitCode = 1;
  }
  run("git", ["reset", "--quiet", "--hard"]);
}
