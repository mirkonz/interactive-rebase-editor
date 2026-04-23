import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { RebaseSession } from "./types";

const SESSION_DIR_NAME = "interactive-rebase-editor";
const SESSION_FILE_NAME = "session.json";

export function getSessionPath(gitDir: string): string {
  return path.join(gitDir, SESSION_DIR_NAME, SESSION_FILE_NAME);
}

export async function loadSession(gitDir: string): Promise<RebaseSession | undefined> {
  const sessionPath = getSessionPath(gitDir);

  try {
    const content = await readFile(sessionPath, "utf8");
    return JSON.parse(content) as RebaseSession;
  } catch {
    return undefined;
  }
}

export async function saveSession(session: RebaseSession): Promise<void> {
  const sessionPath = getSessionPath(session.gitDir);
  await mkdir(path.dirname(sessionPath), { recursive: true });
  await writeFile(sessionPath, `${JSON.stringify(session, null, 2)}\n`, "utf8");
}

export async function clearSession(gitDir: string): Promise<void> {
  const sessionPath = getSessionPath(gitDir);
  await rm(sessionPath, { force: true });
}
