import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const targetFlag = args.indexOf("--target");
const explicitTarget = targetFlag >= 0 ? args[targetFlag + 1] : "";
const home = process.env.TOONFLOW_HOME;
const workspaceFlag = args.indexOf("--workspace");
const workspace = workspaceFlag >= 0 ? args[workspaceFlag + 1] : "";

try {
  let target;
  if (explicitTarget) {
    target = resolve(explicitTarget);
  } else if (workspace) {
    target = resolve(workspace, "skill/flowxIntegration");
  } else if (home) {
    target = resolve(home, "data/skills/flowxIntegration");
  } else {
    throw new Error(
      "Provide --target <dir>, --workspace <project>, or TOONFLOW_HOME.\n" +
      "Examples: npm run install:skill -- --workspace /path/to/project\n" +
      "          TOONFLOW_HOME=/path/to/Toonflow-app npm run install:skill",
    );
  }
  const source = resolve(repoRoot, "packages/skills/flowxIntegration");
  if (!existsSync(source)) throw new Error(`Skill source missing: ${source}`);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
  console.log(`Installed flowxIntegration skill to ${target}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
