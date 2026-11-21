# PingoLine Desktop Softphone (Tauri v2 + Vue 3)

Ultra-lightweight, native cross-platform softphone dialer for PingoLine PBX built with **Rust (Tauri v2)** and **Vue 3**.

Unlike heavy Electron apps (which require ~200 MB installer and ~300 MB RAM), PingoLine Desktop compiles into a compact **10–15 MB binary** consuming less than **35 MB RAM**.

---

## Features
- **Zero Configuration WebRTC**: Automatically fetches WSS signaling and STUN/TURN ICE credentials from `https://pingoline.com/api/mobile/v1/login`.
- **Bangladeshi Mobile Data & CGNAT Traversal**: Pre-configured with dynamic MetroVPS Coturn TURN relay for Grameenphone, Robi, and Banglalink networks.
- **Dialpad & DTMF**: Full interactive 12-key softphone with DTMF audio tones.
- **Incoming Call Modal**: Audio ringing, Caller ID name/number display, and 1-click Answer/Decline.
- **Call History**: Locally persistent log of dialed, received, and missed calls.
- **Low Latency Audio**: Opus codec with DTLS-SRTP encryption over WebRTC.

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Run in web development mode
npm run dev

# 3. Run in native desktop window (requires Rust & webkit2gtk)
npm run tauri dev
```

---

## Building Native Installers

### Automatic (GitHub Actions)
Push a git tag (e.g. `git tag v1.0.0 && git push origin v1.0.0`) to trigger `.github/workflows/desktop-build.yml`. GitHub will compile:
- **Windows**: `.exe` and `.msi` installers
- **macOS**: `.dmg` (Apple Silicon & Intel)
- **Linux**: `.deb` and `.AppImage`

### Manual Local Build
```bash
npm run tauri build
```
The output binaries will be created in `src-tauri/target/release/bundle/`.
