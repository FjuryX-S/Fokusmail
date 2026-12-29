# Android Keystore und Geräteauthentifizierung

Status: native Keystore-Verschlüsselung ist optional implementiert; Aktivierung und Rückmigration sind code-seitig vorhanden. CI- und physische Gerätetests noch offen.
Branch: `docs/project-roadmap-audit`

## Ziel

Auf Android soll die vorhandene App-eigene PIN nicht mehr als separates Geheimnis erforderlich sein. Die Android-Gerätesperre (starke Biometrie und/oder Geräte-PIN, Muster oder Passwort) autorisiert die Verwendung eines AES-256-GCM-Schlüssels im Android Keystore. Der Schlüssel selbst darf JavaScript nie verlassen.

Die vorhandene `requestDeviceUnlock`-Methode ist nur eine UI-Entsperrung. Sie ist kein kryptografischer Nachweis und wird nicht als Schutz des Vault-Schlüssels betrachtet.

## Optionale Nutzung

- Neue Installationen verwenden standardmäßig weiterhin WebCrypto/AES-256-GCM. Die Keystore-Variante wird in den Android-Einstellungen ausdrücklich eingeschaltet.
- Das Aktivieren migriert vorhandene Vault- und HTML-Datensätze einzeln, prüft jede Verschlüsselung durch erneutes Entschlüsseln und veröffentlicht den Modus-Schalter erst nach erfolgreichem Schreiben.
- Das Deaktivieren führt die Datensätze in den WebCrypto-Speicher zurück, prüft sie und schaltet erst danach um. Bei Fehlern werden die vorherigen Datensätze wiederhergestellt.
- Bereits mit älteren FokusMail-Versionen erzeugte Android-Keystore-Datensätze bleiben automatisch im Keystore-Modus, damit ein Update sie nicht versehentlich unlesbar macht. Bei Neuinstallationen ist die Option aus.

## Sicherheitsmodell

1. AES-256-GCM-Schlüssel wird nativ im Android Keystore erzeugt und bleibt nicht exportierbar.
2. Schlüsselverwendung wird durch Androids Benutzer-Authentifizierungsmechanismus geschützt. Die konkrete Kombination aus `BIOMETRIC_STRONG` und `DEVICE_CREDENTIAL` muss entsprechend Android-API-Level und CryptoObject-Unterstützung umgesetzt werden; es gibt keinen stillen Fallback auf ungeschützte Schlüsselverwendung.
3. Das native Plugin stellt ausschließlich eng begrenzte Operationen wie `encryptVaultRecord` und `decryptVaultRecord` bereit. Es gibt keine Methode zum Exportieren von Schlüsselbytes.
4. TypeScript speichert nur versionierte Ciphertext-Umschläge (Version, IV, Ciphertext und ggf. Algorithmuskennung). Rohschlüssel und unverschlüsselte Key-Materialien werden nie an JS zurückgegeben.
5. Klartext wird zur Anzeige weiterhin im App-Prozess benötigt. Ein kompromittiertes JavaScript derselben Origin kann daher weiterhin Daten sehen oder native Operationen missbrauchen, soweit diese freigegeben sind. Keystore-Schutz ersetzt keine XSS-/Supply-Chain-Abwehr.

## Migrationsregeln – zwingend

1. Bestehende IndexedDB-/localStorage-Daten und der alte WebCrypto-Schlüssel bleiben zunächst unverändert.
2. Nutzer authentifiziert sich mit dem alten funktionsfähigen Vault-Pfad; jeder vorhandene Datensatz wird gelesen und validiert.
3. Native Schlüsselgenerierung und Testverschlüsselung/-entschlüsselung werden abgeschlossen, bevor Produktivdaten angefasst werden.
4. Daten werden in einen getrennten, versionierten Android-Keystore-Speicher migriert. Die Migration muss wiederholbar sein und Fortschritt/Fehlerzustand dauerhaft markieren.
5. Alle migrierten Datensätze werden nach dem Schreiben wieder entschlüsselt und gegen die Quelldaten geprüft. Erst danach wird ein atomarer Versionsmarker umgeschaltet.
6. Alte Ciphertexte und der alte Schlüssel werden nicht im selben Schritt gelöscht. Sie bleiben bis zu einem bestätigten erfolgreichen Start, Restore-Test und expliziten Aufräumschritt erhalten.
7. Bei Unterbrechung wird der alte Speicherpfad weiter verwendet; es darf nie ein leerer Vault als erfolgreicher Migrationszustand erscheinen.

## Schlüsselverlust und Recovery

- Änderung/Entfernung der Biometrie, Entfernung der sicheren Gerätesperre, Zurücksetzen des Geräts, Neuinstallation oder ungültig gewordener Keystore-Schlüssel können den gerätegebundenen Schlüssel unbrauchbar machen.
- In diesen Fällen wird nicht automatisch ein neuer Schlüssel über alte Ciphertexte gelegt und nichts gelöscht. Die App zeigt einen klaren Wiederherstellungszustand.
- Wiederherstellung erfolgt über ein separat mit Backup-Passwort verschlüsseltes Backup. Das Backup-Passwort bleibt unabhängig von der Geräteauthentifizierung.
- Vor Aktivierung sind Schlüsselinvalidierung, Geräte-PIN-Fallback, Biometrie-Fallback, App-Update, Datenlöschung und Backup-Restore auf unterstützten Android-Versionen zu testen.

## Plattformabgrenzung

- Android: Android Keystore und native Authentifizierung.
- Web/PWA: bestehender WebCrypto-/IndexedDB-Pfad; keine Behauptung einer Hardwarebindung.
- Linux/Electron: bestehender OS-Schlüsselbundpfad; separat bewerten.
- Ein Android-Keystore-Schlüssel wird nie exportiert oder zwischen Geräten synchronisiert.

## Umsetzungs- und Abnahmeschritte

- [x] Native AES-256-GCM-Keystore-Implementierung mit Authentifizierungsbindung (5-Minuten-Fenster) und BiometricPrompt; ab Android 11 starke Biometrie oder Geräte-Credential, ab Android 10 Geräte-Credential-Option.
- [ ] Native Unit-/Instrumentierungstests: Schlüssel bleibt nicht exportierbar; ohne gültige Authentifizierung scheitern Encrypt/Decrypt; falscher Ciphertext wird abgewiesen.
- [x] Versionierter Android-Storage-Adapter für localStorage-Datensätze und HTML-Bodies (Ciphertext v2, AAD an logischen Schlüssel gebunden).
- [x] Wiederholbare, nicht-destruktive Migration: Datensätze werden nach erfolgreicher nativer Verschlüsselung/Prüfung ersetzt; HTML-Migration wird in einer IndexedDB-Transaktion geschrieben. Alte WebCrypto-Schlüssel bleiben vorerst als Rollback-Quelle erhalten.
- [ ] Recovery-Tests für invalidierten/fehlenden Schlüssel und Backup-Restore.
- [x] UI: Android-Gerätesperre als App-Entsperrung; Web/Desktop behalten die eigene App-PIN.
- [x] Optionale Android-Keystore-Verschlüsselung mit geprüfter Aktivierung und Rückmigration; standardmäßig aus bei Neuinstallationen.
- [ ] CI-Build und Tests erfolgreich; danach physischer Gerätetest einschließlich Fingerabdruck und Geräte-PIN.

**Noch nicht abgenommen:** CI/Instrumentierung und physische Gerätetests sind offen. Die Android-App verwendet nach erfolgreicher Migration Keystore-Ciphertext; Web/PWA/Desktop bleiben beim bisherigen plattformbezogenen Speicherpfad. Ein fehlender oder invalidierter Keystore-Schlüssel führt zu einem Fehler und wird nicht automatisch neu erzeugt.
