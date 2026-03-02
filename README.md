# QR Reader

A fast, modern desktop QR code reader built with **Tauri v2** + **React** + **TailwindCSS v4**.

Decode QR codes from image files or directly from any area of your screen — across all monitors.

---

## Features

| Feature                  | Description                                                                  |
| ------------------------ | ---------------------------------------------------------------------------- |
| 📂 **Open Image**        | Load PNG, JPG, JPEG, WebP, BMP, or GIF files and auto-decode all QR codes    |
| 🖥️ **Capture on Screen** | Draw a selection box anywhere on your screen to capture and decode a QR code |
| ✂️ **Region selection**  | Click and drag inside a loaded image to decode just a cropped region         |
| 📋 **Copy to clipboard** | One-click copy of any decoded result                                         |
| 🌐 **Open in browser**   | Auto-detects URLs and offers to open them directly                           |
| 🖼️ **Image preview**     | Captured or opened images are always displayed in the canvas panel           |
| 🧹 **Clear all**         | Clears both the results panel and the image at once                          |

---

## Screenshots

> Launch the app, open a QR image or click **Capture on Screen**, drag over any QR code on your desktop, and the result appears instantly.

---

## Tech Stack

| Layer            | Technology                                                               |
| ---------------- | ------------------------------------------------------------------------ |
| Desktop runtime  | [Tauri v2](https://tauri.app)                                            |
| Frontend         | [React 18](https://react.dev) + [TypeScript](https://typescriptlang.org) |
| Styling          | [TailwindCSS v4](https://tailwindcss.com)                                |
| Build tool       | [Vite 7](https://vitejs.dev) (with `@tailwindcss/vite` plugin)           |
| QR decoding      | [`rqrr`](https://crates.io/crates/rqrr) (Rust)                           |
| Screen capture   | [`screenshots`](https://crates.io/crates/screenshots) (Rust)             |
| Image processing | [`image`](https://crates.io/crates/image) (Rust)                         |

---

## Requirements

- **Windows 10 / 11** (WebView2 is pre-installed)
- **Rust** ≥ 1.77.2 (for dev builds)
- **Node.js** ≥ 18 (for dev builds)

---

## Getting Started (Development)

```bash
# 1. Clone
git clone <repo-url>
cd QR-Reader/app

# 2. Install JS dependencies
npm install

# 3. Start the Tauri dev server (hot-reload)
npm run tauri:dev
```

> The first run will compile the Rust backend — this takes a few minutes. Subsequent runs use incremental compilation and are much faster.

---

## Building for Production

### Portable `.exe` (recommended)

Produces a single self-contained installer `.exe` that runs **without admin rights**.

```bash
npm run tauri:build -- --bundles nsis
```

Output: `src-tauri/target/release/bundle/nsis/QR Reader_1.0.0_x64-setup.exe`

### All targets

```bash
npm run tauri:build
```

---

## Project Structure

```
QR-Reader/
└── app/
    ├── index.html                  # HTML entry point
    ├── vite.config.ts              # Vite + Tailwind plugin config
    ├── src/
    │   ├── main.tsx                # React entry point
    │   ├── App.tsx                 # Main UI + OverlayCapture component
    │   └── style.css               # Tailwind v4 entry + overlay-specific CSS
    └── src-tauri/
        ├── tauri.conf.json         # Tauri app config (window, CSP, bundle)
        ├── Cargo.toml              # Rust dependencies
        ├── capabilities/
        │   └── default.json        # Tauri capability grants (permissions)
        └── src/
            ├── lib.rs              # Tauri app setup & command registration
            ├── qr.rs               # QR decode + screen capture logic
            └── screen.rs           # Virtual screen bounds (multi-monitor)
```

---

## How Screen Capture Works

1. User clicks **Capture on Screen**
2. The main window minimizes out of the way
3. A transparent full-screen overlay window spawns across **all monitors**
4. User drags to select any region
5. The Rust backend captures that screen region via the `screenshots` crate, encodes it as a PNG, and decodes any QR codes with `rqrr`
6. The captured image and decoded result are shown in the main app, which restores to the front automatically

---

## Security

- **CSP** is configured to only allow `self`, `asset:`, `data:`, and `blob:` image sources — no external network requests from the frontend
- **Asset protocol** scope is restricted to `Pictures`, `Desktop`, `Downloads`, and `Documents` directories
- All window operations (create, minimize, focus, etc.) are explicitly opt-in via Tauri capabilities

---

## License

MIT
