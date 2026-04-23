import { existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const artifactsDir = path.join(root, "artifacts");

if (!existsSync(artifactsDir)) {
  mkdirSync(artifactsDir, { recursive: true });
}

const packageJsonPath = path.join(root, "package.json");
const packageJson = JSON.parse(execFileSync("node", ["-p", `JSON.stringify(require(${JSON.stringify(packageJsonPath)}))`], {
  cwd: root,
  encoding: "utf8"
}));

const vsixName = `${packageJson.name}-${packageJson.version}.vsix`;
const outputPath = path.join(artifactsDir, vsixName);

execFileSync("npm", ["run", "build"], {
  cwd: root,
  stdio: "inherit"
});

execFileSync("npx", ["@vscode/vsce", "package", "--allow-missing-repository", "--out", outputPath], {
  cwd: root,
  stdio: "inherit"
});

console.log(`Created ${outputPath}`);
