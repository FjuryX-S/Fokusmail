# FokusMail als Linux-Desktop-App (Installer & Releases)

FokusMail lässt sich über den enthaltenen **Electron-Wrapper** (`electron/`) direkt als eigenständige Linux-Desktop-App bauen. Dabei werden die bestehende Oberfläche (`dist/`) und das komplette lokale IMAP/SMTP-Backend (`dist-electron/server.mjs`) gemeinsam gebündelt – es wird kein externer Server benötigt.

## Enthalten in der Linux-Version
- **Lokales, abgesichertes Backend:** Der interne IMAP/SMTP-Dienst läuft ausschließlich auf `127.0.0.1` (zufälliger freier Port) und ist zusätzlich durch ein zufälliges Sitzungs-Token pro Programmstart geschützt.
- **Native System-Integration:** Echte Linux-Benachrichtigungen, System-Tray-Icon (inkl. Ungelesen-Zähler im Tooltip), Einzelinstanz-Sperre, deutsches Anwendungsmenü und `mailto:`-Zuordnung.
- **Schlüsselbund-Anbindung:** Über das Linux-Secret-Service-Backend (`libsecret` / GNOME Keyring / KWallet) steht die System-Verschlüsselung per IPC bereit.
- **Sichere Fenster-Trennung:** Sandbox aktiv, kein Node.js-Zugriff in der Oberfläche, externe Links (`http:`, `https:`, `mailto:`) öffnen sich im Standardbrowser.

---

## Unterstützte Linux-Plattformen & Formate

Alle Formate werden jeweils für **`x64` (`x86_64`/`amd64`)** und **`arm64` (`aarch64`)** erzeugt:

| Plattform / Distribution | Format | Manueller Workflow |
| :--- | :--- | :--- |
| Distributionsunabhängig | `.AppImage` | `build-linux-appimage.yml` |
| Debian, Ubuntu, Linux Mint, Pop!_OS | `.deb` | `build-linux-deb.yml` |
| Fedora, RHEL, Rocky, AlmaLinux, openSUSE | `.rpm` | `build-linux-rpm.yml` |
| Arch Linux, Manjaro, EndeavourOS | `.pacman` / `.pkg.tar.*` | `build-linux-pacman.yml` |

---

## Option 1: Über GitHub Actions & Releases

1. Projekt über den **GitHub-Button** in dein Repository synchronisieren.
2. Um GitHub-Actions-Minuten zu sparen, startet **`Linux Desktop bauen (alle Plattformen)`** (`.github/workflows/build-linux.yml`) **nur bei einem Versions-Tag (`v*`)** oder **manuell** unter **Actions → Run workflow**:
   - Alle gewählten Paketformate (`AppImage`, `.deb`, `.rpm`, `.pacman`) und Architekturen (`x64`, `arm64`) werden in **einem einzigen Job** mit Bun-, Electron- und `electron-builder`-Cache gebaut.
   - Beim manuellen Start lassen sich `format` (`all`, `AppImage`, `deb`, `rpm`, `pacman`) und `arch` (`all`, `x64`, `arm64`) direkt auswählen.
   - Anschließend entstehen **`SHA256SUMS.txt`** und ein Eintrag unter **Releases** (Tag: das gepushte `v*`-Tag bzw. `linux-v1.0.<nr>` bei manuellem Start).
3. Einzelne Plattformen lassen sich bei Bedarf zusätzlich über die separaten Workflows unter **Actions** starten (z. B. *„Linux – Fedora/openSUSE (.rpm) bauen & releasen“*) und legen ebenfalls ein eigenes Release mit Prüfsumme an (`linux-<format>-v1.0.<nr>`).

### Installation auf Linux
- **Debian / Ubuntu / Linux Mint / Pop!_OS (`.deb`):**
  ```bash
  sudo apt install ./FokusMail-*.deb
  ```
- **Fedora / RHEL / Rocky / AlmaLinux (`.rpm`):**
  ```bash
  sudo dnf install ./FokusMail-*.rpm
  ```
- **openSUSE (`.rpm`):**
  ```bash
  sudo zypper install ./FokusMail-*.rpm
  ```
- **Arch Linux / Manjaro / EndeavourOS (`.pacman` / `.pkg.tar.*`):**
  ```bash
  sudo pacman -U ./FokusMail-*
  ```
- **AppImage (distributionsunabhängig):**
  ```bash
  chmod +x FokusMail-*.AppImage
  ./FokusMail-*.AppImage
  ```
  *(Falls eine Distribution unprivilegierte User-Namespaces per AppArmor einschränkt, kann alternativ das native Systempaket `.deb`/`.rpm`/`.pacman` genutzt werden – es richtet `chrome-sandbox` automatisch korrekt ein.)*

### Prüfsumme prüfen
```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

---

## Option 2: Lokal unter Linux bauen

```bash
npm install
npm run desktop:build
npm install --no-save electron electron-builder
npx electron-builder --linux AppImage deb rpm pacman --x64 --arm64 --config electron-builder.yml --publish never
```

*(Für `.rpm` wird lokal das Systempaket `rpm`, für `.pacman` `libarchive-tools` (`bsdtar`) und `zstd` benötigt.)*

Die fertigen Dateien liegen anschließend im Ordner `release/`.

### Kurztest ohne Packaging
```bash
npm run desktop:build
npx electron electron/main.cjs
```
