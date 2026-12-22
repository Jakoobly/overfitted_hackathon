# Übergabe an die VHS

## Förderfinder lokal starten

Im Repo-Ordner `npm ci` ausführen, den Langdock-Zugang in `.env.local` einrichten und mit `npm run dev` starten. Unter `http://localhost:3000` die Projektidee, Zielgruppe und den Standort der VHS in den Chat eingeben und **Senden** wählen. Das startet die Suche im Förderkatalog aus der mitgelieferten Datei `data/database.sqlite`. „Antrag vorbereiten“ fügt die Checkliste für das ausgewählte Programm zum Chat hinzu. Für den Funktionstest „Welche Unterlagen brauchen wir?“ eingeben und prüfen, ob sich die Antwort auf das ausgewählte Programm bezieht. Falls mehrere Treffer vorliegen, ein anderes Programm wählen und die Frage wiederholen.

Im Chat sendet **Enter** die Nachricht. **Umschalt+Enter** fügt einen Zeilenumbruch ein. Die Nachricht erscheint sofort im Verlauf. Darunter steht „Der Förderfinder antwortet …“, bis die Antwort eintrifft. Der Verlauf wächst bis zu einer vom Browserfenster abhängigen Maximalhöhe, sodass das ganze Chatfenster mit Überschrift, Schnellantworten und Eingabefeld auf den Bildschirm passt (geprüft bei 700, 845 und 1000 px Fensterhöhe). Danach scrollen die Nachrichten innerhalb des Chatfensters oberhalb des Eingabefelds. Schlägt der Versand fehl, steht der Text wieder im Eingabefeld.

### Nur offene Programme und künftige Projekte

Der Förderfinder sucht nur Programme, für die man sich laut Katalog jetzt noch bewerben kann. Programme mit `frist.status = "kein_aufruf"` oder einer Frist vor dem heutigen Datum zeigt der Server nie als Treffer an, auch wenn das Modell sie vorschlägt (Stand 19. November 2026: „Gemeinsam engagiert in BW V“, Frist 01.10.2026, und „Wandel der Arbeit“, kein Aufruf). Programme mit unbekannter Frist gelten als offen. Liegt der genannte Projektbeginn vor dem aktuellen Monat, z. B. „letztes Jahr“, verwirft der Server den Start, zeigt keine Treffer und fragt nach einem künftigen Starttermin. Die Eckdaten-Ansicht lässt nur Monate ab dem aktuellen Monat zu.

### Antragsangaben erfassen

Nach „Antrag vorbereiten“ fragt der Chat über den Button „Antrag erfassen“ über dem Eingabefeld die Antragsangaben Frage für Frage ab. Während der Erfassung stehen dort „Überspringen“, „Zurück“ und „Abbrechen“ als fertige Antworten bereit. Für die ESF-Fachkursförderung stammen die 14 Fragen aus dem Antragsvordruck (Stand November 2026), mit Prüfung von 8 bis 160 Unterrichtseinheiten, höchstens 6.000 Euro Kursgebühr und Kursbeginn in der Förderrunde 01.09.2026 bis 31.08.2027. Am Ende berechnet der Chat den Zuschuss (45 %) und warnt unter 10.000 Euro. Für alle anderen Programme gibt es 10 allgemeine Fragen. Falsche Formate fragt der Server mit Beispiel erneut ab. Die Angaben liegen nur im Browser (siehe „Gespeicherter Stand im Browser“). Chatantworten sind auf etwa 60 Wörter begrenzt, ausführlicher nur auf Nachfrage.

### Gespeicherter Stand im Browser

Chatverlauf, Projekteckdaten, Treffer, Programmauswahl und Antragsangaben bleiben nach dem Neuladen erhalten. Sie liegen unverschlüsselt im `localStorage` des verwendeten Browsers unter `vhs-foerderfinder:stand`, einschließlich Name, Telefonnummer und E-Mail der Ansprechperson. Der Server speichert sie nicht, erhält sie aber mit jeder Chatanfrage. An Langdock gehen die Antworten der Antragserfassung und ihre Zusammenfassung nicht, der Server blendet sie im Verlauf aus. Was jemand in eine freie Nachricht oder eine Zwischenfrage mit „?“ schreibt, geht weiterhin an Langdock. Den Vertrag zur Auftragsverarbeitung mit Langdock klärt die VHS vor dem Betrieb. Sieben Tage nach der letzten Nachricht verfällt der Stand und wird beim nächsten Öffnen der Seite gelöscht. **Neu beginnen** löscht ihn nach einer Rückfrage sofort. An gemeinsam genutzten Geräten sollte man das zum Schluss tun, darauf weist die Oberfläche hin. Andere Geräte und Browser sehen den Stand nicht. Bei mehreren offenen Tabs bleibt der zuletzt geänderte Stand gespeichert. Ob die VHS den Speicher in ihrer Datenschutzerklärung nennen muss, ist vor der Veröffentlichung zu klären.

### Schutz vor Missbrauch

`POST /api/chat` nimmt nur Anfragen von der eigenen Seite an (403 sonst). Weitere Seiten, etwa bei einer Einbettung, trägt man in `CHAT_ALLOWED_ORIGINS` ein. Pro IP sind 20 Anfragen pro Minute erlaubt, danach kommt 429 mit Wartezeit, die der Chat anzeigt. Anfragen über 100 KB, mehr als 20 Verlaufseinträge oder Einträge über 2.000 Zeichen werden abgelehnt, die Oberfläche kürzt den Verlauf vorher. Einschränkungen: Das Limit zählt im Arbeitsspeicher je Serverinstanz und ist auf Vercel mit mehreren Instanzen nur ungefähr. Skripte können den Origin-Header fälschen, für sie greift nur das Limit pro IP. Für einen dauerhaften öffentlichen Betrieb zusätzlich ein Ausgabenlimit für den Schlüssel im Langdock-Workspace setzen.

### Automatische Prüfungen

- Am 11. Dezember 2026 startete der Entwicklungsserver unter Windows mit HTTP 200 für die Startseite. `turbopack.root` legt den Repo-Ordner fest. Der Start mit einer zusätzlichen `package-lock.json` im Benutzerordner lief ohne Turbopack-Warnung. `npm run typecheck` war erfolgreich.
- GitHub Actions führt auf Node.js 22 und 24 bei Pushes und Pull Requests für `main` Lint, Typprüfung, Produktionsbuild und Tests aus. Die Tests prüfen die Startseite, die Chat-Route mit simuliertem Langdock, die Kataloganzeige bei KI-Ausfall, den Missbrauchsschutz, den Katalogimport und die statischen Mockups. Im Produktionsbuild prüfen sie zusätzlich, ob der Dateitrace der Chat-Route `data/database.sqlite` für das Deployment erfasst. Die Datumsprüfungen im Chat verwenden ein festes Testdatum.
- Lokal startet `npm test` einen Entwicklungsserver. Vorher einen laufenden `next dev` im selben Ordner beenden. Für die Produktionsprüfung zuerst `npm run build` ausführen und dann `TEST_NEXT_MODE=start npm test` verwenden. In PowerShell vor `npm.cmd test` die Variable mit `$env:TEST_NEXT_MODE = "start"` setzen und danach mit `Remove-Item Env:TEST_NEXT_MODE` aus der Sitzung entfernen.
- Im CI-Job für Node.js 24 öffnet Playwright den Produktionsbuild in Chromium. Die Browsertests senden eine Chatnachricht, wählen ein Förderprogramm, prüfen die Antragscheckliste und starten das Interview. Ein zweiter Test prüft die Kataloganzeige bei Ausfall der KI. Beide nutzen simulierte Langdock-Antworten. Lokal einmal `npx playwright install --only-shell chromium` ausführen und die Produktionsprüfung mit `TEST_NEXT_MODE=start TEST_BROWSER=1 npm test` starten. In PowerShell vor `npm.cmd test` zusätzlich `$env:TEST_BROWSER = "1"` setzen und danach mit `Remove-Item Env:TEST_BROWSER` entfernen.
- Am 11. Dezember 2026 unter Windows mit Node.js 24 geprüft. Lint, Typprüfung und Produktionsbuild waren erfolgreich. Alle 46 Tests am Produktionsbuild bestanden, einschließlich der zwei Chromium-Tests.
- Am 21. Dezember 2026 unter Windows mit Node.js 24 geprüft. Lint, Typprüfung, Produktionsbuild und alle 48 Tests ohne Chromium waren erfolgreich. Langdock war dabei simuliert.
- `npm run smoke:chat` spielt bei laufender App (`npm run dev`, oder `SMOKE_URL=<App-URL>`) den Demo-Ablauf live mit dem echten Schlüssel durch: Projektbeschreibung mit Rückfrage, „Antrag vorbereiten“, Frage nach den Unterlagen und Korrektur des Standorts auf Bayern. Verbraucht Tokens, deshalb nur vor Demo oder Übergabe ausführen. Am 19. November 2026 zweimal vollständig bestanden. Die Treffer schwanken zwischen den Läufen (z. B. nach der Korrektur auf Bayern einmal keine, einmal drei bundesweite Programme). Bei einem Fehlschlag die ausgegebenen Antworten lesen und den Lauf wiederholen.

## Projekteckdaten korrigieren

Über den Förderprogrammen stehen Vorhaben, Zielgruppe, Bundesland, Budget und Projektstart. Fehlende Angaben erscheinen als „Noch offen“. **Bearbeiten** öffnet das Formular. **Abbrechen** verwirft den Entwurf. **Erneut prüfen** sendet die geänderten Eckdaten mit dem übrigen Projektprofil an den Förderfinder.

Sobald die API eine neue Trefferliste liefert, übernimmt die Oberfläche die Eckdaten, aktualisiert die Treffer und hebt die Programmauswahl auf. Der bisherige Chatverlauf bleibt sichtbar. Liefert die API einen Fehler oder keine neue Trefferliste, bleibt das Formular mit dem Entwurf zur Wiederholung geöffnet. Eine leere Trefferliste gilt als abgeschlossene Prüfung ohne Treffer.

Am 19. November 2026 in Chrome geprüft. Mit dem Demo-Beispiel und Langdock verschwand die ESF-Fachkursförderung Baden-Württemberg nach dem Wechsel auf Bayern. Der Chatverlauf blieb sichtbar und die Programmauswahl wurde aufgehoben. Abbrechen, Wiederholen nach HTTP 503 und nach einer Antwort ohne Trefferliste sowie die Anzeige einer leeren Trefferliste wurden lokal geprüft.

## Langdock-Zugang

**Der Demo-Schlüssel ist nur für den Hackathon am 19. November 2026 vorgesehen. Er läuft am 20. November 2026 ab.** Für weitere Tests und den Betrieb stellt die zuständige Person im VHS-Langdock-Workspace einen neuen Workspace-Schlüssel mit Berechtigung für die Completion API bereit.

Am 19. November 2026 wurde `gpt-5.1` mit dem Demo-Schlüssel geprüft. Im lokalen Browser-Test führten eine freie Projektbeschreibung und das damalige Demo-Beispiel zu Katalogtreffern und einer gezielten Rückfrage. Nach „Antrag vorbereiten“ erschienen Checklisten im Chat. Die freie Unterlagenfrage bezog sich vor und nach dem Programmwechsel auf den jeweils ausgewählten Treffer. Bei fehlenden Katalogangaben verwies der Chat an die Förderstelle oder die Programmwebsite. Für die ESF-Fachkursförderung Baden-Württemberg nannte er nach der Ergänzung die belegten Antragsunterlagen. [API-Vertrag und Beispiele](api-chat.md)

## Programmseiten aktuell halten

`npm run scrape` liest die aktiven Programmseiten aus der SQLite-Datenbank und speichert dort auch Abrufe und Extraktionen. `npm run import:catalog` legt die Datenbank bei Bedarf an. Das Repository enthält `data/database.sqlite` mit Katalog, Abrufen und Prüfentscheidungen. Import, Scraper-Läufe und Freigaben im Team absprechen und vor dem Commit beenden, da Git parallele Änderungen an der Binärdatei nicht zusammenführen kann. Der Server übernimmt neue Abrufe und Freigaben innerhalb einer Minute.

- Jede Programmkarte zeigt „Programmseite geprüft am …“, nach einer erkannten Änderung zusätzlich „geändert am …“.
- Nur Extraktionen, die ein Mensch freigegeben hat und deren Zitate wörtlich im Seitentext stehen, fließen in die Suche ein. Sie können ein Programm schließen (kein offener Aufruf, Frist abgelaufen), aber nie öffnen. Ablauf: `npm run scrape -- --extract` (braucht den Langdock-Schlüssel, verbraucht Tokens), dann `npm run scrape -- --report --details` lesen, dann `npm run review -- <ID> geprueft` oder `npm run review -- <ID> verworfen`. `npm run review` ohne Argumente listet offene Extraktionen.
- Für einen anderen Speicherort `FOERDER_DB_FILE` in `.env.local` oder in der Serverumgebung setzen (relativ zum App-Ordner oder absolut). App, Import, Scraper und Prüfung verwenden denselben Pfad. Fehlt die Datenbank oder ist der Katalog darin nicht lesbar, liefert der Chat HTTP 503 mit einer Meldung zum Förderkatalog.
- Bricht eine Seite beim Laden ab, speichert der Scraper für sie einen Fehler und ruft die übrigen Seiten weiter ab.
- `SCRAPER_CONTACT` in `.env.local` mit einer Team- oder VHS-Adresse setzen, damit Seitenbetreiber das Team erreichen.

Am 29. November 2026 mit einer lokalen Testseite geprüft. Der Scraper las die Quelle aus SQLite und speicherte den Abruf in derselben Datei. Bericht und Liste offener Extraktionen wurden mit der mitgelieferten Datenbank geprüft.

Stand der Datenbank im Repository (19. November 2026, letzter Lauf gegen 15:14 Uhr): 37 Seiten für alle 24 Programme. Gesperrt: beide CERV-Seiten auf kontaktstelle-cerv.de (robots.txt antwortet mit HTTP 500). Fehler: eine der beiden Wegweiserkurs-Seiten auf vhs-bw.de lieferte eine Fehlerseite. Extraktionen sind gelaufen, **aber noch keine ist freigegeben**: 48 warten auf Prüfung (bei 11 steht mindestens ein Zitat nicht wörtlich im Seitentext), 7 sind verworfen. Bis zur ersten Freigabe zeigt die App nur den Prüfstand, die Suche nutzt nur den Katalog. Im Browser lokal geprüft: 23 von 24 Karten mit Prüfstand (CERV ohne, weil gesperrt), Trefferansicht mit echtem Langdock.

`next.config.ts` nimmt die Standarddatei `data/database.sqlite` in den Dateitrace für `/api/chat` auf. Bei einem abweichenden `FOERDER_DB_FILE` muss das Hosting die Datei unter diesem Pfad bereitstellen. Bei einem unveränderlichen Deployment, etwa auf Vercel, eine aktualisierte Datenbank committen und neu bereitstellen. Bei einem eingebundenen, beschreibbaren Datenträger kann `npm run import:catalog` dieselbe Datei direkt pflegen. Der Betrieb auf dem VHS-Hosting steht zur Prüfung aus.

### Wöchentlicher Abruf in der Nacht von Sonntag auf Montag

Für einen Linux-Host mit systemd liegt der Timer in [`deploy/systemd`](../deploy/systemd/). Er startet den Abruf sonntags um 23:15 Uhr in der Zeitzone `Europe/Berlin`. Einen während einer Abschaltung verpassten Termin holt systemd beim nächsten Start des Timers nach. Der Dienst speichert Seitenstände in SQLite. Die Langdock-Extraktion und die fachliche Freigabe erfolgen bei Bedarf über die oben beschriebenen Schritte.

1. VHS-IT stellt den App-Ordner unter `/opt/vhs-foerderfinder`, Node.js 22.13+ (22.x) oder 24.x im Systempfad und den Dienstbenutzer `vhs-foerderfinder` bereit. Beim Erstsetup die mitgelieferte `data/database.sqlite` nach `/var/lib/vhs-foerderfinder/database.sqlite` kopieren. Der Dienstbenutzer braucht Schreibrechte auf Datei und Verzeichnis. Die laufende App erhält `FOERDER_DB_FILE=/var/lib/vhs-foerderfinder/database.sqlite` und Leserechte. Die Betriebsdatenbank bei späteren Deployments weiterverwenden.
2. Beide Units nach `/etc/systemd/system/` kopieren. In `/etc/vhs-foerderfinder/scraper.env` kann die VHS eine Funktionsadresse als `SCRAPER_CONTACT` hinterlegen. Abweichende Installationspfade in den Units und `FOERDER_DB_FILE` für App und Scraper gemeinsam anpassen.
3. Nach `sudo systemctl daemon-reload` den Dienst einmal mit `sudo systemctl start vhs-foerderfinder-scrape.service` ausführen. Im Journal mit `sudo journalctl -u vhs-foerderfinder-scrape.service -n 100 --no-pager` auch die Ergebnisse der einzelnen Quellen prüfen. Danach in der App kontrollieren, dass die abgerufenen Programme einen neuen Prüfstand anzeigen.
4. Nach erfolgreicher Probe `sudo systemctl enable --now vhs-foerderfinder-scrape.timer` ausführen und den nächsten Termin mit `systemctl list-timers vhs-foerderfinder-scrape.timer` kontrollieren.

Am 11. Dezember 2026 mit einer lokalen HTTP-Testseite und einer temporären SQLite-Datei geprüft. Der Abruf wurde in der konfigurierten Datenbank gespeichert. GitHub Actions prüft die systemd-Konfiguration. Aktivierung und erster Lauf auf dem VHS-Host stehen aus. Bei einem unveränderlichen Hosting wie Vercel muss die VHS zuerst festlegen, wie der Wochenlauf seine SQLite-Datei dauerhaft speichert und wie die App den aktualisierten Stand erhält.

## Förderkatalog aus Excel aktualisieren

Quelle ist `raw/AG Fördermittelguide_Basisbericht.xlsx`, erstes Tabellenblatt (derzeit `Sheet1`, 21 Datenzeilen), plus je Programm ein Word-Dokument in `raw/` (24 Dokumente). Die Dokumente sind die neueren Fassungen und haben Vorrang, Excel füllt Lücken.

1. Die neue Excel-Datei unter demselben Namen in `raw/` ablegen. Diese Spaltenüberschriften müssen in Zeile 1 stehen, sonst bricht der Import mit „Excel: Spalten fehlen: …“ ab: `Name`, `E-Mail`, `Programm-/Fachbereich`, `Förderprogramm`, `Fördergeber`, `Zuordnung Fördergeb` (Land, Bund, Europa oder Andere), `Kurzbeschreibung des Programms (max. 1000 Zeichen):`, `Projektbudget für Antragsteller*innen:`, `Art der Förderung:`, `Link zu weiterführender Programmwebsite:`, `Link zu Projektbeispielen:`, `Sonstige Anmerkungen`.
2. `npm run import:catalog` ausführen. Der Import aktualisiert Programme und aktive Seitenquellen in einer Transaktion. Die Herkunft jeder Angabe, die Abrufhistorie und die Prüfentscheidungen bleiben erhalten. Leere Werte bleiben `null` und der Import meldet Warnungen im Terminal.
3. `npm test` ausführen und die aktualisierte `data/database.sqlite` zusammen mit geänderten Eingabedateien committen. Der laufende Server liest den neuen Katalog bei der nächsten Anfrage.

Neue Programme erhalten ihre Programmseite aus `Link zu weiterführender Programmwebsite:`. Abweichende Abrufseiten können in `scripts/scraper-quellen.json` hinterlegt werden und werden beim Import in die Datenbank übernommen.

## Antragsunterlagen ergänzen

Die Programmdokumente in `raw/` nennen keine Antragsunterlagen. Belegte Unterlagen stehen deshalb je Programm-ID in `data/ergaenzungen/unterlagen.json`, gegliedert nach Einreichung, Antrag, Bereithalten und Pflichten nach der Bewilligung, jeweils mit Quellen-URL und Stand. `npm run import:catalog` übernimmt sie in die jeweilige Programmzeile in SQLite. Eine unbekannte ID bricht den Import mit Fehlermeldung ab. Aktuell gepflegt: ESF-Fachkursförderung Baden-Württemberg (Antragsvordruck Stand November 2026, Merkblatt Stand September 2026). Vor jeder neuen Förderrunde mit den Vordrucken auf esf-bw.de abgleichen.

Treffer und Checkliste erzeugt das Sprachmodell aus dem Katalog. Ist der KI-Zugang gestört (Schlüssel fehlt oder abgelaufen, Langdock nicht erreichbar), meldet der Chat ein Problem mit der Anbindung (HTTP 503) und zeigt alle Programme aus dem Katalog ohne Bewertung. Programme mit abgelaufener Frist oder ohne Aufruf sind dort als „Nicht verfügbar“ gekennzeichnet. Antwortet Langdock nicht, erscheint der Katalog nach spätestens etwa 50 Sekunden. `CHAT_AI_TIMEOUT_MS` ändert diese Grenze in Millisekunden. Der Wert muss unter der Laufzeitgrenze der Route von 60 Sekunden bleiben. Am 19. November 2026 mit einem ungültigen Schlüssel an Route und Oberfläche geprüft. Die Antragscheckliste nach „Antrag vorbereiten“ setzt Unterlagen, Einreichung, Frist, Programmwebsite und Quellen direkt aus dem Katalog ein. Als erfüllt zeigt sie nur Voraussetzungen, für die das Modell ausschließlich Werte nennt, die im Projektprofil stehen. Alles andere steht unter „Noch zu klären“. Ob der Wert die Voraussetzung inhaltlich trägt, entscheidet weiterhin das Modell. Am 19. November 2026 wertete es bei der ESF-Fachkursförderung den Standort der VHS als Beleg für den Wohnort der Teilnehmenden und die Größe „klein“ als Beleg für die Mindestfördersumme. Die Fördervoraussetzungen sind deshalb fachlich zu bestätigen. [Technische Entscheidung](decisions.md)

### Schlüssel ersetzen

1. Für die lokale Entwicklung bei Bedarf `.env.example` nach `.env.local` kopieren und dort `LANGDOCK_API_KEY` ersetzen. Für eine bereitgestellte App denselben Wert im Bereich für serverseitige Umgebungsvariablen des Hostings aktualisieren.
2. Für die Langdock-EU-Cloud `LANGDOCK_BASE_URL=https://api.langdock.com/openai/eu/v1` verwenden. `LANGDOCK_MODEL=gpt-5.1` setzen, sofern die Modell-ID für den neuen Schlüssel in der gewählten Region verfügbar ist. Die verfügbaren IDs liefert `GET /models` relativ zur konfigurierten Basis-URL.
3. Den lokalen Server neu starten oder beim Hosting eine neue Bereitstellung auslösen, damit die App den neuen Schlüssel übernimmt. Den API-Kurztest mit dem neuen Schlüssel wiederholen.

Der echte Schlüssel gehört in `.env.local` oder in die serverseitigen Secrets des Hostings. Git ignoriert `.env.local`.

### API-Kurztest in PowerShell

Im Repo-Ordner nach `npm ci` ausführen. Erwartete Antwort ist `Langdock OK`.

```powershell
@'
import OpenAI from "openai";
const apiKey = process.env.LANGDOCK_API_KEY;
const baseURL = process.env.LANGDOCK_BASE_URL;
const model = process.env.LANGDOCK_MODEL;
if (!apiKey || !baseURL || !model) throw new Error("Langdock-Konfiguration fehlt.");
const client = new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: 20_000 });
const response = await client.responses.create({
  model,
  input: "Antworte nur mit: Langdock OK",
  store: false,
});
if (response.output_text?.trim() !== "Langdock OK") {
  throw new Error("Unerwartete Antwort im Langdock-Test.");
}
console.log("Langdock OK");
'@ | node --env-file=.env.local --input-type=module
```

[Langdock Responses API](https://docs.langdock.com/en/developer/completion-api/openai-responses)

## Bereitstellung und Einbindung in vhs-bw.de

**Geprüfter Stand vom 19. November 2026.** Die an vhs-bw.de angelehnte Oberfläche wurde lokal auf Desktop und Handybreite geprüft. Die Bereitstellung auf dem Hosting, die Verlinkung im internen VHS-Bereich und die Anbindung an das VHS-Login stehen aus.

Für eine Bereitstellung (z. B. Vercel) als Next.js-App: `npm run build` muss durchlaufen (läuft in der CI), serverseitig `LANGDOCK_API_KEY`, `LANGDOCK_BASE_URL` und `LANGDOCK_MODEL` setzen, optional `CHAT_ALLOWED_ORIGINS` und `FOERDER_DB_FILE` (alle Namen in `.env.example`). Die Bereitstellung der Katalogdatenbank ist im Abschnitt „Programmseiten aktuell halten“ beschrieben.

### Geplanter Zugang für VHS-interne Nutzende

- **VHS-IT.** Hosting und HTTPS-Adresse festlegen, optional eine Subdomain wie `foerderfinder.vhs-bw.de` einrichten und das bestehende Anmeldesystem sowie die berechtigte Nutzergruppe bestätigen. Für Single Sign-on (SSO) die App und ihre Rücksprungadresse beim Anmeldedienst registrieren. Zugangsdaten des Anmeldedienstes in der serverseitigen Konfiguration des Hostings hinterlegen.
- **App-Betrieb.** VHS-Anmeldung und Berechtigung für die Oberfläche und `POST /api/chat` einrichten. Der Schutz gilt auch bei direktem Aufruf und auf Standard- und Vorschau-Adressen des Hostings. Vor der Freigabe den Aufruf samt Chat mit berechtigtem Konto, einen direkten Aufruf ohne Anmeldung und einen Zugriff mit angemeldetem Konto ohne Freigabe prüfen. Verantwortliche Person, konkrete Konfigurationsnamen für das gewählte Login und Prüfergebnisse nachtragen. [Ablauf und Abnahme in der Spezifikation](vhs-foerderfinder.md#anmeldung-für-den-internen-betrieb)
- **VHS-Redaktion.** Nach der Zugriffsprüfung im internen WordPress-Bereich den Button „Förderfinder starten“ mit der finalen App-URL veröffentlichen. Seite und Position des Buttons sowie die Person für die Linkpflege mit der VHS klären. Die App verlinkt in der Kopfzeile zurück auf vhs-bw.de.

## Zuständigkeiten im Hackathon-Team

| Bereich | Person |
| --- | --- |
| Oberfläche, Chat-Integration, Gestaltung | Jakob |
| Chat-Route, Langdock-Anbindung, Antragsinterview, Missbrauchsschutz | Robert |
| Excel-Import, Katalogdatenbank und Scraper | Rafael |

Für den Betrieb benennt die VHS noch Ansprechpersonen für Datenpflege (Katalog, Freigabe der Extraktionen), Hosting und den Langdock-Zugang.

## Bekannte Einschränkungen

- Der Demo-Schlüssel läuft am 20. November 2026 ab. Ohne neuen Schlüssel zeigt die App nur den Katalog ohne Bewertung (HTTP 503).
- Bewertungen und Antworten kommen vom Sprachmodell und schwanken zwischen Läufen. Fördervoraussetzungen sind fachlich bei der Förderstelle zu bestätigen. Darauf weist die App bei den Treffern hin.
- Belegte Antragsunterlagen sind bisher nur für die ESF-Fachkursförderung Baden-Württemberg gepflegt. Bei den anderen Programmen verweist die Checkliste auf die Förderstelle.
- Angaben von den Programmseiten fließen erst nach menschlicher Freigabe ein. Bisher ist keine Extraktion freigegeben.
- Gesprächsverlauf und Antragsangaben liegen sieben Tage nur in dem Browser, in dem sie eingegeben wurden. Ein Export fehlt.
- Das Anfrage-Limit zählt je Serverinstanz im Arbeitsspeicher (siehe „Schutz vor Missbrauch“).
- Offen: Das Limit pro IP liest die Adresse aus dem ersten Eintrag von `X-Forwarded-For`. Diesen Header setzt der Client selbst, ein Skript kann das Limit also umgehen. Behebung, sobald feststeht, welcher Reverse-Proxy vor der App läuft: die Adresse nur aus dessen Header übernehmen. Bis dahin das Ausgabenlimit im Langdock-Workspace setzen.
- Abhängigkeiten werden nicht automatisch geprüft. Vor jeder Bereitstellung `npm audit` ausführen und die Sicherheitshinweise von Next.js prüfen (github.com/vercel/next.js/security/advisories). `npm audit` zeigte die Next.js-Hinweise vom 15. Dezember 2026 nicht an. Stand 22. Dezember 2026: Next.js 16.5.3, damit sind alle bekannten Hinweise behoben. Lint, Typecheck, Build und alle 50 Tests inklusive Browsertests liefen durch.
- Die Katalogdatenbank ist eine Binärdatei im Repository: parallele Änderungen lassen sich nicht zusammenführen.
