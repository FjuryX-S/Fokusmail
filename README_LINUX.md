# FokusMail als Linux-Desktop-App (.AppImage & .deb)

FokusMail lässt sich über den enthaltenen **Electron-Wrapper** (`electron/`) direkt als eigenständige Linux-Desktop-App bauen. Dabei werden die bestehende Oberfläche (`dist/`) und das komplette lokale IMAP/SMTP-Backend (`dist-electron/server.mjs`) gemeinsam gebündelt – es wird kein externer Server benötigt.

## Enthalten in der Linux-Version
- **Lokales, abgesichertes Backend:** Der interne IMAP/SMTP-Dienst läuft ausschließlich auf `127.0.0.1` (zufälliger freier Port) und ist zusätzlich durch ein zufälliges Sitzungs-Token pro Programmstart geschützt.
- **Native System-Integration:** Echte Linux-Benachrichtigungen, System-Tray-Icon (inkl. Ungelesen-Zähler im Tooltip), Einzelinstanz-Sperre, deutsches Anwendungsmenü und `mailto:`-Zuordnung.
- **Schlüsselbund-Anbindung:** Über das Linux-Secret-Service-Backend (`libsecret` / GNOME Keyring / KWallet) steht die System-Verschlüsselung per IPC bereit.
- **Sichere Fenster-Trennung:** Sandbox aktiv, kein Node.js-Zugriff in der Oberfläche, externe Links (`http:`, `https:`, `mailto:`) öffnen sich im Standardbrowser.

---

## Option 1: Automatisch über GitHub Actions bauen

1. Projekt über den **GitHub-Button** in dein Repository synchronisieren.
2. Auf GitHub den Reiter **Actions** → **Linux Desktop bauen** öffnen.
3. Nach ca. 2–3 Minuten kannst du unten unter **Artifacts** das Paket **`FokusMail-Linux-x64`** herunterladen:
   - **`FokusMail-1.0.<nr>-x86_64.AppImage`** (läuft ohne Installation auf fast jeder Linux-Distribution)
   - **`FokusMail-1.0.<nr>-amd64.deb`** (für Debian, Ubuntu, Linux Mint, Pop!_OS – direkt per Update über bestehende Versionen installierbar)

### Installation auf Linux
- **AppImage:**
  ```bash
  chmod +x FokusMail-*.AppImage
  ./FokusMail-*.AppImage
  ```
  *(Falls eine Distribution unprivilegierte User-Namespaces per AppArmor einschränkt, kann alternativ die `.deb`-Variante genutzt werden – sie richtet `chrome-sandbox` automatisch korrekt ein.)*
- **Debian / Ubuntu (`.deb`):**
  ```bash
  sudo apt install ./FokusMail-*.deb
  ```

---

## Option 2: Lokal unter Linux bauen

```bash
npm install
npm run desktop:build
npm install --no-save electron electron-builder
npx electron-builder --linux AppImage deb --x64 --config electron-builder.yml --publish never
```

Die fertigen Dateien liegen anschließend im Ordner `release/`.

### Kurztest ohne Packaging
```bash
npm run desktop:build
npx electron electron/main.cjs
```
