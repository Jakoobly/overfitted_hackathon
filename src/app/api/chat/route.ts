import { NextResponse } from "next/server";
import {
  chatRequestSchema,
  type ChatError,
  type ChatResponse,
  type ChatUnavailable,
  type Profile,
} from "@/lib/chat/contract";
import { catalogEntries, loadCatalogue, type Catalogue } from "@/lib/server/catalog";
import { answerStep, currentQuestion, isQuestion, startApplication, UnknownApplicationError } from "@/lib/server/application";
import { handleMessage, handleSelectProgramme, UnknownProgrammeError } from "@/lib/server/chat";
import { clientIp, MAX_BODY_BYTES, originAllowed, rateLimit } from "@/lib/server/request-guard";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Zeit für alle KI-Aufrufe einer Anfrage. Muss unter maxDuration bleiben, damit der Katalog als Ersatz noch ankommt. */
const AI_TIMEOUT_MS = Number(process.env.CHAT_AI_TIMEOUT_MS) || 50_000;

const fail = (status: number, error: string) => NextResponse.json<ChatError>({ error }, { status });

/** 503 Service Unavailable: KI gestört, Katalog trotzdem anzeigen. */
function aiUnavailable(profile: Profile, catalogue: Catalogue) {
  const catalog = catalogEntries(catalogue);
  return NextResponse.json<ChatUnavailable>(
    {
      error: "Die KI-Anbindung ist gerade gestört.",
      code: "KI_NICHT_ERREICHBAR",
      reply:
        "Es gibt aktuell ein Problem mit der Anbindung an unseren KI-Dienst (Fehler 503 – Dienst nicht verfügbar). " +
        "Ich kann Ihre Nachricht deshalb gerade nicht auswerten. " +
        `Daneben sehen Sie alle ${catalog.length} Förderprogramme aus unserem Katalog. ` +
        "Bitte versuchen Sie es in ein paar Minuten noch einmal.",
      profile,
      catalog,
    },
    { status: 503, headers: { "Retry-After": "60" } },
  );
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return fail(403, "Anfragen sind nur über den Förderfinder selbst möglich.");

  const retryAfter = rateLimit(clientIp(request));
  if (retryAfter) {
    return NextResponse.json<ChatError>(
      { error: `Zu viele Anfragen in kurzer Zeit. Bitte warten Sie ${retryAfter} Sekunden und versuchen Sie es dann erneut.` },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return fail(413, "Die Anfrage ist zu groß.");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return fail(413, "Die Anfrage ist zu groß.");

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "Die Anfrage ist kein gültiges JSON.");
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) return fail(400, `Ungültige Anfrage: ${parsed.error.issues[0]?.message ?? "unbekannter Fehler"}`);
  const req = parsed.data;

  let catalogue: Catalogue;
  try {
    catalogue = loadCatalogue();
  } catch (error) {
    console.error("chat route: Katalogdatenbank nicht verfügbar", error);
    return fail(503, "Der Förderkatalog ist gerade nicht verfügbar. Bitte versuchen Sie es später erneut.");
  }

  const signal = AbortSignal.timeout(AI_TIMEOUT_MS);
  try {
    if (req.action === "startApplication") return NextResponse.json<ChatResponse>(startApplication(req.programmeId, req.profile, catalogue));
    if (req.action === "selectProgramme") return NextResponse.json<ChatResponse>(await handleSelectProgramme(req, catalogue, signal));

    const { application, ...message } = req;
    if (!application) return NextResponse.json<ChatResponse>(await handleMessage(message, catalogue, signal));
    if (!isQuestion(req.message)) return NextResponse.json<ChatResponse>(answerStep(application, req.message, req.profile, catalogue));

    // Zwischenfrage während der Erfassung: beantworten, dann die offene Frage wiederholen
    const answer = await handleMessage({ ...message, selectedProgrammeId: application.programmeId }, catalogue, signal);
    return NextResponse.json<ChatResponse>({
      ...answer,
      reply: `${answer.reply}\n\nZurück zur Erfassung – ${currentQuestion(application, answer.profile)}`,
    });
  } catch (error) {
    if (error instanceof UnknownProgrammeError || error instanceof UnknownApplicationError) {
      return fail(404, "Dieses Förderprogramm ist nicht im Katalog.");
    }
    // Fehlender Schlüssel, Netzwerk, Zeitüberschreitung, Langdock-Fehler oder ungültige Modellausgabe
    console.error("chat route: KI nicht erreichbar", error);
    return aiUnavailable(req.profile, catalogue);
  }
}
