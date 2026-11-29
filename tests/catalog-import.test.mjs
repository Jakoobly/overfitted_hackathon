// Prüft den Katalog-Import mit den manuell ergänzten Antragsunterlagen.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openFundingDb, readProgrammes } from "../src/lib/server/funding-db.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/import-catalog.mjs");
const committedFile = path.join(ROOT, "data/database.sqlite");
const committedDb = openFundingDb(committedFile);
const committed = readProgrammes(committedDb);
const activeSources = (db) => db.prepare("SELECT url, programm_id, typ FROM quellen WHERE aktiv = 1 ORDER BY url").all();
const committedSources = activeSources(committedDb);
committedDb.close();
const ESF = "esf-fachkursfoerderung-baden-wuerttemberg";

function tmp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the committed catalogue and active sources match a fresh import", { timeout: 60_000 }, (t) => {
  const out = path.join(tmp(t), "database.sqlite");
  execFileSync(process.execPath, [SCRIPT], { env: { ...process.env, FOERDER_DB_FILE: out }, stdio: "pipe" });
  const fresh = openFundingDb(out);
  try {
    assert.deepEqual(readProgrammes(fresh), committed, "data/database.sqlite bitte mit npm run import:catalog aktualisieren");
    assert.deepEqual(activeSources(fresh), committedSources);
  } finally {
    fresh.close();
  }
});

test("reimport preserves scraper fetches and review decisions", { timeout: 60_000 }, (t) => {
  const out = path.join(tmp(t), "database.sqlite");
  copyFileSync(committedFile, out);
  const history = () => {
    const db = openFundingDb(out);
    try {
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      return {
        fetches: db.prepare("SELECT * FROM abrufe ORDER BY id").all(),
        extractions: db.prepare("SELECT * FROM extraktionen ORDER BY id").all(),
      };
    } finally {
      db.close();
    }
  };
  const before = history();
  assert.ok(before.extractions.length > 0, "fixture contains existing extraction decisions");

  execFileSync(process.execPath, [SCRIPT], { env: { ...process.env, FOERDER_DB_FILE: out }, stdio: "pipe" });
  assert.deepEqual(history(), before);
});

test("the ESF Fachkurse entry carries the documented application documents with sources", () => {
  const esf = committed.find((p) => p.id === ESF);
  assert.ok(esf.unterlagen, "unterlagen gesetzt");
  assert.match(esf.unterlagen.einreichung, /ELAN/);
  assert.ok(esf.unterlagen.antrag.some((u) => u.includes("Unterschrift und Bestätigungen")));
  assert.ok(esf.unterlagen.nachBewilligung.length > 0);
  const web = esf.quellen.filter((q) => q.typ === "web");
  assert.ok(web.length > 0 && web.every((q) => q.url.startsWith("https://www.esf-bw.de/") && q.stand));
  for (const p of committed.filter((p) => p.id !== ESF)) assert.equal(p.unterlagen, null, p.id);
});

test("a supplement for an unknown programme ID aborts the import", { timeout: 60_000 }, (t) => {
  const dir = tmp(t);
  const ergaenzungen = path.join(dir, "unterlagen.json");
  writeFileSync(ergaenzungen, JSON.stringify({ programme: { "gibt-es-nicht": { antrag: ["x"], quellen: [] } } }));
  const result = spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, FOERDER_DB_FILE: path.join(dir, "database.sqlite"), CATALOG_ERGAENZUNGEN: ergaenzungen },
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unbekannte ID gibt-es-nicht/);
});
