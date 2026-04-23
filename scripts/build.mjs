import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
const media = path.join(root, "media");

rmSync(dist, { force: true, recursive: true });
mkdirSync(dist, { recursive: true });

execFileSync("npx", ["tsc", "-p", "tsconfig.json"], {
  cwd: root,
  stdio: "inherit"
});

if (existsSync(media)) {
  cpSync(media, path.join(dist, "media"), { recursive: true });
}
