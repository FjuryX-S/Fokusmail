# Audit: Verschlüsselung, Schlüsselverwaltung und Backup-Wiederherstellung

Stand: 29.12.2026  
Geprüfter Branch: `docs/project-roadmap-audit`  
Geprüfter Ausgangsstand: `9b202ed245c0666c7ee8acbbde40c03296ae153c`

## Umgesetzte P0-Korrekturen

Die drei P0-Befunde wurden im Arbeitsbranch im Code adressiert:

1. `loadEncrypted` löscht fehlerhafte Ciphertexte nicht mehr. Ein vorhandener, nicht lesbarer Datensatz führt nun zu einem expliziten Fehler, damit der App-Start abgebrochen wird und Standarddaten ihn nicht überschreiben. Die Legacy-Klartextquelle wird nur nach erfolgreichem verschlüsseltem Speichern entfernt.
2. `saveEncrypted` meldet Verschlüsselungs- und Storage-Fehler per Promise-Rejection. Alle Fire-and-forget-Aufrufer in `App.tsx` behandeln Fehler sichtbar; der initiale HTML-Migrationsschritt bricht den Bootvorgang bei einem Schreibfehler ab.
3. Der HTML-Backup-Restore nutzt `replaceEncryptedHtmlBatch`: Verschlüsselung erfolgt vorab, danach werden Löschen und Einfügen in einer einzelnen IndexedDB-Readwrite-Transaktion ausgeführt. Erst nach erfolgreichem Commit wird der App-Zustand übernommen.

Regressionstests wurden ergänzt/angepasst: beschädigte Ciphertexte bleiben erhalten, fehlgeschlagene Schreibvorgänge werden gemeldet, Legacy-Klartext bleibt bei fehlgeschlagener Migration erhalten und HTML-Batches werden ersetzt. **Automatisierte CI-Verifikation für den aktuellen Commit steht noch aus; die P0-Korrekturen gelten deshalb noch nicht als abgenommen.**

## Ergebnis

**Der Lebenszyklus ist noch nicht abnahmefähig.** Die verwendeten Kryptografie-Primitiven sind grundsätzlich sinnvoll (AES-256-GCM, zufällige 96-Bit-IVs, PBKDF2-SHA256 und 16-Byte-Salts). Die Prüfung fand jedoch mehrere Datenintegritäts- und Wiederherstellungslücken. Die Existenz von Verschlüsselung allein belegt deshalb noch keine zuverlässige Datensicherung.

## Befunde

### P0 – Fehlerhafte lokale Ciphertexte werden beim Lesen gelöscht

Datei: `src/lib/secureStorage.ts`, Funktion `loadEncrypted`.

Behoben im Arbeitsbranch: Der Ciphertext bleibt bei Parse-, Base64- oder Entschlüsselungsfehlern unverändert erhalten. Ein vorhandener, nicht lesbarer Datensatz führt zu einem Fehler statt zu `null`; dadurch kann der Bootvorgang nicht mit Standarddaten fortfahren und den Datensatz überschreiben. Der tatsächliche Wiederherstellungsablauf nach Schlüsselverlust bleibt manuell zu validieren.

### P0 – Schreibfehler werden als Erfolg verborgen

Datei: `src/lib/secureStorage.ts`, Funktion `saveEncrypted`.

Behoben im Arbeitsbranch: `saveEncrypted` weist bei fehlendem Schlüssel sowie bei Verschlüsselungs-/Storage-Fehlern die Promise zurück. Die Legacy-Migration löscht die Klartextquelle erst nach erfolgreichem Speichern. Fire-and-forget-Aufrufer zeigen einen Fehlerhinweis; kritische Boot-Migrationen brechen bei Fehlern ab.

### P0 – HTML-Backup-Restore ist nicht fehlersicher

Dateien: `src/App.tsx` (Import-Handler) und `src/lib/secureStorage.ts` (`saveEncryptedHtmlBatch`).

Behoben im Arbeitsbranch: Der Import validiert zunächst den Payload und verschlüsselt alle HTML-Einträge. Danach ersetzt eine einzelne IndexedDB-Readwrite-Transaktion den bisherigen HTML-Bestand atomar. Bei einem Transaktionsfehler wird der Restore abgebrochen und die vorherigen Einträge bleiben durch das IndexedDB-Transaktions-Rollback erhalten. Der App-Zustand wird erst nach erfolgreichem Transaktionsabschluss aktualisiert.

### P1 – App-Sperre ist keine Verschlüsselung des Vault-Schlüssels

Datei: `src/lib/appLock.ts`.

Die PIN wird mit PBKDF2-SHA256 gehasht und geprüft. In diesem Modul wird der AES-Vault-Schlüssel jedoch weder mit der PIN abgeleitet noch durch sie verpackt/entsperrt. Die App-Sperre ist daher als UI-/Zugriffssperre zu verstehen, nicht als zusätzliche kryptografische Verschlüsselung des lokalen Vaults. Diese Grenze muss in der Sicherheitsdokumentation und in der UX klar bleiben.

### P1 – Nicht exportierbarer Web-Crypto-Schlüssel schützt nicht gegen aktiven Script-Zugriff

Datei: `src/lib/secureStorage.ts`.

Der AES-Schlüssel ist als nicht exportierbarer `CryptoKey` in IndexedDB abgelegt. Das erschwert das direkte Auslesen der Rohschlüsselbytes. JavaScript derselben Origin kann den Schlüssel aber weiterhin zum Entschlüsseln verwenden, wenn es Zugriff auf den laufenden App-Kontext erhält (z. B. durch eine XSS-Schwachstelle oder kompromittierte Abhängigkeit). Das ist kein Ersatz für XSS-Prävention, sichere Updates und strikte Content-Security-Policy. Der Schlüssel ist zudem nicht als hardwaregebundener Schlüssel dokumentiert.

### P1 – Backup enthält nicht den vollständigen Zugangsdaten-/Schlüsselzustand

Datei: `src/App.tsx`, Funktion `handleExportBackup`.

Der Backup-Payload enthält Kontokonfigurationen, Nachrichten, Regeln, Einstellungen, Profile, Ausgangskorb und HTML-Inhalte. Die separat gespeicherten Konto-Zugangsdaten aus dem Credential-Vault werden nicht in diesen Payload aufgenommen. Nach einem Restore auf einem neuen oder zurückgesetzten Gerät ist daher eine erneute Anmeldung erforderlich. Die Einstellungsansicht weist nun ausdrücklich darauf hin; das Backup-Passwort ist unabhängig von der App-PIN. Der lokale IndexedDB-Geräteschlüssel wird ebenfalls nicht exportiert; das Backup wird stattdessen mit einem separaten Backup-Passwort neu verschlüsselt.

### P1 – Backup-Formatprüfung ist teilweise tolerant

Datei: `src/lib/secureStorage.ts`, Funktion `importEncryptedBackup`.

Formatkennung und Version werden geprüft; die Iterationszahl wird begrenzt. Das Feld `kdf` wird jetzt, sofern vorhanden, verbindlich auf `PBKDF2-SHA256` geprüft; unbekannte Verfahren werden abgelehnt. Fehlende KDF-Metadaten bleiben nur aus Rückwärtskompatibilität zulässig. Ein Regressionstest deckt beide Fälle ab. Die Importvalidierung der fachlichen Payload ist außerdem nur für ausgewählte Bereiche (HTML und Ausgangskorb) streng typisiert.

## Verifizierter Bestand

- Lokale Datensätze: AES-256-GCM, zufälliger 12-Byte-IV; der Geräteschlüssel wird als nicht exportierbarer Web-Crypto-Schlüssel in IndexedDB gespeichert.
- Backup: PBKDF2-SHA256 mit 310.000 Iterationen, 16-Byte-Salt und AES-256-GCM.
- Backup-Dateigröße ist auf 15 MB begrenzt; Import begrenzt PBKDF2-Iterationen auf 100.000 bis 1.000.000, sofern angegeben.
- Tests existieren für Roundtrip, falsches Passwort, beschädigte Metadaten, Legacy-Backup-Marker und unvollständige HTML-/Ausgangskorb-Daten.
- Diese Tests belegen nicht die sichere Fehlerbehandlung realer IndexedDB-Ausfälle, atomaren Restore oder den Erhalt beschädigter lokaler Ciphertexte.

## P1-Umsetzung im Arbeitsbranch

- **App-PIN:** Die Oberfläche bezeichnet die Funktion ausdrücklich als UI-Sperre und erklärt, dass sie den Vault-Schlüssel nicht zusätzlich verschlüsselt. Eine echte PIN-basierte Schlüsselverpackung bleibt eine separate Architekturarbeit mit versioniertem Schlüssel- und Migrationsformat; sie wird nicht durch bloße UI-Änderungen behauptet.
- **Script-Zugriff:** Sicherheitsdokumentation und UI-/Architekturgrenze halten fest, dass ein nicht exportierbarer Web-Crypto-Schlüssel aktives JavaScript derselben Origin nicht abwehrt. Die Gegenmaßnahmen bleiben XSS-Prävention, kontrollierte Abhängigkeiten, sichere Updates und CSP; ein kompromittierter App-Origin ist außerhalb der Schutzwirkung dieser lokalen Verschlüsselung.
- **Zugangsdaten im Backup:** Die Backup-Oberfläche informiert jetzt sichtbar, dass Kontopasswörter nicht exportiert werden und auf einem neuen/zurückgesetzten Gerät erneut eingegeben werden müssen.
- **Backup-KDF:** Import akzeptiert nur `PBKDF2-SHA256` als angegebenes Verfahren; unbekannte KDFs werden abgewiesen. Fehlende Metadaten bleiben für ältere Backup-Dateien kompatibel.

## Nächste technische Schritte

1. CI für TypeScript, Unit-Tests/Coverage und Produktionsbuild für den neuen Commit erfolgreich abschließen.
2. Transaktionsabbruch/IndexedDB-Fehler zusätzlich in einem realitätsnahen IndexedDB-Test verifizieren.
3. Schlüsselverlust, beschädigtes Browserprofil und Restore auf frischem App-Profil manuell testen.
5. PIN-basierte Schlüsselverpackung als eigenständige Architekturentscheidung spezifizieren (Schlüsselversionierung, PIN-Änderung, Recovery, Migration und Plattformverhalten); erst danach implementieren.
6. Erst danach Restore auf frischem App-Profil und auf mindestens einer realen Zielplattform manuell abnehmen.

## Abgrenzung

Dies ist ein statischer Code- und Testreview. Es wurde kein echter Geräteverlust, kein Browserprofil-Reset, kein beschädigtes physisches IndexedDB-Profil und kein vollständiger Restore auf einem realen Android-Gerät simuliert. Die Phase bleibt deshalb offen.


## Android Keystore – beschlossene Zielarchitektur (noch nicht aktiviert)

Die vorhandene Android-Geräteauthentifizierung ist aktuell nur eine UI-Bestätigung und schützt den AES-Vault-Schlüssel nicht. Der native Rückgabevertrag wurde korrigiert, sodass Java `ok`/ `unsupported` wie vom TypeScript-Adapter erwartet liefert. Das behebt die Geräte-Entsperrung, ist aber ausdrücklich **keine Keystore-Verschlüsselung**.

Die Zielarchitektur, Authentifizierungsanforderungen, Migrationsreihenfolge und Recovery-Fälle sind in [docs/ANDROID_KEYSTORE_DESIGN.md](ANDROID_KEYSTORE_DESIGN.md) spezifiziert. Bis die native Verschlüsselung samt Migration und Wiederherstellung vollständig implementiert und auf Hardware geprüft ist, bleibt der bisherige Speicherpfad aktiv; es gibt keinen destruktiven Cutover.
