# IMAP-/SMTP-Sicherheitsreview – statische Erstprüfung

> Stand: 28.12.2026  
> Branch: `docs/project-roadmap-audit`  
> Status: Code-Review anhand des Quelltexts; keine dynamischen oder Live-Tests.

## Positiv beobachtete Schutzmaßnahmen

- Die Web-API prüft die Anfragequelle; im Desktop-Modus kann zusätzlich ein Sitzungstoken über `X-FokusMail-Desktop-Token` erzwungen werden.
- IMAP wird auf TLS-Port 993 begrenzt; SMTP auf 465/587. TLS-Verbindungen prüfen Zertifikate und setzen mindestens TLS 1.2.
- `resolvePublicMailHost` löst DNS vor dem Verbindungsaufbau auf, prüft alle zurückgegebenen Adressen gegen private/reservierte Bereiche und verbindet anschließend zur ausgewählten IP. Das reduziert DNS-Rebinding-Risiken.
- SMTP auf Port 587 führt STARTTLS vor der Authentifizierung aus; die Auth-Funktion prüft zusätzlich, dass TLS aktiv ist.
- Bcc-Empfänger werden als SMTP-`RCPT TO` behandelt und nicht in den RFC-5322-Nachrichtenheader geschrieben.
- IMAP-Abrufe verwenden `BODY.PEEK`, damit das Lesen nicht unbeabsichtigt den Gelesen-Status auf dem Server verändert.
- IMAP-Aktions- und UID-Parameter werden über dedizierte Sanitizer begrenzt; Tests decken unter anderem UID-Injection, CRLF und unsichere Mailbox-Pfade ab.

## Prüfpunkte / Risiken

| Priorität | Beobachtung | Nächster Nachweis bzw. Schritt |
| --- | --- | --- |
| Hoch | Der Transport ist ein eigener, zustandsbasierter IMAP-/SMTP-Protokollparser. Reale Server liefern mehrzeilige Antworten, Literale und fragmentierte TCP-Chunks. | Integrationstests mit aufgezeichneten Serverdialogen und gezielte Tests für Chunk-Grenzen, Timeouts, Disconnects und unerwartete Antwortfolgen ergänzen. |
| Mittel | Das Rate-Limit liegt in einer prozesslokalen Map und verwendet `req.ip`. In-Memory-Zähler werden bei Neustarts zurückgesetzt und teilen sich nicht über mehrere Instanzen. | Für öffentliche/multi-instance Deployments einen gemeinsamen Store einsetzen; Proxy-Vertrauensgrenze explizit dokumentieren und konfigurieren. |
| Mittel | Die Browser-Verschlüsselung speichert einen nicht exportierbaren AES-Key in IndexedDB. Das schützt vor einfachem Auslesen der Rohschlüsselbytes, aber nicht vor bösartigem JavaScript im selben Origin, das die CryptoKey-Operationen ausführen kann. | XSS-Prävention, CSP, Sanitizer-Grenzen und die HTML-Mail-Renderstrecke gemeinsam prüfen; Verschlüsselung nicht als XSS-Schutz darstellen. |
| Mittel | Die Frontend-Hostvalidierung und die Backend-Hostvalidierung sind nicht identisch: Das Frontend verwirft alle rohen IPv4-Adressen, das Backend lässt öffentliche IP-Ziele nach DNS-/Adressprüfung grundsätzlich zu. | Produktentscheidung treffen und beide Validierungsschichten synchronisieren; Tests für öffentliche IPs und reservierte Adressbereiche ergänzen. |
| Offen | Native Android-Transportimplementierung und Web/Desktop-Transportpfad müssen dasselbe Sicherheitsverhalten garantieren. Die Java-Plugin-Datei konnte unter dem zuerst vermuteten Pfad nicht abgerufen werden. | Tatsächlichen Plugin-Pfad über den Repository-Baum bestimmen und die Java-Implementierung separat reviewen. |

## Einordnung

Dies sind statische Review-Beobachtungen, keine bestätigten Exploits. Insbesondere belegen Unit-Tests von Sanitizern nicht, dass die vollständigen TLS-/IMAP-/SMTP-Dialoge gegen reale Mailserver robust sind. Vor einer Sicherheitsfreigabe sind dynamische Integrationstests, ein Review der Android-Implementierung und eine Prüfung der HTML-Mail-Sanitization erforderlich.
