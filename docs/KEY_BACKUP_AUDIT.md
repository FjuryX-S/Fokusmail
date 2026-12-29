# Audit: Verschlüsselung, Schlüsselverwaltung und Backup-Wiederherstellung

Stand: 29.12.2026  
Geprüfter Branch: `docs/project-roadmap-audit`  
Geprüfter Commit: `9b202ed245c0666c7ee8acbbde40c03296ae153c`

## Ergebnis

**Der Lebenszyklus ist noch nicht abnahmefähig.** Die verwendeten Kryptografie-Primitiven sind grundsätzlich sinnvoll (AES-256-GCM, zufällige 96-Bit-IVs, PBKDF2-SHA256 und 16-Byte-Salts). Die Prüfung fand jedoch mehrere Datenintegritäts- und Wiederherstellungslücken. Die Existenz von Verschlüsselung allein belegt deshalb noch keine zuverlässige Datensicherung.

## Befunde

### P0 – Fehlerhafte lokale Ciphertexte werden beim Lesen gelöscht

Datei: `src/lib/secureStorage.ts`, Funktion `loadEncrypted`.

Der Catch-Pfad entfernt den gespeicherten Ciphertext bei jedem Parse-, Base64- oder Entschlüsselungsfehler aus `localStorage`. Das kann einen möglicherweise noch wiederherstellbaren Datensatz endgültig beseitigen, etwa bei beschädigtem Datensatz, nicht passendem Schlüssel oder einem Formatproblem. Ein fehlgeschlagener Leseversuch sollte Daten nicht destruktiv löschen. Erforderlich sind ein nicht-destruktiver Fehlerpfad, eine sichtbare Wiederherstellungs-/Quarantänestrategie und Regressionstests, die den gespeicherten Originaldatensatz erhalten.

### P0 – Schreibfehler werden als Erfolg verborgen

Datei: `src/lib/secureStorage.ts`, Funktion `saveEncrypted`.

Die Funktion fängt Verschlüsselungs- und Storage-Fehler ab und gibt keinen Erfolgsstatus zurück. Aufrufer können daher nicht unterscheiden, ob eine Änderung dauerhaft verschlüsselt gespeichert wurde. Besonders kritisch ist die Legacy-Migration: Sie entfernt den Klartextschlüssel nach dem Aufruf von `saveEncrypted`, obwohl ein fehlgeschlagener Schreibvorgang nicht gemeldet wird. Die Migration muss den erfolgreichen verschlüsselten Schreibvorgang verifizieren, bevor sie die Klartextquelle löscht. Kritische Speicheroperationen benötigen einen überprüfbaren Erfolg oder einen sichtbaren Fehler.

### P0 – HTML-Backup-Restore ist nicht fehlersicher

Dateien: `src/App.tsx` (Import-Handler) und `src/lib/secureStorage.ts` (`saveEncryptedHtmlBatch`).

Beim Restore werden vorhandene HTML-Einträge zunächst gelöscht und neue Inhalte danach gespeichert. `saveEncryptedHtmlBatch` verschluckt IndexedDB-/Verschlüsselungsfehler und meldet keinen Status. Der Import kann dadurch mit aktualisiertem App-Zustand fortfahren, obwohl HTML-Inhalte nicht dauerhaft wiederhergestellt wurden. Der Ablauf muss zunächst alle Backup-Daten validieren und neue HTML-Daten erfolgreich persistieren; erst danach darf er bestehende Daten ersetzen bzw. den App-Zustand übernehmen. Fehler müssen den Restore abbrechen, ohne die vorherigen Daten zu verlieren.

### P1 – App-Sperre ist keine Verschlüsselung des Vault-Schlüssels

Datei: `src/lib/appLock.ts`.

Die PIN wird mit PBKDF2-SHA256 gehasht und geprüft. In diesem Modul wird der AES-Vault-Schlüssel jedoch weder mit der PIN abgeleitet noch durch sie verpackt/entsperrt. Die App-Sperre ist daher als UI-/Zugriffssperre zu verstehen, nicht als zusätzliche kryptografische Verschlüsselung des lokalen Vaults. Diese Grenze muss in der Sicherheitsdokumentation und in der UX klar bleiben.

### P1 – Nicht exportierbarer Web-Crypto-Schlüssel schützt nicht gegen aktiven Script-Zugriff

Datei: `src/lib/secureStorage.ts`.

Der AES-Schlüssel ist als nicht exportierbarer `CryptoKey` in IndexedDB abgelegt. Das erschwert das direkte Auslesen der Rohschlüsselbytes. JavaScript derselben Origin kann den Schlüssel aber weiterhin zum Entschlüsseln verwenden, wenn es Zugriff auf den laufenden App-Kontext erhält (z. B. durch eine XSS-Schwachstelle oder kompromittierte Abhängigkeit). Das ist kein Ersatz für XSS-Prävention, sichere Updates und strikte Content-Security-Policy. Der Schlüssel ist zudem nicht als hardwaregebundener Schlüssel dokumentiert.

### P1 – Backup enthält nicht den vollständigen Zugangsdaten-/Schlüsselzustand

Datei: `src/App.tsx`, Funktion `handleExportBackup`.

Der Backup-Payload enthält Kontokonfigurationen, Nachrichten, Regeln, Einstellungen, Profile, Ausgangskorb und HTML-Inhalte. Die separat gespeicherten Konto-Zugangsdaten aus dem Credential-Vault werden nicht in diesen Payload aufgenommen. Nach einem Restore können Konten daher erneut eine Anmeldung bzw. Eingabe der Zugangsdaten benötigen. Das ist eine sinnvolle Sicherheitsentscheidung, muss aber vor Export und Restore eindeutig kommuniziert werden. Der lokale IndexedDB-Geräteschlüssel wird ebenfalls nicht exportiert; das Backup wird stattdessen mit einem separaten Backup-Passwort neu verschlüsselt.

### P1 – Backup-Formatprüfung ist teilweise tolerant

Datei: `src/lib/secureStorage.ts`, Funktion `importEncryptedBackup`.

Formatkennung und Version werden geprüft; die Iterationszahl wird begrenzt. Das Feld `kdf` wird derzeit jedoch nicht verbindlich geprüft und fehlende Iterationsmetadaten werden aus Kompatibilitätsgründen durch den Standardwert ersetzt. Das ist mit älteren Backups kompatibel, sollte aber durch explizite Versions-/Kompatibilitätsregeln und Tests abgesichert werden. Die Importvalidierung der fachlichen Payload ist außerdem nur für ausgewählte Bereiche (HTML und Ausgangskorb) streng typisiert.

## Verifizierter Bestand

- Lokale Datensätze: AES-256-GCM, zufälliger 12-Byte-IV; der Geräteschlüssel wird als nicht exportierbarer Web-Crypto-Schlüssel in IndexedDB gespeichert.
- Backup: PBKDF2-SHA256 mit 310.000 Iterationen, 16-Byte-Salt und AES-256-GCM.
- Backup-Dateigröße ist auf 15 MB begrenzt; Import begrenzt PBKDF2-Iterationen auf 100.000 bis 1.000.000, sofern angegeben.
- Tests existieren für Roundtrip, falsches Passwort, beschädigte Metadaten, Legacy-Backup-Marker und unvollständige HTML-/Ausgangskorb-Daten.
- Diese Tests belegen nicht die sichere Fehlerbehandlung realer IndexedDB-Ausfälle, atomaren Restore oder den Erhalt beschädigter lokaler Ciphertexte.

## Nächste technische Schritte

1. Nicht-destruktives Verhalten bei fehlgeschlagener Entschlüsselung implementieren und testen.
2. Speicherfunktionen müssen Erfolg/Fehler verlässlich zurückmelden; Legacy-Klartext darf erst nach bestätigtem verschlüsseltem Persistieren gelöscht werden.
3. HTML-Backup-Restore transaktional/staging-basiert umstellen; alte Daten erst nach erfolgreichem Persistieren und Validieren ersetzen.
4. Tests für IndexedDB-Fehler, Quota-Fehler, fehlenden Schlüssel, Schlüsselverlust, beschädigte Ciphertexte, Abbruch während Restore und erneuten Start ergänzen.
5. UI-Hinweise ergänzen: Zugangsdaten werden nicht mitgesichert; Backup-Passwort ist separat aufzubewahren; App-PIN ist kein Vault-Schlüssel.
6. Erst danach Restore auf frischem App-Profil und auf mindestens einer realen Zielplattform manuell abnehmen.

## Abgrenzung

Dies ist ein statischer Code- und Testreview. Es wurde kein echter Geräteverlust, kein Browserprofil-Reset, kein beschädigtes physisches IndexedDB-Profil und kein vollständiger Restore auf einem realen Android-Gerät simuliert. Die Phase bleibt deshalb offen.
