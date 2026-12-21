import type { CatalogEntry } from "@/lib/chat/contract";
import { fundingDbPath, openFundingDb, readProgrammes } from "./funding-db.mjs";
import { scraperInfo } from "./scraper-db";

type Source =
  | { typ: "excel"; datei: string; blatt: string; zeile: number }
  | { typ: "dokument"; datei: string }
  | { typ: "web"; titel: string; stand: string; url: string };

export type Programme = {
  id: string;
  titel: string;
  kurzname: string | null;
  foerdergeber: string | null;
  ebene: string | null;
  foerdergebiet: string | null;
  fachbereiche: string[];
  kurzbeschreibung: string | null;
  foerderung: {
    projektbudget: string | null;
    minEur: number | null;
    maxEur: number | null;
    art: string | null;
    eigenanteil: { mindestProzent: number | null; erforderlich: boolean | null; beleg: string | null };
  };
  frist: CatalogEntry["frist"] & { beleg: string | null };
  links: { programmwebsite: string | null; projektbeispiele: string | null };
  kontakt: { name: string; email: string } | null;
  anmerkungen: string | null;
  unterlagen: { einreichung: string; antrag: string[]; bereithalten: string[]; nachBewilligung: string[] } | null;
  quellen: Source[];
};

export type Catalogue = ReadonlyMap<string, Programme>;

/** Liest den Katalog einmal pro Anfrage, damit auch die Trefferprüfung denselben Stand nutzt. */
export function loadCatalogue(): Catalogue {
  const db = openFundingDb(fundingDbPath());
  try {
    const programmes: Programme[] = readProgrammes(db);
    return new Map(programmes.map((programme) => [programme.id, programme]));
  } finally {
    db.close();
  }
}

const germanDate = (iso: string) => iso.split("-").reverse().join(".");

export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Ob man sich noch bewerben kann. Grundlage ist der Katalog. Eine geprüfte Angabe von der
 * Programmseite (Scraper-Datenbank) kann ein Programm zusätzlich schließen, aber nie öffnen.
 * Unbekannte Fristen gelten als offen.
 */
export function availability(programme: Programme, date = today()): { verfuegbar: boolean; grund: string | null } {
  if (programme.frist.status === "kein_aufruf") return { verfuegbar: false, grund: "derzeit kein Förderaufruf" };
  if (programme.frist.status === "datum" && programme.frist.datum && programme.frist.datum < date) {
    return { verfuegbar: false, grund: `Antragsfrist am ${germanDate(programme.frist.datum)} abgelaufen` };
  }
  const page = scraperInfo(programme.id)?.angaben;
  if (page?.frist.status === "kein_aufruf" || page?.aufruf.offen === false) {
    return { verfuegbar: false, grund: "laut Programmseite derzeit kein offener Aufruf" };
  }
  if (page?.frist.status === "datum" && page.frist.datum && page.frist.datum < date) {
    return { verfuegbar: false, grund: `Antragsfrist laut Programmseite am ${germanDate(page.frist.datum)} abgelaufen` };
  }
  return { verfuegbar: true, grund: null };
}

export function seitenstand(programmeId: string) {
  return scraperInfo(programmeId)?.seitenstand ?? null;
}

/** Alle Einträge für die Anzeige, wenn die KI nicht erreichbar ist. */
export function catalogEntries(catalogue: Catalogue): CatalogEntry[] {
  return Array.from(catalogue.values(), (p) => ({
    id: p.id,
    titel: p.titel,
    foerdergeber: p.foerdergeber ?? null,
    ebene: p.ebene ?? null,
    foerdergebiet: p.foerdergebiet ?? null,
    fachbereiche: p.fachbereiche ?? [],
    kurzbeschreibung: p.kurzbeschreibung ?? null,
    frist: { status: p.frist.status, datum: p.frist.datum ?? null },
    geschlossen: availability(p).grund,
    url: p.links.programmwebsite ?? null,
    seitenstand: seitenstand(p.id),
  }));
}

/** Katalog ohne Kontakt- und Herkunftsangaben, als Kontext für die Suche. */
export function catalogForSearch(catalogue: Catalogue) {
  return Array.from(catalogue.values(), (p) => {
    const page = scraperInfo(p.id)?.angaben;
    const entry: Partial<Programme> & {
      programmwebsite: string | null;
      verfuegbarkeit: ReturnType<typeof availability>;
      programmseite?: object;
    } = {
      ...p,
      programmwebsite: p.links.programmwebsite ?? null,
      verfuegbarkeit: availability(p),
    };
    // Geprüfte Angaben von der Programmseite mit Abrufdatum, zusätzlich zum Katalog.
    if (page) {
      entry.programmseite = {
        abgerufenAm: page.abgerufenAm.slice(0, 10),
        frist: page.frist,
        aufruf: page.aufruf,
        foerderbetrag: page.foerderbetrag,
        unterlagen: page.unterlagen,
      };
    }
    delete entry.kontakt;
    delete entry.quellen;
    delete entry.links;
    return entry;
  });
}
