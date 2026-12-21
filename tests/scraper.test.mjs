// Prüft den Seitenabruf gegen lokale Testserver und eine Kopie der Datenbank.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openFundingDb } from "../src/lib/server/funding-db.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

async function site(t, page) {
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") return res.writeHead(404).end();
    page(res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/`;
}

test("a connection dropped mid-page is recorded and does not stop the other sites", { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "scraper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "database.sqlite");
  copyFileSync(path.join(ROOT, "data/database.sqlite"), file);

  const broken = await site(t, (res) => {
    res.writeHead(200, { "content-type": "text/html", "content-length": "5000" });
    res.write("<p>Anfang");
    setTimeout(() => res.destroy(), 100);
  });
  // Antwortet erst nach dem Abbruch der anderen Seite
  const healthy = await site(t, (res) => setTimeout(() => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<p>Förderung für Volkshochschulen</p>");
  }, 1000));

  let db = openFundingDb(file, false);
  db.exec("DELETE FROM extraktionen; DELETE FROM abrufe; DELETE FROM quellen;");
  const [first, second] = db.prepare("SELECT id FROM programme ORDER BY position LIMIT 2").all();
  const insert = db.prepare("INSERT INTO quellen (url, programm_id, typ) VALUES (?, ?, 'programmseite')");
  insert.run(broken, first.id);
  insert.run(healthy, second.id);
  db.close();

  const child = spawn(process.execPath, ["scripts/scrape-sources.mjs"], { cwd: ROOT, env: { ...process.env, FOERDER_DB_FILE: file } });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const [code] = await once(child, "close");
  assert.equal(code, 0, log);

  db = openFundingDb(file);
  const rows = db.prepare("SELECT q.url, a.ergebnis, a.text FROM abrufe a JOIN quellen q ON q.id = a.quelle_id ORDER BY q.id").all();
  db.close();
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { url: broken, ergebnis: "fehler", text: null },
    { url: healthy, ergebnis: "neu", text: "Förderung für Volkshochschulen" },
  ]);
});
