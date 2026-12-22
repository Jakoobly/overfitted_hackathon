// Prüft POST /api/chat gegen einen simulierten Langdock-Server. Läuft ohne echten Schlüssel.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { openFundingDb, readProgrammes } from "../src/lib/server/funding-db.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const nextMode = process.env.TEST_NEXT_MODE === "start" ? "start" : "dev";
const fixtureDate = "2026-12-11";
const fixtureYear = Number(fixtureDate.slice(0, 4));
const COMMITTED_DB = join(ROOT, "data/database.sqlite");
const db = openFundingDb(COMMITTED_DB);
const catalog = readProgrammes(db);
db.close();
const ESF = "esf-fachkursfoerderung-baden-wuerttemberg";
const IDEE = "idee-bw";

const profile = {
  vorhaben: "Kurs zur digitalen Grundbildung für Erwachsene",
  themen: ["digital"],
  zielgruppen: ["erwachsene"],
  bundesland: "Baden-Württemberg",
  traeger: "verein",
  groesse: "klein",
  budget: 15000,
  eigenanteil: null,
  start: null,
  startOffen: false,
  partner: { international: null, startchancen: null, krankenkasse: null, kommune: null, azav: null },
};

// ---------- Simuliertes Langdock ----------

function fakeLangdock() {
  const requests = [];
  let next = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      requests.push({ url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const reply = next.length > 1 ? next.shift() : next[0];
      if (reply?.hang) return; // Antwort bleibt aus, bis die App abbricht
      if (!reply || reply.drop) return req.socket.destroy();
      const body = reply.status === 200 ? responseBody(reply.text) : { error: { message: "fake error" } };
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  return {
    requests,
    /** Nächste Antwort(en): { status, text } { drop: true } für einen Verbindungsabbruch oder { hang: true } ohne Antwort. */
    respond(...replies) {
      next = replies;
      requests.length = 0;
    },
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function responseBody(text) {
  return {
    id: "resp_test",
    object: "response",
    created_at: 0,
    status: "completed",
    model: "gpt-5.1",
    output: [{
      id: "msg_test",
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text, annotations: [] }],
    }],
  };
}

const modelJson = (value) => ({ status: 200, text: JSON.stringify(value) });

// ---------- Scraper-Datenbank als Testdaten ----------

const FIXTURE_DIR = mkdtempSync(join(tmpdir(), "foerderfinder-db-"));
const FIXTURE_DB = join(FIXTURE_DIR, "database.sqlite");
const CLOSED_BY_PAGE = "creative-europe";

/** Echter Katalog mit kontrollierten Abrufen und Extraktionen. */
function writeFixtureDb() {
  copyFileSync(COMMITTED_DB, FIXTURE_DB);
  const db = openFundingDb(FIXTURE_DB, false);
  db.exec("DELETE FROM extraktionen; DELETE FROM abrufe; DELETE FROM quellen;");
  const source = db.prepare("INSERT INTO quellen (url, programm_id, typ) VALUES (?, ?, 'programmseite')");
  const fetch = db.prepare("INSERT INTO abrufe (quelle_id, zeitpunkt, ergebnis) VALUES (?, ?, ?)");
  const extraction = db.prepare("INSERT INTO extraktionen (abruf_id, programm_id, zeitpunkt, modell, daten, belege_geprueft, status) VALUES (?, ?, ?, 'test', ?, ?, ?)");
  const facts = (frist, offen) => JSON.stringify({
    frist: { status: frist, datum: null, beleg: "Zitat" },
    aufruf: { offen, titel: null, beleg: "Zitat" },
    foerderbetrag: { minEur: null, maxEur: 60000, beleg: "Zitat" },
    unterlagen: { liste: ["Antragsformular"], beleg: "Zitat" },
  });

  source.run("https://example.org/esf", ESF); // 1
  fetch.run(1, "2026-11-01T08:00:00.000Z", "neu");
  fetch.run(1, "2026-11-18T08:00:00.000Z", "geaendert");
  fetch.run(1, "2026-11-19T08:00:00.000Z", "fehler"); // zählt nicht als Prüfung
  source.run("https://example.org/idee", IDEE); // 2
  fetch.run(2, "2026-11-19T09:00:00.000Z", "neu"); // abruf 4
  extraction.run(4, IDEE, "2026-11-19T09:01:00.000Z", facts("kein_aufruf", false), 1, "neu"); // ungeprüft: ignorieren
  source.run("https://example.org/creative", CLOSED_BY_PAGE); // 3
  fetch.run(3, "2026-11-19T10:00:00.000Z", "neu"); // abruf 5
  extraction.run(5, CLOSED_BY_PAGE, "2026-11-19T10:01:00.000Z", facts("unbekannt", false), 1, "geprueft");
  db.close();
}

// ---------- Next-Server ----------

async function startApp(env) {
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", nextMode, "-H", "127.0.0.1", "-p", "0"], {
    cwd: ROOT,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=./tests/support/fixed-clock.mjs"].filter(Boolean).join(" "),
      TEST_FIXTURE_DATE: fixtureDate,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  let spawnError;
  child.once("error", (error) => { spawnError = error; });
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const stop = () => new Promise((done) => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return done();
    child.once("exit", done);
    child.kill("SIGTERM");
  });

  const deadline = performance.now() + 60_000;
  try {
    while (performance.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Server beendet");
      const base = log.match(/Local:\s+(http:\/\/127\.0\.0\.1:[1-9]\d*)/)?.[1];
      if (base) {
        const remaining = Math.ceil(deadline - performance.now());
        const response = await fetch(`${base}/api/chat`, {
          signal: AbortSignal.timeout(Math.max(1, remaining)),
        }).catch(() => null);
        await response?.body?.cancel();
        if (response?.status === 405) return { base, stop };
      }
      await delay(250);
    }
    throw new Error("API nach 60 Sekunden nicht erreichbar");
  } catch (error) {
    await stop();
    throw new Error(`next ${nextMode}: ${error.message}\n${log}`, { cause: error });
  }
}

let ipCounter = 0;
/** Jede Anfrage bekommt eine eigene IP, damit das Rate-Limit nur im eigenen Test greift. */
async function chat(base, body, raw = false, headers = {}) {
  ipCounter += 1;
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.0.${ipCounter >> 8}.${ipCounter & 255}`, ...headers },
    body: raw ? body : JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, data: await response.json() };
}

function assertUnavailable(res, expectedProfile) {
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "60");
  assert.equal(res.data.code, "KI_NICHT_ERREICHBAR");
  assert.match(res.data.reply, /Problem mit der Anbindung/);
  assert.equal(res.data.catalog.length, catalog.length);
  assert.ok(res.data.catalog.every((e) => e.id && e.titel && "url" in e && e.frist));
  if (expectedProfile) assert.deepEqual(res.data.profile, expectedProfile);
}

// ---------- Tests ----------

if (nextMode === "start") {
  test("the production chat route includes the SQLite catalogue in its file trace", () => {
    const trace = join(ROOT, ".next/server/app/api/chat/route.js.nft.json");
    const { files } = JSON.parse(readFileSync(trace, "utf8"));
    assert.ok(files.some((file) => resolve(dirname(trace), file) === COMMITTED_DB), "SQLite catalogue is missing from the deployment trace");
  });
}

describe("POST /api/chat", { timeout: 180_000 }, () => {
  const langdock = fakeLangdock();
  let app;

  before(async () => {
    const port = await langdock.listen();
    writeFixtureDb();
    app = await startApp({
      LANGDOCK_API_KEY: "test-key",
      LANGDOCK_BASE_URL: `http://127.0.0.1:${port}`,
      LANGDOCK_MODEL: "gpt-5.1",
      CHAT_ALLOWED_ORIGINS: "https://www.vhs-bw.de",
      CHAT_AI_TIMEOUT_MS: "3000",
      FOERDER_DB_FILE: FIXTURE_DB,
    });
  });
  after(async () => {
    await app?.stop();
    await langdock.close();
    rmSync(FIXTURE_DIR, { recursive: true, force: true });
  });

  test("matches carry the page status from the scraper database", async () => {
    langdock.respond(modelJson({
      reply: "Treffer.",
      profile,
      neueSuche: true,
      treffer: [ESF, IDEE, CLOSED_BY_PAGE].map((id) => ({ programmeId: id, status: "pruefen", begruendung: "x", offenePunkte: [], anpassung: null })),
    }));
    const res = await chat(app.base, { action: "message", message: "Suche.", profile });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.matches.map((m) => m.programmeId), [ESF, IDEE], "reviewed page closes the programme");
    const [esf, idee] = res.data.matches;
    assert.deepEqual(esf.seitenstand, { geprueftAm: "2026-11-18T08:00:00.000Z", geaendertAm: "2026-11-18T08:00:00.000Z" });
    assert.deepEqual(idee.seitenstand, { geprueftAm: "2026-11-19T09:00:00.000Z", geaendertAm: null });

    const instructions = langdock.requests[0].body.instructions;
    assert.match(instructions, /"verfuegbarkeit":\{"verfuegbar":false,"grund":"laut Programmseite derzeit kein offener Aufruf"\}/);
    assert.match(instructions, /"programmseite":\{"abgerufenAm":"2026-11-19".*"maxEur":60000/);
    assert.equal(instructions.match(/"programmseite":/g).length, 1, "unreviewed extractions stay out");
  });

  test("a message returns reply, profile and enriched matches", async () => {
    langdock.respond(modelJson({
      reply: "Wann soll das Projekt starten?",
      profile,
      neueSuche: true,
      treffer: [
        { programmeId: ESF, status: "passend", begruendung: "Passt.", offenePunkte: [], anpassung: "wird verworfen" },
        { programmeId: "erfunden", status: "passend", begruendung: "Gibt es nicht.", offenePunkte: [], anpassung: null },
        { programmeId: ESF, status: "pruefen", begruendung: "Doppelt.", offenePunkte: [], anpassung: null },
        { programmeId: IDEE, status: "aehnlich", begruendung: "Fast.", offenePunkte: ["Frist"], anpassung: "Später starten." },
        { programmeId: "interreg", status: "pruefen", begruendung: "Drei.", offenePunkte: [], anpassung: null },
        { programmeId: "horizon-europe", status: "pruefen", begruendung: "Vier.", offenePunkte: [], anpassung: null },
      ],
    }));
    const res = await chat(app.base, {
      action: "message",
      message: "Wir planen einen Kurs zur digitalen Grundbildung.",
      history: [{ role: "assistant", text: "Was planen Sie?" }],
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.reply, "Wann soll das Projekt starten?");
    assert.deepEqual(res.data.profile, profile);
    assert.deepEqual(res.data.matches.map((m) => m.programmeId), [ESF, IDEE, "interreg"]);
    const [esf, idee] = res.data.matches;
    assert.equal(esf.titel, catalog.find((p) => p.id === ESF).titel);
    assert.match(esf.url, /^https:\/\/www\.esf-bw\.de\//);
    assert.equal(esf.anpassung, null, "anpassung only for status aehnlich");
    assert.equal(idee.anpassung, "Später starten.");
  });

  test("the Langdock request carries model, schema, history, profile and catalogue", async () => {
    langdock.respond(modelJson({ reply: "ok", profile, neueSuche: false, treffer: [] }));
    await chat(app.base, {
      action: "message",
      message: "Zweite Nachricht",
      history: [{ role: "user", text: "Erste Nachricht" }, { role: "assistant", text: "Antwort" }],
      profile,
    });

    assert.equal(langdock.requests.length, 1);
    const { url, auth, body } = langdock.requests[0];
    assert.equal(url, "/responses");
    assert.equal(auth, "Bearer test-key");
    assert.equal(body.model, "gpt-5.1");
    assert.equal(body.store, false);
    assert.equal(body.text.format.type, "json_schema");
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.$schema, undefined);
    assert.deepEqual(body.input.map((m) => [m.role, m.content]), [
      ["user", "Erste Nachricht"],
      ["assistant", "Antwort"],
      ["user", "Zweite Nachricht"],
    ]);
    assert.ok(body.instructions.includes(JSON.stringify(profile)), "profile in instructions");
    assert.ok(body.instructions.includes(ESF) && body.instructions.includes(IDEE), "catalogue in instructions");
    assert.ok(!body.instructions.includes("hat das Programm"), "no selected programme");
  });

  test("without a new search the response has no matches", async () => {
    langdock.respond(modelJson({ reply: "Antwort", profile, neueSuche: false, treffer: [{ programmeId: ESF, status: "passend", begruendung: "x", offenePunkte: [], anpassung: null }] }));
    const res = await chat(app.base, { action: "message", message: "Danke", profile });
    assert.equal(res.status, 200);
    assert.equal("matches" in res.data, false);
  });

  test("a relevant correction without a new search triggers one follow-up search", async () => {
    const bayern = { ...profile, bundesland: "Bayern" };
    langdock.respond(
      modelJson({ reply: "Notiert.", profile: bayern, neueSuche: false, treffer: [] }),
      modelJson({ reply: "Neue Suche für Bayern.", profile: bayern, neueSuche: true, treffer: [{ programmeId: "esf-bundesprogramm", status: "pruefen", begruendung: "Bundesweit.", offenePunkte: [], anpassung: null }] }),
    );
    const res = await chat(app.base, { action: "message", message: "Wir sind in Bayern.", profile, selectedProgrammeId: ESF });
    assert.equal(res.status, 200);
    assert.equal(langdock.requests.length, 2);
    assert.ok(langdock.requests[1].body.instructions.includes(JSON.stringify(bayern)), "second call uses the corrected profile");
    assert.equal(res.data.reply, "Neue Suche für Bayern.");
    assert.equal(res.data.profile.bundesland, "Bayern");
    assert.deepEqual(res.data.matches.map((m) => m.programmeId), ["esf-bundesprogramm"]);
  });

  test("a project start in the past is rejected with a question for a new start", async () => {
    langdock.respond(modelJson({
      reply: "Passt alles.",
      profile: { ...profile, start: "2025-03" },
      neueSuche: true,
      treffer: [{ programmeId: ESF, status: "passend", begruendung: "Passt.", offenePunkte: [], anpassung: null }],
    }));
    const res = await chat(app.base, { action: "message", message: "Der Kurs ist letztes Jahr im März gestartet.", profile });
    assert.equal(res.status, 200);
    assert.match(res.data.reply, /Projektbeginn \(März 2025\) liegt in der Vergangenheit/);
    assert.match(res.data.reply, /Wann soll das Projekt .* frühestens starten/);
    assert.doesNotMatch(res.data.reply, /Passt alles/);
    assert.equal(res.data.profile.start, null);
    assert.equal("matches" in res.data, false);
  });

  test("a start in the current month or later is accepted", async () => {
    const nextYear = `${fixtureYear + 1}-03`;
    langdock.respond(modelJson({ reply: "Gut.", profile: { ...profile, start: nextYear }, neueSuche: true, treffer: [] }));
    const res = await chat(app.base, { action: "message", message: "Start nächsten März.", profile });
    assert.equal(res.data.reply, "Gut.");
    assert.equal(res.data.profile.start, nextYear);
  });

  test("programmes without an open call are never returned as matches", async () => {
    const closed = catalog.filter((p) => p.frist.status === "kein_aufruf" || (p.frist.status === "datum" && p.frist.datum < fixtureDate));
    assert.ok(closed.length > 0, "catalogue has closed programmes");
    langdock.respond(modelJson({
      reply: "Treffer.",
      profile,
      neueSuche: true,
      treffer: [...closed, { id: "esf-bundesprogramm" }].map((p) => ({ programmeId: p.id, status: "passend", begruendung: "x", offenePunkte: [], anpassung: null })),
    }));
    const res = await chat(app.base, { action: "message", message: "Suche.", profile });
    assert.deepEqual(res.data.matches.map((m) => m.programmeId), ["esf-bundesprogramm"]);
    const sentCatalogue = langdock.requests[0].body.instructions;
    assert.match(sentCatalogue, /"verfuegbarkeit":\{"verfuegbar":false,"grund":"derzeit kein Förderaufruf"\}/);
  });

  test("regional programmes are dropped for a different federal state", async () => {
    const bayern = { ...profile, bundesland: "Bayern" };
    langdock.respond(modelJson({
      reply: "Treffer.",
      profile: bayern,
      neueSuche: true,
      treffer: [ESF, IDEE, "esf-bundesprogramm"].map((id) => ({ programmeId: id, status: "pruefen", begruendung: "x", offenePunkte: [], anpassung: null })),
    }));
    const res = await chat(app.base, { action: "message", message: "Wir sind in Bayern.", profile: bayern });
    assert.deepEqual(res.data.matches.map((m) => m.programmeId), ["esf-bundesprogramm"]);
  });

  test("an irrelevant profile change does not trigger a second call", async () => {
    langdock.respond(modelJson({ reply: "Danke.", profile: { ...profile, vorhaben: "Neuer Titel" }, neueSuche: false, treffer: [] }));
    const res = await chat(app.base, { action: "message", message: "Nenne es Neuer Titel.", profile });
    assert.equal(res.status, 200);
    assert.equal(langdock.requests.length, 1);
    assert.equal("matches" in res.data, false);
  });

  test("a follow-up question includes the selected catalogue entry with its documents", async () => {
    langdock.respond(modelJson({ reply: "Über ELAN.", profile, neueSuche: false, treffer: [] }));
    const res = await chat(app.base, { action: "message", message: "Welche Unterlagen brauchen wir?", profile, selectedProgrammeId: ESF });
    assert.equal(res.status, 200);
    const { instructions } = langdock.requests[0].body;
    assert.match(instructions, /hat das Programm "ESF-Fachkursförderung Baden-Württemberg"/);
    assert.match(instructions, /Unterschrift und Bestätigungen/);
  });

  const checklist = (erfuellt, offen = ["Kursumfang 8 bis 160 Unterrichtseinheiten?"]) => modelJson({
    einleitung: "Das Programm bezuschusst berufliche Fachkurse.",
    erfuellt,
    offen,
    naechsterSchritt: "Antragsvordruck herunterladen.",
  });

  test("selectProgramme returns the checklist and the selected programme", async () => {
    langdock.respond(checklist([]));
    const res = await chat(app.base, { action: "selectProgramme", programmeId: ESF, profile });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.profile, profile);
    assert.deepEqual(res.data.selectedProgramme, { id: ESF, titel: catalog.find((p) => p.id === ESF).titel });
    assert.match(langdock.requests[0].body.instructions, /Antragscheckliste/);
    assert.match(res.data.reply, /^Gewähltes Programm: ESF-Fachkursförderung Baden-Württemberg/);
    assert.match(res.data.reply, /Nächster Schritt: Antragsvordruck herunterladen\./);
  });

  test("the checklist keeps only requirements backed by the profile", async () => {
    langdock.respond(checklist([
      { voraussetzung: "Förderregion Baden-Württemberg", profilfeld: "bundesland", profilwert: "Baden-Württemberg" },
      { voraussetzung: "Antrag durch einen Verein", profilfeld: "traeger", profilwert: "verein" },
      { voraussetzung: "Budget im Förderrahmen", profilfeld: "budget", profilwert: "15.000 €" },
      { voraussetzung: "Teilnehmende sind erwerbstätig", profilfeld: "zielgruppen", profilwert: "erwerbstätige" },
      { voraussetzung: "Projektbeginn ab September 2026", profilfeld: "start", profilwert: "2026-09" },
      { voraussetzung: "AZAV-zertifiziert", profilfeld: "partner.azav", profilwert: "ja" },
      { voraussetzung: "Eigenanteil von 10 %", profilfeld: "eigenanteil", profilwert: "10" },
    ]));
    const { data } = await chat(app.base, { action: "selectProgramme", programmeId: ESF, profile });
    const [, met, open] = data.reply.match(/Laut Ihrem Projektprofil erfüllt:\n([\s\S]*?)\n\nNoch zu klären:\n([\s\S]*?)\n\n/);
    assert.match(met, /Förderregion Baden-Württemberg \(Bundesland: Baden-Württemberg\)/);
    assert.match(met, /Antrag durch einen Verein/);
    assert.match(met, /Budget im Förderrahmen/);
    for (const unbacked of ["erwerbstätig", "Projektbeginn", "AZAV", "Eigenanteil"]) {
      assert.doesNotMatch(met, new RegExp(unbacked), `${unbacked} must not count as met`);
    }
    // 5 offene Punkte: Kursumfang + 4 unbelegte, gezeigt werden 3
    assert.match(open, /Kursumfang/);
    assert.match(open, /erwerbstätig/);
    assert.match(open, /und 2 weitere – fragen Sie nach Details/);
  });

  test("a claimed value with additions the profile does not contain is not met", async () => {
    langdock.respond(checklist([
      { voraussetzung: "Angebot für Erwachsene", profilfeld: "zielgruppen", profilwert: "Erwachsene" },
      { voraussetzung: "Angebot für Jugendliche", profilfeld: "zielgruppen", profilwert: "erwachsene, jugendliche" },
      { voraussetzung: "Zertifizierter Träger", profilfeld: "bundesland", profilwert: "Baden-Württemberg, AZAV-zertifiziert" },
    ]));
    const { data } = await chat(app.base, { action: "selectProgramme", programmeId: IDEE, profile });
    const [met, open] = data.reply.split("Noch zu klären:");
    assert.match(met, /Angebot für Erwachsene/);
    assert.doesNotMatch(met, /Jugendliche|Zertifizierter/i);
    assert.match(open, /Angebot für Jugendliche[\s\S]*Zertifizierter Träger/);
  });

  test("a requirement backed by several profile fields is listed once", async () => {
    langdock.respond(checklist([
      { voraussetzung: "Medienkompetenz in Baden-Württemberg.", profilfeld: "bundesland", profilwert: "Baden-Württemberg" },
      { voraussetzung: "Medienkompetenz in Baden-Württemberg", profilfeld: "themen", profilwert: "digital" },
    ]));
    const { data } = await chat(app.base, { action: "selectProgramme", programmeId: IDEE, profile });
    assert.equal(data.reply.match(/Medienkompetenz in Baden-Württemberg/g).length, 1);
    assert.match(data.reply, /Medienkompetenz in Baden-Württemberg \(Bundesland: Baden-Württemberg; Thema: digital\)/);
  });

  test("the checklist takes documents, deadline and sources from the catalogue", async () => {
    langdock.respond(checklist([]));
    const { data } = await chat(app.base, { action: "selectProgramme", programmeId: ESF, profile });
    const esf = catalog.find((p) => p.id === ESF);
    assert.match(data.reply, /Unterlagen:\n- Ausgefüllter Antragsvordruck\n- Tabellenblatt „Unterschrift und Bestätigungen“\n/);
    assert.ok(data.reply.includes("Antrag rechtzeitig vor Kursbeginn über das Antragsportal ELAN (https://elan.esf-bw.de) bei der L-Bank einreichen."));
    assert.ok(!data.reply.includes(esf.unterlagen.antrag[0]), "long form only on request");
    assert.match(data.reply, /Frist: bei der Förderstelle prüfen/);
    assert.ok(data.reply.includes(`Programmseite: ${esf.links.programmwebsite}`));
    assert.match(data.reply, /Quellen: .*Merkblatt Förderprogramm Fachkurse \(Stand September 2026\)/);
    assert.match(data.reply, /Mit „Antrag erfassen“/);
  });

  test("without catalogue documents the checklist points to the funding body", async () => {
    langdock.respond(checklist([]));
    const { data } = await chat(app.base, { action: "selectProgramme", programmeId: IDEE, profile });
    assert.match(data.reply, /Unterlagen: im Katalog nicht hinterlegt, bitte bei der Förderstelle prüfen\./);
    assert.doesNotMatch(data.reply, /ELAN|Quellen:/);
  });

  describe("application interview", () => {
    const start = (programmeId = ESF, p = profile) => chat(app.base, { action: "startApplication", programmeId, profile: p });
    const answer = (application, message, p = profile) => chat(app.base, { action: "message", message, profile: p, application });

    test("starts with question 1 without calling Langdock", async () => {
      langdock.respond(modelJson({ reply: "darf nicht kommen" }));
      const res = await start();
      assert.equal(res.status, 200);
      assert.deepEqual(res.data.application, { programmeId: ESF, schritt: 0, gesamt: 14, antworten: {} });
      assert.match(res.data.reply, /Frage 1\/14: Wie lautet der Name des Antragstellers/);
      assert.equal(langdock.requests.length, 0);
    });

    test("walks through all ESF questions, re-asks on wrong formats and sums up", async () => {
      langdock.respond(modelJson({ reply: "darf nicht kommen" }));
      let state = (await start()).data.application;
      const steps = [
        ["Volkshochschule Heilbronn e. V.", "Frage 2/14"],
        ["Kirchbrunnenstraße", "fünfstellige PLZ"],
        ["Kirchbrunnenstraße 12, 74072 Heilbronn", "Frage 3/14"],
        ["weiß ich nicht genau", "„öffentlich“ oder „privat“"],
        ["Wir sind ein eingetragener Verein", "Frage 4/14"],
        ["seit 30 Jahren", "Frage 5/14"],
        ["Maria", "Vor- und Nachnamen"],
        ["Maria Muster", "Frage 6/14"],
        ["0713l-abc", "Telefonnummer"],
        ["07131 123456", "Frage 7/14"],
        ["maria.muster(at)vhs.de", "keine gültige E-Mail"],
        ["maria.muster@vhs-heilbronn.de", "Frage 8/14"],
        ["Digitale Kompetenzen im Büroalltag", "Frage 9/14"],
        ["vier", "ganze Zahl"],
        ["4", "Frage 10/14"],
        ["200", "8 bis 160 Unterrichtseinheiten"],
        ["24 UE", "Frage 11/14"],
        ["48", "Frage 12/14"],
        ["7.000 €", "höchstens 6.000 Euro"],
        ["450 Euro", "Frage 13/14"],
        ["01.01.2026", "Vergangenheit"],
        ["31.02.2027", "gültiges Datum"],
        ["01.09.2027", "01.09.2026 bis 31.08.2027"],
        ["11.01.2027", "Frage 14/14"],
        ["01.01.2027", "nicht vor dem ersten"],
      ];
      for (const [message, expected] of steps) {
        const res = await answer(state, message);
        assert.equal(res.status, 200, message);
        assert.ok(res.data.reply.includes(expected), `${message} -> ${res.data.reply}`);
        state = res.data.application;
      }
      const done = await answer(state, "30.06.2027");
      assert.equal(done.data.application, null);
      const summary = done.data.reply;
      for (const line of ["- Anschrift: Kirchbrunnenstraße 12, 74072 Heilbronn", "- Rechtsform: privates Recht", "- Unterrichtseinheiten je Kurs: 24", "- Teilnahmegebühr je Kurs: 450,00 €", "- Erster Kurstag: 11.01.2027", "- Letzter Kurstag: 30.06.2027"]) {
        assert.ok(summary.includes(line), line);
      }
      assert.match(summary, /202,50 € je Teilnahme, insgesamt 9\.720,00 €/);
      assert.match(summary, /unter 10\.000,00 € werden grundsätzlich nicht bewilligt/);
      assert.equal(langdock.requests.length, 0, "answers are checked without the model");
    });

    test("supports skip, back and cancel", async () => {
      let state = (await start()).data.application;
      let res = await answer(state, "überspringen");
      assert.match(res.data.reply, /Übersprungen.*Frage 2\/14/s);
      assert.equal(res.data.application.antworten.traeger, null);
      res = await answer(res.data.application, "zurück");
      assert.match(res.data.reply, /Frage 1\/14/);
      res = await answer(res.data.application, "abbrechen");
      assert.equal(res.data.application, null);
      assert.match(res.data.reply, /abgebrochen/);
    });

    test("generic programmes use profile suggestions that can be accepted with yes", async () => {
      const nextYear = `${fixtureYear + 1}-03`;
      const withStart = { ...profile, start: nextYear };
      let res = await start(IDEE, withStart);
      assert.equal(res.data.application.gesamt, 10);
      let state = res.data.application;
      for (const a of ["Volkshochschule Heilbronn e. V.", "Maria Muster", "07131 123456", "maria@vhs.de", "Digital fit im Alltag"]) {
        state = (await answer(state, a, withStart)).data.application;
      }
      res = await answer(state, "ja", withStart);
      assert.equal(res.data.application.antworten.projektbeginn, nextYear);
      assert.match(res.data.reply, /Frage 7\/10/);
      res = await answer(res.data.application, `Februar ${fixtureYear + 1}`, withStart);
      assert.match(res.data.reply, /nicht vor dem Projektbeginn/);
    });

    test("numbers are read with their unit and ambiguous input is asked again", async () => {
      const cases = [
        [IDEE, 7, "teilnehmende", [["60 Kinder", 60], ["48 Kursteilnehmende", 48], ["ca. 1.200 Personen", 1200], ["10-12", undefined], ["-5", undefined]]],
        [ESF, 8, "anzahlKurse", [["4 Kurse", 4], ["1,5", undefined]]],
        [IDEE, 8, "gesamtkosten", [
          ["ja", 15000], ["Ja, passt so.", 15000], ["ja, aber 20.000 Euro", 20000], ["20 000 €", 20000], ["15.000,- €", 15000],
          ["12.50", 12.5], ["1.234,56 Euro", 1234.56], ["15k", 15000], ["15 Tsd. Euro", 15000], ["15 T€", 15000], ["15 TEUR", 15000],
          ["2 Mio", 2_000_000], ["1,5 Millionen Euro", 1_500_000], ["-500", undefined], ["10 %", undefined], ["10.000 bis 20.000", undefined],
        ]],
        [IDEE, 5, "projektbeginn", [["ja, aber erst April 2027", "2027-04"], ["Sept. 2027", "2027-09"]]],
        [ESF, 2, "rechtsform", [["privat, nicht öffentlich", "privates Recht"], ["öffentlich", "öffentliches Recht"], ["nicht öffentlich", undefined], ["öffentlich oder privat", undefined]]],
      ];
      for (const [programmeId, schritt, field, inputs] of cases) {
        for (const [message, expected] of inputs) {
          const state = { programmeId, schritt, gesamt: 14, antworten: {} };
          const { data } = await answer(state, message, { ...profile, start: "2027-03" });
          // Nach der letzten Frage gäbe es keinen Stand mehr, die Fälle liegen deshalb alle davor
          assert.equal(data.application.antworten[field], expected, `${message} -> ${data.reply}`);
        }
      }
    });

    test("a question during the interview is answered by the model and the open question repeated", async () => {
      langdock.respond(modelJson({ reply: "Eine UE dauert mindestens 45 Minuten.", profile, neueSuche: false, treffer: [] }));
      const state = { programmeId: ESF, schritt: 9, gesamt: 14, antworten: {} };
      const res = await answer(state, "Was ist eine Unterrichtseinheit?");
      assert.equal(res.status, 200);
      assert.equal(langdock.requests.length, 1);
      assert.match(langdock.requests[0].body.instructions, /hat das Programm "ESF-Fachkursförderung/);
      assert.match(res.data.reply, /^Eine UE dauert mindestens 45 Minuten\.\n\nZurück zur Erfassung – Frage 10\/14/);
      assert.equal("application" in res.data, false, "state stays unchanged in the browser");
    });

    test("answers and summary of the interview are never sent to the model", async () => {
      const history = [];
      const say = async (application, message) => {
        const { data } = await answer(application, message);
        history.push({ role: "user", text: message }, { role: "assistant", text: data.reply });
        return data.application;
      };
      const ask = async (message, application = null) => {
        langdock.respond(modelJson({ reply: "Antwort.", profile, neueSuche: false, treffer: [] }));
        const recent = history.slice(-20);
        const res = await chat(app.base, { action: "message", message, profile, history: recent, application });
        assert.equal(res.status, 200);
        const { input, instructions } = langdock.requests[0].body;
        const sent = JSON.stringify(input) + instructions;
        for (const secret of ["Sonnenfeld", "998877", "erika@", "Tablet-Treff Neckar", "1.777"]) assert.ok(!sent.includes(secret), secret);
        assert.equal(input.length, recent.length + 1);
        return input.map((entry) => entry.content);
      };

      history.push({ role: "user", text: "Wir planen einen Digitalkurs." }, { role: "assistant", text: "Gern." });
      const started = await start(IDEE);
      history.push({ role: "user", text: "Antrag erfassen" }, { role: "assistant", text: started.data.reply });
      let state = started.data.application;
      for (const a of ["Träger Sonnenfeld e. V.", "Erika Sonnenfeld", "0711 998877 falsch", "0711 998877", "erika@vhs.de"]) state = await say(state, a);
      const during = await ask("Was ist mit Projekttitel gemeint?", state);
      assert.equal(during[0], "Wir planen einen Digitalkurs.");
      assert.equal(during[2], "Antrag erfassen");
      assert.match(during.at(-2), /Frage 5\/10: Wie soll das Projekt heißen/);

      for (const a of ["Tablet-Treff Neckar", "März 2027", "Dezember 2027", "60", "ja", "1.777"]) state = await say(state, a);
      assert.equal(state, null);
      assert.match(history.at(-1).text, /Erika Sonnenfeld/);
      history.push({ role: "user", text: "Danke, wie geht es weiter" }, { role: "assistant", text: "So." });
      const after = await ask("Welche Frist gilt?");
      assert.ok(after.includes("Danke, wie geht es weiter"), "messages after the interview stay");

      // Gekürzter Verlauf: Vor der ersten Antwort fehlt die Frage
      history.splice(0, history.findIndex((entry) => entry.text === "0711 998877"));
      assert.equal((await ask("Welche Frist gilt?"))[0], "[Antragsangabe ausgeblendet]");
    });

    test("an unknown programme cannot be started", async () => {
      const res = await start("gibt-es-nicht");
      assert.equal(res.status, 404);
    });
  });

  test("selectProgramme with an unknown ID returns 404 without calling Langdock", async () => {
    langdock.respond(modelJson({ reply: "darf nicht kommen" }));
    const res = await chat(app.base, { action: "selectProgramme", programmeId: "gibt-es-nicht" });
    assert.equal(res.status, 404);
    assert.match(res.data.error, /nicht im Katalog/);
    assert.equal(langdock.requests.length, 0);
  });

  test("invalid requests return 400 without calling Langdock", async () => {
    langdock.respond(modelJson({ reply: "darf nicht kommen" }));
    const invalid = [
      ["kein JSON", "{kaputt", true],
      ["unbekannte Aktion", { action: "loeschen" }],
      ["leere Nachricht", { action: "message", message: "   " }],
      ["zu lange Nachricht", { action: "message", message: "x".repeat(4001) }],
      ["Start im falschen Format", { action: "message", message: "Hallo", profile: { ...profile, start: "März 2027" } }],
      ["Eigenanteil über 100 %", { action: "message", message: "Hallo", profile: { ...profile, eigenanteil: 150 } }],
      ["unbekanntes Profilfeld", { action: "message", message: "Hallo", profile: { ...profile, foo: 1 } }],
    ];
    for (const [name, body, raw] of invalid) {
      const res = await chat(app.base, body, raw);
      assert.equal(res.status, 400, name);
      assert.equal(typeof res.data.error, "string", name);
    }
    assert.equal(langdock.requests.length, 0);
  });

  describe("abuse protection", () => {
    test("oversized history, answers and bodies are rejected without calling Langdock", async () => {
      langdock.respond(modelJson({ reply: "ok", profile, neueSuche: false, treffer: [] }));
      const entry = (text) => ({ role: "user", text });
      const cases = [
        ["Verlaufseintrag über 2.000 Zeichen", { action: "message", message: "Hallo", history: [entry("x".repeat(2001))] }, 400],
        ["mehr als 20 Verlaufseinträge", { action: "message", message: "Hallo", history: Array.from({ length: 21 }, () => entry("x")) }, 400],
        ["mehr als 30 Antworten im Interview", {
          action: "message",
          message: "Hallo",
          application: { programmeId: ESF, schritt: 0, gesamt: 14, antworten: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`f${i}`, "x"])) },
        }, 400],
        ["Anfrage über 100 KB", { action: "message", message: "Hallo", profile: { ...profile, vorhaben: "x".repeat(100_001) } }, 413],
      ];
      for (const [name, body, status] of cases) {
        const res = await chat(app.base, body);
        assert.equal(res.status, status, name);
      }
      const atLimit = await chat(app.base, { action: "message", message: "Hallo", history: Array.from({ length: 20 }, () => entry("y".repeat(2000))), profile });
      assert.equal(atLimit.status, 200, "20 entries with 2,000 characters are allowed");
      assert.equal(langdock.requests.length, 1);
    });

    test("requests from foreign websites are rejected, own and allowed origins pass", async () => {
      langdock.respond(modelJson({ reply: "ok", profile, neueSuche: false, treffer: [] }));
      const body = { action: "message", message: "Hallo", profile };
      const foreign = await chat(app.base, body, false, { origin: "https://evil.example" });
      assert.equal(foreign.status, 403);
      assert.match(foreign.data.error, /nur über den Förderfinder/);
      assert.equal(langdock.requests.length, 0);
      assert.equal((await chat(app.base, body, false, { origin: app.base })).status, 200);
      assert.equal((await chat(app.base, body, false, { origin: "https://www.vhs-bw.de" })).status, 200);
    });

    test("more than 20 requests per minute from one IP get 429", async () => {
      const ip = { "x-forwarded-for": "198.51.100.20" };
      for (let i = 1; i <= 20; i++) {
        assert.equal((await chat(app.base, { action: "kaputt" }, false, ip)).status, 400, `request ${i}`);
      }
      const limited = await chat(app.base, { action: "kaputt" }, false, ip);
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("retry-after")) > 0);
      assert.match(limited.data.error, /Zu viele Anfragen/);
      assert.equal((await chat(app.base, { action: "kaputt" })).status, 400, "other IPs are not affected");
    });
  });

  describe("AI outage returns 503 with the catalogue", () => {
    const cases = [
      ["Langdock rejects the key (401)", [{ status: 401 }]],
      ["Langdock server error (500)", [{ status: 500 }]],
      ["connection dropped", [{ drop: true }]],
      ["model returns invalid JSON", [{ status: 200, text: "kein json" }]],
      ["model returns an invalid profile", [modelJson({ reply: "x", profile: { ...profile, eigenanteil: 150 }, neueSuche: false, treffer: [] })]],
    ];
    for (const [name, replies] of cases) {
      test(name, async () => {
        langdock.respond(...replies);
        assertUnavailable(await chat(app.base, { action: "message", message: "Hallo", profile }), profile);
      });
    }

    test("Langdock never answers: the time budget covers retries", async () => {
      langdock.respond({ hang: true });
      const started = performance.now();
      const res = await chat(app.base, { action: "message", message: "Hallo", profile });
      assertUnavailable(res, profile);
      assert.ok(performance.now() - started < 10_000);
      assert.equal(langdock.requests.length, 1);
      const closed = (id) => res.data.catalog.find((entry) => entry.id === id).geschlossen;
      assert.equal(closed("gemeinsam-engagiert-in-bw-v"), "Antragsfrist am 01.10.2026 abgelaufen");
      assert.equal(closed(CLOSED_BY_PAGE), "laut Programmseite derzeit kein offener Aufruf");
      assert.equal(closed(ESF), null);
    });

    test("also for selectProgramme", async () => {
      langdock.respond({ status: 500 });
      assertUnavailable(await chat(app.base, { action: "selectProgramme", programmeId: ESF, profile }), profile);
    });
  });

  if (process.env.TEST_BROWSER === "1") {
    describe("funding workspace in Chromium", () => {
      let browser;
      const programmeName = catalog.find((p) => p.id === ESF).titel;

      before(async () => {
        const { chromium } = await import("playwright");
        browser = await chromium.launch({ timeout: 15_000 });
      });
      after(async () => {
        await browser?.close();
      });

      async function openWorkspace(t) {
        const page = await browser.newPage();
        t.after(() => page.close());
        page.setDefaultTimeout(10_000);
        await page.goto(app.base);
        return page;
      }

      test("finds a programme, prepares the checklist and starts the interview", async (t) => {
        langdock.respond(
          modelJson({
            reply: "Wann soll das Projekt starten?",
            profile,
            neueSuche: true,
            treffer: [{ programmeId: ESF, status: "passend", begruendung: "Passt zum Vorhaben.", offenePunkte: [], anpassung: null }],
          }),
          checklist([]),
        );
        const page = await openWorkspace(t);
        const chatLog = page.getByRole("log", { name: "Chatverlauf" });
        const programme = page.getByRole("article").filter({
          has: page.getByRole("heading", { name: programmeName, exact: true }),
        });

        await page.getByRole("textbox", { name: "Ihre Nachricht" }).fill(profile.vorhaben);
        await page.getByRole("button", { name: "Senden", exact: true }).click();
        await chatLog.getByText("Wann soll das Projekt starten?", { exact: true }).waitFor();
        await programme.getByRole("button", { name: "Antrag vorbereiten" }).click();
        await chatLog.getByText(/Antragsportal ELAN/).waitFor();
        await page.getByRole("button", { name: "Antrag erfassen", exact: true }).click();
        await chatLog.getByText(/Frage 1\/14: Wie lautet der Name des Antragstellers/).waitFor();
        assert.equal(langdock.requests.length, 2);
      });

      test("restores the saved state after a reload, drops it after seven days and on reset", async (t) => {
        langdock.respond(
          modelJson({
            reply: "Hier ist Ihr Treffer.",
            profile,
            neueSuche: true,
            treffer: [{ programmeId: ESF, status: "passend", begruendung: "Passt.", offenePunkte: [], anpassung: null }],
          }),
          checklist([]),
        );
        const page = await openWorkspace(t);
        const chatLog = page.getByRole("log", { name: "Chatverlauf" });
        const send = async (text) => {
          await page.getByRole("textbox", { name: "Ihre Nachricht" }).fill(text);
          await page.getByRole("button", { name: "Senden", exact: true }).click();
        };
        await send(profile.vorhaben);
        await page.getByRole("button", { name: "Antrag vorbereiten" }).click();
        await page.getByRole("button", { name: "Antrag erfassen", exact: true }).click();
        await chatLog.getByText(/Frage 1\/14/).waitFor();
        await send("Volkshochschule Heilbronn e. V.");
        await chatLog.getByText(/Frage 2\/14/).waitFor();

        await page.reload();
        await chatLog.getByText("Hier ist Ihr Treffer.").waitFor();
        await page.getByText("Antrag erfassen: Frage 2 von 14").waitFor();
        await page.getByRole("button", { name: "Im Chat ausgewählt" }).waitFor();
        assert.match(await page.locator("dl").textContent(), /15\.000,00/);
        await send("Kirchbrunnenstraße 12, 74072 Heilbronn");
        await chatLog.getByText(/Frage 3\/14/).waitFor();

        const key = "vhs-foerderfinder:stand";
        const stored = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
        const age = (days) => page.evaluate(([k, ms]) => {
          const session = JSON.parse(localStorage.getItem(k));
          localStorage.setItem(k, JSON.stringify({ ...session, savedAt: Date.now() - ms }));
        }, [key, days * 24 * 60 * 60 * 1000]);
        assert.equal((await stored()).application.antworten.traeger, "Volkshochschule Heilbronn e. V.");

        await age(6);
        const { savedAt } = await stored();
        await page.reload();
        await chatLog.getByText(/Frage 3\/14/).waitFor();
        assert.equal((await stored()).savedAt, savedAt, "opening the page does not extend the period");

        page.once("dialog", (dialog) => dialog.dismiss());
        await page.getByRole("button", { name: "Neu beginnen" }).click();
        assert.ok(await stored(), "cancelling keeps the state");
        const backup = JSON.stringify(await stored());
        page.once("dialog", (dialog) => dialog.accept());
        await page.getByRole("button", { name: "Neu beginnen" }).click();
        await chatLog.getByText(/Frage 3\/14/).waitFor({ state: "detached" });
        assert.equal(await stored(), null);

        for (const [name, value] of [["expired", backup], ["unreadable", "{kaputt"]]) {
          await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
          if (name === "expired") await age(8);
          await page.reload();
          await page.waitForFunction((k) => localStorage.getItem(k) === null, key);
          assert.equal(await chatLog.locator(".message").count(), 1, name);
        }
      });

      test("shows the catalogue when the model service is unavailable", async (t) => {
        langdock.respond({ status: 401 });
        const page = await openWorkspace(t);
        const programmes = page.getByRole("region", { name: "Förderprogramme" });

        await page.getByRole("textbox", { name: "Ihre Nachricht" }).fill(profile.vorhaben);
        await page.getByRole("button", { name: "Senden", exact: true }).click();
        await programmes.getByRole("status").filter({ hasText: /Die KI-Bewertung ist gerade nicht verfügbar/ }).waitFor();
        await programmes.getByRole("heading", { name: programmeName, exact: true }).waitFor();
        assert.equal(await programmes.getByRole("article").count(), catalog.length);
        await programmes.getByText("Nicht verfügbar: Antragsfrist am 01.10.2026 abgelaufen").waitFor();
      });
    });
  }
});

describe("POST /api/chat without an API key", { timeout: 180_000 }, () => {
  const langdock = fakeLangdock();
  const dir = mkdtempSync(join(tmpdir(), "foerderfinder-no-key-"));
  const file = join(dir, "database.sqlite");
  let app;

  before(async () => {
    const port = await langdock.listen();
    copyFileSync(COMMITTED_DB, file);
    // Leerer Schlüssel überschreibt einen Wert aus .env.local
    app = await startApp({ LANGDOCK_API_KEY: "", LANGDOCK_BASE_URL: `http://127.0.0.1:${port}`, FOERDER_DB_FILE: file });
  });
  after(async () => {
    await app?.stop();
    await langdock.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("the homepage serves the chat controls without an API key", async () => {
    const response = await fetch(app.base, { signal: AbortSignal.timeout(15_000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1[^>]*>Förderfinder<\/h1>/);
    assert.match(html, /<textarea\b/);
    assert.match(html, /<button[^>]*type="submit"[^>]*>Senden<\/button>/);
  });

  test("returns 503 with the catalogue and never calls Langdock", async () => {
    langdock.respond(modelJson({ reply: "darf nicht kommen" }));
    const res = await chat(app.base, { action: "message", message: "Hallo" });
    assertUnavailable(res);
    assert.equal(langdock.requests.length, 0);
  });

  test("catalogue updates reach the fallback and application interview without restarting Next", async () => {
    const db = openFundingDb(file, false);
    const title = "ESF-Fachkursförderung (Teständerung)";
    db.prepare("UPDATE programme SET daten = json_set(daten, '$.titel', ?) WHERE id = ?").run(title, ESF);
    db.close();

    const res = await chat(app.base, { action: "message", message: "Hallo" });
    assertUnavailable(res);
    assert.equal(res.data.catalog.find((entry) => entry.id === ESF).titel, title);
    const interview = await chat(app.base, { action: "startApplication", programmeId: ESF, profile });
    assert.equal(interview.status, 200);
    assert.ok(interview.data.reply.includes(title));
  });

  test("returns a catalogue error if the database is missing", async () => {
    rmSync(file);
    const res = await chat(app.base, { action: "message", message: "Hallo" });
    assert.equal(res.status, 503);
    assert.match(res.data.error, /Förderkatalog ist gerade nicht verfügbar/);
    assert.equal(res.data.catalog, undefined);
    assert.equal(langdock.requests.length, 0);
  });
});
