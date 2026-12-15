import { cpSync, existsSync, mkdirSync, rmSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { verifyToonflowCheckout } from "./verify-upstream.mjs";

const args = new Set(process.argv.slice(2));
const home = process.env.TOONFLOW_HOME;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packages = [
  { source: "packages/tools/flowxBridge", target: "packages/tools/flowxBridge", filter: "@toonflow/tool-flowx-bridge" },
  { source: "packages/nodes/flowxArtifact", target: "packages/nodes/flowxArtifact", filter: "@toonflow/node-flowx-artifact" },
  { source: "packages/nodes/flowxWorkflow", target: "packages/nodes/flowxWorkflow", filter: "@toonflow/node-flowx-workflow" },
];

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: "inherit", ...options });
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(" ")} failed with exit code ${result.status}`);
  }
}

function copyFilter(source) {
  const normalized = source.replaceAll("\\", "/");
  return !normalized.includes("/node_modules") && !normalized.includes("/build/") && !normalized.includes("/dist/") && !normalized.includes("/.git/");
}

try {
  const checkout = verifyToonflowCheckout(home, { lockRoot: repoRoot });
  const bun = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (bun.status !== 0) {
    throw new Error(
      "Bun is required to build Toonflow plugins but was not found on PATH.\n" +
      "Install Bun (https://bun.sh), then rerun `npm run build` with TOONFLOW_HOME set to a matching checkout.",
    );
  }
  console.log(`Using Toonflow checkout ${checkout.root} (${checkout.actual})`);
  for (const item of packages) {
    const source = resolve(repoRoot, item.source);
    const target = resolve(checkout.root, item.target);
    rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true, filter: copyFilter });
    console.log(`Synced ${item.source} -> ${item.target}`);
  }

  if (process.env.TOONFLOW_SKIP_INSTALL !== "1") {
    console.log("Installing Toonflow workspace dependencies...");
    run("bun", ["install"], { cwd: checkout.root });
  }

  for (const item of packages) {
    console.log(`Building ${item.filter}...`);
    run("bun", ["run", "--filter", item.filter, "build"], { cwd: checkout.root });
  }
  if (args.has("--typecheck")) {
    for (const item of packages) {
      console.log(`Typechecking ${item.filter}...`);
      run("bun", ["run", "--filter", item.filter, "typecheck"], { cwd: checkout.root });
    }
  }

  const outputs = [
    { from: resolve(checkout.root, "build/tools/flowxBridge.tool.js"), to: resolve(repoRoot, "dist/tools/flowxBridge.tool.js") },
    { from: resolve(checkout.root, "build/nodes/flowxArtifact.umd.js"), to: resolve(repoRoot, "dist/nodes/flowxArtifact.umd.js") },
    { from: resolve(checkout.root, "build/nodes/flowxWorkflow.umd.js"), to: resolve(repoRoot, "dist/nodes/flowxWorkflow.umd.js") },
  ];
  for (const output of outputs) {
    if (!existsSync(output.from)) throw new Error(`Build output missing: ${output.from}`);
    mkdirSync(dirname(output.to), { recursive: true });
    copyFileSync(output.from, output.to);
    console.log(`Copied ${output.to}`);
    if (args.has("--sync-data")) {
      const dataPath = output.to.includes("/tools/")
        ? resolve(checkout.root, "data/tools", "flowxBridge.tool.js")
        : resolve(checkout.root, "data/nodes", output.to.split("/").pop());
      mkdirSync(dirname(dataPath), { recursive: true });
      copyFileSync(output.from, dataPath);
      console.log(`Synced ${dataPath}`);
    }
  }
  console.log("Build complete.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
