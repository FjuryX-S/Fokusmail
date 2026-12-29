# Arbeitsanweisungen für Agenten

Diese Regeln gelten für alle automatisierten und agentengestützten Arbeiten in diesem Repository.

## Branch-Schutz

- Ausschließlich auf dem ausdrücklich vorgesehenen Arbeitsbranch arbeiten (aktuell: `docs/project-roadmap-audit`).
- `main` niemals direkt ändern, pushen oder als Ziel für Commits verwenden.
- Vor Änderungen den aktuellen Branch und den Datei-/Commit-Stand prüfen.

## CI-Läufe effizient ausführen

- Pro Commit und Workflow grundsätzlich nur **einen** CI-Lauf auslösen.
- Keine parallelen oder redundanten Läufe desselben Workflows für denselben Commit starten.
- Für jede Prüfsuite genau einen kanonischen Workflow pflegen; inhaltlich doppelte Workflow-Dateien entfernen statt beide dauerhaft auszuführen.
- Einen gestarteten Lauf nicht in kurzen Abständen wiederholt pollen. Status nur bei einem konkreten Arbeitsschritt oder nach angemessener Wartezeit prüfen.
- Wenn ein Lauf fehlschlägt: zuerst genau diesen Lauf und seine Logs analysieren, Ursache gezielt beheben und nur dann einen notwendigen neuen Lauf starten.
- Erfolgreiche Prüfungen nicht ohne sachlichen Grund erneut ausführen.
- Unterschiedliche Workflows nur parallel starten, wenn sie tatsächlich unabhängige Prüfungen abdecken und die Parallelisierung einen klaren Nutzen hat.

## Android- und APK-Runner

- Entwicklungs-, Typprüfungs- und Testphasen müssen auf GitHub-hosted Runnern laufen können.
- Der lokale Self-hosted Runner ist ausschließlich für den finalen APK-Build und die Release-Bereitstellung in **Phase 6 der Roadmap** vorgesehen.
- Den lokalen Runner nicht vor Abschluss der vorherigen Roadmap-Phasen starten, voraussetzen oder als Blocker für Entwicklungs- und CI-Arbeit behandeln.
- Keine APK-Release- oder Signierungsaktion ohne ausdrückliche Release-Absicht auslösen.

## Dokumentation und Status

- Roadmap und Issue-Status nach tatsächlichem Umsetzungs- und Prüfergebnis aktualisieren.
- Tests oder Plattformpfade nicht als erfolgreich verifiziert bezeichnen, solange der entsprechende Lauf bzw. Gerätetest nicht erfolgreich abgeschlossen ist.
- Offene Punkte und nicht verifizierte Pfade ausdrücklich als offen kennzeichnen.
