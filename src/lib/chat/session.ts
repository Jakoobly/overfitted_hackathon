// Speichert den Arbeitsstand im Browser (localStorage), damit er ein Neuladen übersteht.
// Er enthält Kontaktdaten aus dem Antragsinterview und verfällt deshalb nach SESSION_DAYS.
import { z } from "zod";
import { applicationStateSchema, matchStatusSchema, profileSchema } from "./contract";

const KEY = "vhs-foerderfinder:stand";
export const SESSION_DAYS = 7;
const MAX_AGE_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

const sessionSchema = z.object({
  /** Zeitpunkt der letzten Änderung in Millisekunden. */
  savedAt: z.number(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string() })).min(1),
  profile: profileSchema.optional(),
  matches: z
    .array(
      z.object({
        programmeId: z.string(),
        titel: z.string(),
        status: matchStatusSchema,
        begruendung: z.string(),
        offenePunkte: z.array(z.string()),
        anpassung: z.string().nullable(),
        url: z.string().nullable(),
        seitenstand: z.object({ geprueftAm: z.string(), geaendertAm: z.string().nullable() }).nullable(),
      }),
    )
    .nullable(),
  selectedProgramme: z.object({ id: z.string(), titel: z.string() }).optional(),
  application: applicationStateSchema.nullable(),
});
export type Session = Omit<z.infer<typeof sessionSchema>, "savedAt">;

/** Gespeicherter Stand oder null. Abgelaufene und unlesbare Stände werden gelöscht. */
export function loadSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    try {
      const session = sessionSchema.parse(JSON.parse(raw));
      if (Date.now() - session.savedAt < MAX_AGE_MS) return session;
    } catch {
      // Ungültiges JSON oder Format einer älteren Version
    }
    window.localStorage.removeItem(KEY);
  } catch {
    // Speicher im Browser gesperrt: ohne gespeicherten Stand arbeiten
  }
  return null;
}

/** false, wenn der Browser das Speichern nicht zulässt oder der Speicher voll ist. */
export function saveSession(session: Session): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...session, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

export function clearSession() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Speicher gesperrt: es liegt nichts vor
  }
}
