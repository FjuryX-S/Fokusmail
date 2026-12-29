# Architekturhandbuch – FokusMail

Dieses Dokument beschreibt den technischen Aufbau von FokusMail, die Trennung zwischen plattformunabhängiger Logik und Transport-Adaptern sowie die wichtigsten Datenflüsse.

---

## 1. Schichtenmodell

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          UI-Schicht (React 19)                          │
│  src/App.tsx · src/components/* · src/hooks/* · Tailwind CSS v4         │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────┐
│                    Domänen- & Sicherheitslogik (src/lib/)               │
│  categorizer · learning · ruleRegex · intelligence · htmlMailRenderer   │
│  serverSync · mailboxes · serverSorting · threads · mailStandards       │
│  secureStorage · appLock · backStack · notifications · outbox · ics     │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────┐
│                 Transport- & Plattform-Adapter                          │
│  src/lib/imapClient.ts (MIME-Parser + einheitliche API)                 │
│  src/lib/desktop.ts    (Electron-Bridge-Wrapper)                        │
│  src/lib/permissions.ts (Web / Capacitor Berechtigungen)                │
└───────────┬───────────────────────┬──────────────────────────┬──────────┘
            │                       │                          │
   ┌────────▼────────┐     ┌────────▼────────┐        ┌────────▼────────┐
   │   Web / PWA     │     │  Linux Desktop  │        │     Android     │
   │  server.ts      │     │ electron/main   │        │ Capacitor 7     │
   │  Express 5 +    │     │ + gebündeltes   │        │ FokusMailNative │
   │  node:tls IMAP/ │     │ server.mjs auf  │        │ Plugin.java +   │
   │  SMTP-Client    │     │ 127.0.0.1       │        │ SyncJobService  │
   └─────────────────┘     └─────────────────┘        └─────────────────┘
```

### Zentrale Designprinzipien

1. **Einheitliche Oberfläche, plattformgerechte Protokolle:** `src/lib/imapClient.ts` wählt zur Laufzeit automatisch den passenden Transportweg:
   - Auf **Android (Capacitor Native)** ruft es direkt `FokusMailNativePlugin.java` auf (reine Java-`SSLSocket`-Implementierung, kein externes Relay nötig).
   - Im **Web & Linux-Desktop** kommuniziert es per `fetch()` mit den lokalen `/api/*`-Endpunkten von `server.ts`.
2. **Reine, testbare Logikmodule:** Nahezu die gesamte Fachlogik liegt in zustandslosen, gut testbaren Modulen unter `src/lib/`, abgesichert durch 32 Testdateien in `src/lib/__tests__/`.
3. **Datenschutz-Vorrang (Local-First):** Kontozugangsdaten, Nachrichten, HTML-Körper, Sync-Baseline, Regeln und Einstellungen liegen lokal verschlüsselt im Browser-/WebView-Speicher (`fokusmail_vault`). Es existiert kein zentraler FokusMail-Server.

---

## 2. Synchronisation & Baseline-Modell (`serverSync.ts`)

FokusMail synchronisiert Änderungen nicht blind, sondern über einen persistierten **Baseline-Abgleich**:

1. **Einlesen:** Jede per IMAP abgerufene Nachricht erhält eine eindeutige ID (`imap-<accountId>-<mailboxPath>-<uid>`) und einen Eintrag in `SyncState.baseline`:
   - `path`: aktueller Server-Ordnerpfad
   - `uid`: letzte bekannte Server-UID (oder `null`, falls der Server nach `MOVE`/`COPY` keine Ziel-UID meldete)
   - `folder`: logischer FokusMail-Ordner
   - `isRead`, `isStarred`: zuletzt bekannter Server-Flag-Zustand
   - `category`: zuletzt per IMAP-Keyword gespiegelte Kategorie (`relevant` / `other`)
2. **Planung (`planServerSync`):** Vergleicht den aktuellen App-Zustand (`MailMessage[]`) sowie vorgemerkte dauerhafte Löschungen (`deleteIntents`) gegen `baseline` und erzeugt minimale, geordnete `ServerAction`-Batches (Ordnerwechsel, Flags, Keywords, `expunge`).
3. **Ausführung & Übernahme (`applyBatchResults`):** Nach dem Ausführen durch `server.ts` oder `FokusMailNativePlugin` wird nur bei tatsächlich erfolgreichen Aktionen die `baseline` fortgeschrieben. Fehlgeschlagene Übertragungen bleiben automatisch für den nächsten Lauf vorgemerkt und gehen auch bei App-Neustart nicht verloren.
4. **Rück-Abgleich (`reconcileServerFlags`):** Beim Öffnen oder regelmäßigen Sync werden geänderte `\Seen`-/`\Flagged`-Flags und benutzerdefinierte Keywords vom Server zurück in die App übernommen. Ein Cooldown (`AUTO_SYNC_OPEN_COOLDOWN_MS = 60 s`) verhindert überflüssige Last.

---

## 3. Ordner- & Server-Sortierung (`mailboxes.ts`, `serverSorting.ts`, `serverFolders.ts`)

- **Ordner-Erkennung:** `imapList.ts` parst RFC-3501-`LIST`-Antworten. `mailboxes.ts` dekodiert modifiziertes UTF-7 (`decodeImapUtf7`), erkennt RFC-6154-`SPECIAL-USE`-Rollen (`\Sent`, `\Drafts`, `\Trash`, `\Junk`, `\Archive`) sowie deutsch-/englischsprachige Standardnamen und sortiert Unterordner hierarchisch.
- **Eigene Ordner anlegen:** `serverFolders.ts` kodiert neue Ordnernamen in modifiziertes UTF-7 (`encodeImapUtf7`) und prüft Pfade gegen Traversals/Steuerzeichen.
- **Server-seitige Kategorie-Sortierung:** `serverSorting.ts` erlaubt pro Konto zwei unabhängige, kombinierbare Mechanismen:
  - **IMAP-Keywords:** Modus `fokusmail` (`$fokusmail_relevant`, `$fokusmail_other`), Modus `thunderbird` (`$label1`, `$label5`) oder `off`.
  - **Ordner-Sortierung:** Optionales Verschieben von *Sonstiges*-Mails in einen konfigurierbaren Ordner (Standard: `Sonstiges`).

---

## 4. Sortier- & Lernpipeline (`categorizer.ts`, `learning.ts`, `ruleRegex.ts`, `learnedFilters.ts`)

Eingehende Nachrichten werden in klarer Prioritätsreihenfolge bewertet:

1. **Explizite Regeln (`SortingRule[]`):** Werden nach Priorität ausgewertet; unterstützt Bedingungen auf Absender, Domain, Betreff, Text, Empfänger, Header u. a. Regex-Bedingungen laufen ausschließlich über `ruleRegex.ts` (ReDoS-Prüfung, Längenlimit `256`, fertige Vorlagengruppen).
2. **Gelernte Absender-Profile (`SenderProfile`):** Nutzeraktionen (z. B. *Immer in Relevant*, *Immer in Sonstiges*, *VIP*, *Stumm*, *Blockieren*) werden in `learning.ts` gepflegt und erzeugen zudem Vorschläge für neue Regeln (`generateLearningSuggestions`) sowie Warnungen bei Regelkonflikten (`detectRuleConflicts`).
3. **Heuristische Klassifizierung (`categorizer.ts`):** Ordnet unbekannte Mails anhand von Header-, Betreff-, Absender- und Inhaltssignalen einer `SmartCategory` zu und bildet diese über `smartToPrimaryCategory()` auf *Relevant* oder *Sonstiges* ab.

---

## 5. HTML-Mail-Rendering (`htmlMailRenderer.ts`)

E-Mails enthalten häufig komplexe Tabellen-Layouts, Tracking-Pixel oder unsicheres HTML/CSS. `buildSafeMailDocument()` erzeugt ein isoliertes Dokument für ein stark eingeschränktes `iframe`:

1. **Bereinigung:** Entfernt Skripte, Event-Handler, unsichere Schemata und gefährliche Tags mittels **DOMPurify**.
2. **Iframe-Sandbox:** `ReadingPane.tsx` vergibt keine Script-, Formular-, Modal- oder Top-Navigation-Rechte. `allow-same-origin` wird nur für die appseitige Layoutmessung verwendet.
3. **Content Security Policy:** Das Dokument startet mit `default-src 'none'`; Skripte, Netzwerkverbindungen, eingebettete Frames, Objekte und Medien sind zusätzlich explizit gesperrt. Inline-CSS bleibt für E-Mail-Layouts erlaubt. Externe Bilder sind standardmäßig gesperrt (`img-src data:`) und können nur nach ausdrücklicher Freigabe über HTTPS geladen werden.
4. **Links und Popups:** Gefährliche Links werden entfernt; andere Links erhalten `noopener noreferrer nofollow`. Popups dürfen bewusst die Sandbox verlassen, damit angeklickte externe Webseiten normal funktionieren. Das ist eine explizite Navigationsausnahme, kein Skript-Recht für den Mail-Inhalt; Linkwarnungen und reales Browserverhalten bleiben manuelle Prüfpunkte.
5. **Skalierung und Darstellung:** Der Renderer erkennt starre Desktop-Layouts und unterstützt `fluid`/`fit` sowie den Dunkelmodus.

---

## 6. Navigation & Zurück-Stapel (`backStack.ts`, `useBackLayer.ts`, `MainActivity.java`)

FokusMail integriert Androids Standard-Zurück-Geste und die klassische Zurück-Taste nahtlos:

- Jede überlagernde UI-Ebene (geöffnete Mail, Modal, Seitenmenü, Mehrfachauswahl, Ordner-/Ansichtswechsel) registriert sich über `useBackLayer(open, onClose)` im zentralen Stapel (`backStack.ts`).
- `backStack.ts` synchronisiert den Zustand sowohl mit der Browser-History (`popstate`) als auch auf Android über `FokusMailNative.setCanGoBack({canGoBack})`.
- Auf Android delegiert `OnBackPressedDispatcher` in `MainActivity.java` zuerst an `window.__fokusMailHandleBack()`. Gibt es keine offene Ebene mehr (`false`), schließt die App nicht sofort, sondern fragt per Toast nach einem zweiten Zurück-Wischen innerhalb von 2 Sekunden (*Beenden-Bestätigung*).

---

## 7. Speicher & Verschlüsselung (`secureStorage.ts`)

- **IndexedDB + localStorage (`fokusmail_vault`):** Ein nicht exportierbarer `AES-GCM-256`-`CryptoKey` liegt in IndexedDB; verschlüsselte Nutzlasten (mit zufälligem 96-Bit-IV) werden in `localStorage` bzw. HTML-Batch-Speicher abgelegt.
- **Migration:** `migrateLegacyFokuspostData()` übernimmt Altbestände aus früheren Namensräumen (`fokuspost`) sicher in den neuen Namensraum.
- **Backups:** `exportEncryptedBackup` / `importEncryptedBackup` verwenden `PBKDF2-SHA256` mit `310.000` Iterationen, zufälligem 16-Byte-Salt und `AES-256-GCM`.
- **Zugangsdaten:** Werden separat unter `creds_v1` verschlüsselt gespeichert. Auf Linux steht zusätzlich das System-Schlüsselbund-IPC (`safeStorage` / `libsecret`) zur Verfügung; auf Android wird der Hintergrund-Sync-Zugang in privaten App-Preferences (`MODE_PRIVATE`) isoliert.

---

## 8. Plattform-Parität

| Fähigkeit | Web / PWA | Linux Desktop (Electron) | Android (Capacitor 7) |
| :--- | :---: | :---: | :---: |
| Echte IMAP/SMTP-Verbindung (TLS) | via `server.ts` | via lokalem `server.mjs` | nativ (`FokusMailNativePlugin`) |
| Hintergrund-Sync bei geschlossener App | – | – | `JobScheduler` (`FokusMailSyncJobService`) |
| Benachrichtigungs-Direktaktionen | – | – | `Gelesen` / `Archivieren` / `Löschen` |
| System-Schlüsselbund / Biometrie | Web Crypto + PIN | `safeStorage` (`libsecret`) | `KeyguardManager` / Biometrie + PIN |
| `mailto:`- & Share-Intents | Web | Desktop-Entry (`mailto:`) | `MainActivity` + `consumeIncomingIntent` |
| System-Tray & Badge-Zähler | – | Ja | Notification-Badge |
| Service Worker / Offline-Shell | Ja (`vite-plugin-pwa`) | Lokal aus `dist/` | Lokal im APK-Paket |
