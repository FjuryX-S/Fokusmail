# Sicherheitskonzept – FokusMail

FokusMail verarbeitet vertrauliche E-Mail-Zugangsdaten und potenziell bösartige Inhalte aus dem Internet. Sicherheit ist deshalb schichtübergreifend verankert.

---

### DNS-/SSRF-Schutz für Mailserver

- Die DNS-Auflösung sammelt alle A- und AAAA-Antworten (all: true, verbatim: true). Sobald auch nur eine Antwort privat, reserviert, gemappt, ungültig oder anderweitig gesperrt ist, wird der gesamte Hostname abgelehnt. Es wird nicht einfach eine öffentliche Antwort aus einer gemischten Antwortmenge ausgewählt.
- Die nach Prüfung ausgewählte IP-Adresse wird direkt als Socket-Ziel verwendet; der Hostname wird nicht zwischen Prüfung und Verbindungsaufbau erneut aufgelöst. Der ursprüngliche Hostname bleibt für TLS-SNI und Zertifikatsprüfung erhalten. Das verhindert einen klassischen DNS-Rebinding-Wechsel zwischen Prüfung und Connect.
- Die Mailserver-Verbindung verwendet direkte IMAP-/SMTP-TLS-Sockets, keinen HTTP-Client mit Redirect-Following. HTTP-Redirect-Ketten werden in diesem Mailserver-Pfad daher nicht verfolgt. Falls künftig serverseitige HTTP-Abrufe ergänzt werden, müssen Redirects deaktiviert oder bei jedem Hop vollständig neu validiert werden.

## 1. Transport- & Netzwerksicherheit

- **Nur verschlüsselte Mail-Ports:** `server.ts`, `src/lib/security.ts` und `FokusMailNativePlugin.java` akzeptieren ausschließlich **IMAP Port 993 (SSL/TLS)** sowie **SMTP Ports 465 (SMTPS) und 587 (STARTTLS)**. Klartext-Ports (143, 25, 110) werden abgelehnt.
- **TLS 1.2+ und Zertifikatsprüfung:** Keine abgeschwächte TLS-Prüfung (`rejectUnauthorized: true`).
- **SSRF-Schutz (`server.ts`):** Hostnamen werden per Regex validiert und vor Verbindungsaufbau per DNS vollständig aufgelöst; sobald eine Antwort auf eine blockierte Adresse zeigt, wird die Verbindung abgelehnt. IPv4-Prüfung umfasst private, Loopback-, Link-Local-, Shared-, Multicast-, reservierte, Benchmark- und TEST-NET-Bereiche (u. a. `192.0.2.0/24`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`). IPv6-Prüfung normalisiert komprimierte und ausgeschriebene Schreibweisen vor dem CIDR-Abgleich und blockiert Loopback, IPv4-kompatible/-gemappte Adressen, ULA, Link-Local, Multicast, NAT64, 6to4 sowie reservierte und Dokumentationsbereiche. Die IPv4-Netzliste ist durch Grenzwerttests abgedeckt.
- **Same-Origin & Desktop-Token:** Im Desktop-Modus lauscht `server.mjs` ausschließlich auf `127.0.0.1` und verlangt pro Start ein zufälliges 256-Bit-Token (`X-FokusMail-Desktop-Token`), das Chromium via `onBeforeSendHeaders` streng nur an lokale `/api/*`-Pfade anhängt.
- **Rate-Limiting:** Schützt Login-/Protokoll-Endpunkte vor Missbrauch (mit speicherbegrenzter Bucket-Map).

---

## 2. Schutz vor Injektion & DoS

- **CRLF-/Header-Injection:** Sämtliche Mail-Felder (Adressen, Betreff, Ordnernamen, IMAP-Suchbegriffe, Keywords) werden auf Steuerzeichen (`\r`, `\n`, `\0`, `0x01–0x1f`, `0x7f`) geprüft bzw. bereinigt.
- **IMAP-Befehls-Sicherheit:** Keywords werden gegen `SAFE_IMAP_KEYWORD_REGEX` (`/^\$?[A-Za-z0-9._-]{1,64}$/`) geprüft; Ordnerpfade und UID-Listen werden separat validiert (`imapActions.ts`).
- **ReDoS-Schutz (`ruleRegex.ts`):** Benutzerdefinierte Regex-Regeln werden vor dem Kompilieren auf maximale Länge (`256` Zeichen), verschachtelte Quantifizierer und gefährliche Backtracking-Muster untersucht (`isSafeRegexPattern`).
- **Dateinamen- & Anhang-Limits:** Max. `10` Anhänge, `10 MB` je Datei, `15 MB` gesamt. `sanitizeAttachmentFilename()` entfernt Pfadseparatoren und kritische Zeichen.

---

## 3. Sichere Mail-Darstellung & Phishing-Schutz

- **Sandboxed HTML-Rendering (`htmlMailRenderer.ts`, `ReadingPane.tsx`):** Eingehendes HTML wird durch **DOMPurify** bereinigt und in einem `iframe` ohne Script-, Formular-, Modal- oder Top-Navigation-Rechte dargestellt. Die iframe-CSP setzt `default-src 'none'` und verbietet explizit Skripte, Verbindungen, Frames, Objekte und Medien; Bilder sind standardmäßig nur als `data:` erlaubt und HTTPS-Bilder werden erst nach ausdrücklicher Freigabe zugelassen. `allow-same-origin` dient ausschließlich der Höhen-/Breitenmessung durch die App; `allow-popups`/`allow-popups-to-escape-sandbox` ermöglicht bewusst das Öffnen geprüfter externer Mail-Links, die mit `noopener noreferrer nofollow` abgesichert werden. Die Popup-Navigation bleibt damit eine bewusst erlaubte Interaktion und muss im manuellen Browser-Smoke-Test mit Phishing-/Linkwarnungen geprüft werden.
- **Tracking-Schutz:** Externe Bilder werden erst nach expliziter Freigabe geladen; `getExternalImageWarning()` weist darauf hin.
- **Lokale Phishing- & Link-Analyse (`intelligence.ts`):** Prüft jedes Linkziel lokal (ohne Datenweitergabe) auf:
  - Abweichung zwischen sichtbarem Linktext/Domain und echtem Ziel (`getRegistrableDomain`),
  - IP-URLs, unsicheres `http:`, Unicode-/Punycode-Ähnlichkeiten, riskante URL-Muster,
  - gefährliche Dateianhänge (`isRiskyAttachment`).

---

## 4. Verschlüsselung & lokaler Datenschutz

| Bereich | Mechanismus |
| :--- | :--- |
| App-Speicher (Mails, Konten, Zugangsdaten) | Web Crypto `AES-256-GCM` mit zufälligem 96-Bit-IV; nicht exportierbarer Schlüssel in IndexedDB (`fokusmail_vault`) |
| Exportierte Backups | `PBKDF2-SHA256` (`310.000` Iterationen, 16-Byte-Salt) + `AES-256-GCM` (`fokusmail-backup` v1) |
| App-Sperre (`appLock.ts`) | `PBKDF2-SHA256` (`120.000` Iterationen, 16-Byte-Salt, zeitkonstanter Vergleich) + optionale automatische Sperre nach Hintergrundzeit + native Android-Biometrie |
| Linux-Schlüsselbund | Electron `safeStorage` (`libsecret` / GNOME Keyring / KWallet) per abgesichertem IPC |
| Android-Benachrichtigungs-Receiver | `exported="false"`, um Fremd-Broadcasts an `FokusMailNotificationActionReceiver` zu verhindern |
| Electron-Fenster | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `allowRunningInsecureContent: false`, strenge `will-navigate`-/`setWindowOpenHandler`-Sperren |

---

### Grenzen der lokalen Verschlüsselung und Backups

- Der nicht exportierbare Web-Crypto-Schlüssel in IndexedDB erschwert das Exportieren der Rohschlüsselbytes, verhindert aber nicht die Nutzung durch JavaScript derselben Origin. Er schützt daher nicht gegen aktiven Script-Zugriff (z. B. XSS) und ist nicht als hardwaregebunden zu verstehen.
- Die App-PIN ist ausschließlich eine lokale UI-Zugriffssperre. Sie verpackt oder verschlüsselt den AES-Vault-Schlüssel nicht zusätzlich und ist daher kein zweiter kryptografischer Faktor für den Vault. Die Oberfläche weist ausdrücklich auf diese Grenze hin.
- Der nicht exportierbare IndexedDB-CryptoKey verhindert nicht, dass bereits ausgeführtes JavaScript derselben Origin den Schlüssel zum Entschlüsseln verwenden lässt. Schutz vor XSS, kompromittierten Abhängigkeiten und manipulierten Updates bleibt deshalb zwingend; die Nicht-Exportierbarkeit ist kein Schutz gegen aktiven Script-Zugriff und keine Hardwarebindung.
- Das verschlüsselte Backup nutzt ein eigenes Passwort und einen neu abgeleiteten AES-Schlüssel; der gerätegebundene IndexedDB-Schlüssel wird nicht in die Backup-Datei übernommen.
- Konto-Zugangsdaten werden separat gespeichert und sind nicht Bestandteil des Backup-Payloads. Die Backup-Oberfläche weist vor Export/Restore darauf hin; auf einem neuen oder zurückgesetzten Gerät ist eine erneute Anmeldung erforderlich.
- Lokale Lese-/Schreibfehler und der HTML-Restore wurden im Arbeitsbranch nicht-destruktiv bzw. transaktional gehärtet. Die P0-Korrekturen sind bis zum erfolgreichen CI-Lauf und den beschriebenen Restore-Tests noch nicht abgenommen. Details: [docs/KEY_BACKUP_AUDIT.md](KEY_BACKUP_AUDIT.md).

## 5. Benachrichtigungen & Vorschau-Bereinigung

- **Ruhezeiten & Bereichsfilter (`notifications.ts`):** Nutzer können Benachrichtigungen auf *Relevant*, *Priorität*, *Alle* oder *Aus* begrenzen und Ruhezeiten festlegen.
- **Sichere Textvorschau (`MailPreview.java`):** Entfernt eingebettetes HTML (inkl. unvollständiger `<style>`/`<script>`-Blöcke und Kommentare), Markdown-Links/Bilder und Tracking-URLs und dekodiert Base64-/Quoted-Printable-Header verlustfrei inklusive Padding-Korrektur.
- **Electron-Textsanitisierung (`electron/security.cjs`):** `sanitizeDesktopText()` entfernt Steuerzeichen und begrenzt die Textlänge für OS-Benachrichtigungen und Tooltips.

---

## 6. Abhängigkeiten & Verifikation

- Die Sicherheitsfunktionen werden unter anderem durch `security.test.ts`, `intelligence.test.ts`, `htmlMailRenderer.test.ts`, `ruleRegex.test.ts`, `secureStorage.test.ts`, `imapActions.test.ts`, `desktop.test.ts` und `auditFixes.test.ts` automatisch geprüft.
- Regelmäßige Audit-Prüfung erfolgt über `bun audit` / CI-Workflow `.github/workflows/tests.yml`.


### Android-Geräteauthentifizierung – aktueller Stand

- Der native Aufruf `requestDeviceUnlock` zeigt die Android-Geräteauthentifizierung (Geräte-PIN/Muster/Passwort bzw. verfügbare Biometrie) an. Das Ergebnis steuert derzeit nur die UI-Sperre.
- **Wichtig:** Diese Bestätigung ist aktuell noch nicht an die Verwendung eines Android-Keystore-Schlüssels gebunden. Der Android-Vault verwendet noch den Web-Crypto-/IndexedDB-Pfad. Deshalb darf die Geräteauthentifizierung noch nicht als hardwaregebundene Vault-Verschlüsselung bezeichnet werden.
- Zielarchitektur und sichere Migrationsregeln sind in [docs/ANDROID_KEYSTORE_DESIGN.md](ANDROID_KEYSTORE_DESIGN.md) festgehalten. Die Umstellung wird erst aktiviert, wenn Keystore-Operationen, Migration und Recovery automatisiert sowie auf einem realen Gerät geprüft sind.


### Android Vault mit Android Keystore

- Android speichert neue Vault-Datensätze mit AES-256-GCM über einen nicht exportierbaren Android-Keystore-Schlüssel. Der Schlüssel verlangt eine kürzlich erfolgte Benutzerbestätigung; das Authentifizierungsfenster beträgt fünf Minuten.
- Auf Android 11 und neuer erlaubt der Prompt starke Biometrie oder Geräte-Credential. Auf Android 10 wird die Credential-Option verwendet; ältere Versionen bieten die verfügbaren starken Biometrie- und Geräte-Credential-Fallbacks ihrer Plattform.
- Datensatz-AAD bindet Ciphertext an den logischen Speicher-Schlüssel, damit Datensätze nicht unbemerkt zwischen Speicherpositionen vertauscht werden können.
- Die Migration ersetzt jeden alten WebCrypto-Datensatz erst nach erfolgreicher nativer Verschlüsselung und Verifikation. Die alten WebCrypto-Daten/Schlüssel werden nicht im Cutover gelöscht. HTML-Datensätze werden gesammelt und in einer IndexedDB-Schreibtransaktion aktualisiert.
- Ein fehlender oder invalidierter Android-Keystore-Schlüssel wird nicht automatisch neu erzeugt, wenn bereits Keystore-Ciphertext vorhanden ist. Wiederherstellung benötigt ein separates verschlüsseltes Backup.
- Die Verschlüsselung hält den Rohschlüssel aus JavaScript heraus. JavaScript übergibt jedoch Klartext an den nativen Verschlüsselungsaufruf und erhält Klartext nach Entschlüsselung; XSS/kompromittiertes App-JavaScript bleibt deshalb eine relevante Bedrohung.
