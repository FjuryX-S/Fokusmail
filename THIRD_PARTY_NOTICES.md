# Third-Party-Lizenzen & Hinweise

FokusMail bindet die folgenden Open-Source-Bibliotheken und lokal ausgelieferten Schriftarten ein. Es werden zur Laufzeit keine Schriftarten von Google-Servern nachgeladen.

## Schriftarten (lokal eingebettet, SIL Open Font License 1.1)

| Schriftart | Paket | Lizenz |
| :--- | :--- | :--- |
| DM Sans | `@fontsource/dm-sans` | SIL OFL 1.1 |
| Plus Jakarta Sans | `@fontsource/plus-jakarta-sans` | SIL OFL 1.1 |
| JetBrains Mono | `@fontsource/jetbrains-mono` | SIL OFL 1.1 |

Die vollständigen OFL-1.1-Lizenztexte befinden sich jeweils in `node_modules/@fontsource/<paket>/LICENSE`.

## Laufzeit-Abhängigkeiten

| Paket | Lizenz |
| :--- | :--- |
| `react`, `react-dom` | MIT |
| `vite`, `@vitejs/plugin-react` | MIT |
| `tailwindcss`, `@tailwindcss/vite` | MIT |
| `express` | MIT |
| `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/local-notifications`, `@capacitor/status-bar` | MIT |
| `dompurify` | MPL-2.0 OR Apache-2.0 (genutzt unter Apache-2.0) |
| `lucide-react` | ISC |
| `dotenv` | BSD-2-Clause |
| `@google/genai` | Apache-2.0 |

## Markenhinweis

Die in der Anbieter-Erkennung (`src/lib/providers.ts`) genannten Namen und Domains (z. B. Gmail, Outlook, iCloud, GMX, WEB.DE, Yahoo, T-Online, Posteo) dienen ausschließlich der technischen Einrichtung kompatibler IMAP-/SMTP-Konten. Es besteht keine offizielle Verbindung zu oder Unterstützung durch diese Anbieter; alle Marken gehören ihren jeweiligen Eigentümern.

## Eigene Projektlizenz

Für eine öffentliche Verbreitung sollte im Root-Verzeichnis eine passende `LICENSE`-Datei für FokusMail selbst ergänzt werden (z. B. MIT, Apache-2.0 oder GPL-3.0). Bei einem öffentlichen Web-/Store-Angebot sind zudem Impressum und Datenschutzerklärung erforderlich.
