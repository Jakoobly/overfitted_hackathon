import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function fundingDbPath(root = process.cwd()) {
  return path.resolve(root, process.env.FOERDER_DB_FILE || "data/database.sqlite");
}

export function localFundingDbPath(root) {
  const envFile = path.join(root, ".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return fundingDbPath(root);
}

export function openFundingDb(file, readOnly = true) {
  const db = new DatabaseSync(file, { readOnly });
  db.exec("PRAGMA busy_timeout = 1000");
  return db;
}

export function readProgrammes(db) {
  return db.prepare("SELECT daten FROM programme ORDER BY position").all().map((row) => JSON.parse(row.daten));
}
