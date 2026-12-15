import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function readUpstreamLock(root = process.cwd()) {
  return JSON.parse(readFileSync(resolve(root, "upstream/toonflow.lock.json"), "utf8"));
}

export function verifyToonflowCheckout(home, { allowDrift = process.env.ALLOW_TOONFLOW_DRIFT === "1", lockRoot = process.cwd() } = {}) {
  if (!home) throw new Error("TOONFLOW_HOME is required (path to a Toonflow-app checkout)");
  const root = resolve(home);
  const required = [
    "package.json",
    "tsconfig.base.json",
    "packages/toolScaffold/src/runtime.ts",
    "packages/nodeScaffold/index.ts",
    "packages/tools",
    "packages/nodes",
  ];
  for (const relative of required) {
    if (!existsSync(resolve(root, relative))) {
      throw new Error(`Not a compatible Toonflow checkout: ${relative} is missing under ${root}`);
    }
  }
  const result = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`Cannot read git HEAD from ${root}: ${result.stderr || result.stdout}`);
  }
  const lock = readUpstreamLock(lockRoot);
  const actual = result.stdout.trim();
  if (!allowDrift && actual !== lock.toonflow.commit) {
    throw new Error(
      `Toonflow checkout is at ${actual}, audit pin is ${lock.toonflow.commit}.\n` +
      "Update upstream/toonflow.lock.json after re-auditing, or set ALLOW_TOONFLOW_DRIFT=1 for an experimental build.",
    );
  }
  return { root, actual, expected: lock.toonflow.commit, drifted: actual !== lock.toonflow.commit };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const home = process.argv[2] || process.env.TOONFLOW_HOME;
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const result = verifyToonflowCheckout(home, { lockRoot: repoRoot });
    console.log(`Toonflow checkout OK: ${result.root}`);
    console.log(`HEAD: ${result.actual}${result.drifted ? " (drift allowed)" : " (matches audit pin)"}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
