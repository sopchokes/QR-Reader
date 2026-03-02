import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import {
  WebviewWindow,
  getCurrentWebviewWindow,
} from "@tauri-apps/api/webviewWindow";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { open as openShell } from "@tauri-apps/plugin-shell";
import "./style.css";

type Point = { x: number; y: number };

export type SelectionRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type CaptureRegionPayload = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type VirtualScreenBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale_factor: number;
};

type ResultSource = "auto-image" | "image-selection" | "screen-capture";

type DecodeResult = {
  id: string;
  text: string;
  source: ResultSource;
};

type CaptureResult = {
  values: string[];
  image_b64: string;
};

// ─── Overlay ────────────────────────────────────────────────────────────────

function OverlayCapture() {
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [dragEnd, setDragEnd] = useState<Point | null>(null);

  const selectionRect: SelectionRect | null = useMemo(() => {
    if (!dragStart || !dragEnd) return null;
    const x = Math.min(dragStart.x, dragEnd.x);
    const y = Math.min(dragStart.y, dragEnd.y);
    const width = Math.abs(dragEnd.x - dragStart.x);
    const height = Math.abs(dragEnd.y - dragStart.y);
    if (width < 2 || height < 2) return null;
    return { x, y, width, height };
  }, [dragStart, dragEnd]);

  const { originX, originY, scaleFactor } = useMemo(() => {
    const hash = window.location.hash ?? "";
    const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
    const params = new URLSearchParams(query);
    const originX = Number(params.get("ox") ?? "0");
    const originY = Number(params.get("oy") ?? "0");
    const scaleFactor = Number(
      params.get("sf") ?? String(window.devicePixelRatio || 1),
    );
    return { originX, originY, scaleFactor: scaleFactor > 0 ? scaleFactor : 1 };
  }, []);

  useEffect(() => {
    document.documentElement.classList.add("overlay-mode");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWebviewWindow().close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.documentElement.classList.remove("overlay-mode");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleMouseDown = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      setIsDragging(true);
      setDragStart({ x: event.clientX, y: event.clientY });
      setDragEnd({ x: event.clientX, y: event.clientY });
    },
    [],
  );

  const handleMouseMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!isDragging || !dragStart) return;
      setDragEnd({ x: event.clientX, y: event.clientY });
    },
    [dragStart, isDragging],
  );

  const handleMouseUp = useCallback(async () => {
    setIsDragging(false);
    if (!selectionRect) return;
    const physical: CaptureRegionPayload = {
      x: Math.round(originX + selectionRect.x * scaleFactor),
      y: Math.round(originY + selectionRect.y * scaleFactor),
      width: Math.round(selectionRect.width * scaleFactor),
      height: Math.round(selectionRect.height * scaleFactor),
    };
    await emit<CaptureRegionPayload>("capture-region-selected", physical);
    await getCurrentWebviewWindow().close();
  }, [originX, originY, scaleFactor, selectionRect]);

  return (
    <div
      className="overlay-root"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* Hint pill */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 pointer-events-none px-4 py-1.5 rounded-full bg-slate-900/85 border border-slate-400/50 shadow-xl text-slate-100/90 text-sm backdrop-blur-sm">
        Drag to select a region. Press{" "}
        <kbd className="px-1 py-0.5 rounded text-xs border border-slate-400/55 bg-slate-950/55 font-mono">
          Esc
        </kbd>{" "}
        to cancel.
      </div>

      {selectionRect && (
        <div
          className="overlay-selection"
          style={{
            left: selectionRect.x,
            top: selectionRect.y,
            width: selectionRect.width,
            height: selectionRect.height,
          }}
        />
      )}
    </div>
  );
}

// ─── Main App ────────────────────────────────────────────────────────────────

function MainApp() {
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [dragEnd, setDragEnd] = useState<Point | null>(null);
  const [results, setResults] = useState<DecodeResult[]>([]);
  const [statusText, setStatusText] = useState<string>("");

  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const selectionRect: SelectionRect | null = useMemo(() => {
    if (!dragStart || !dragEnd) return null;
    const x = Math.min(dragStart.x, dragEnd.x);
    const y = Math.min(dragStart.y, dragEnd.y);
    const width = Math.abs(dragEnd.x - dragStart.x);
    const height = Math.abs(dragEnd.y - dragStart.y);
    if (width < 2 || height < 2) return null;
    return { x, y, width, height };
  }, [dragStart, dragEnd]);

  const decodeAndSetResults = useCallback(
    (values: string[], source: ResultSource) => {
      const next: DecodeResult[] = values.map((text, idx) => ({
        id: `${Date.now()}-${idx}-${Math.random().toString(16).slice(2)}`,
        text,
        source,
      }));
      setResults(next);
    },
    [],
  );

  const handleOpenImage = useCallback(async () => {
    const selected = await openDialog({
      title: "Open image",
      multiple: false,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"],
        },
      ],
    });
    if (!selected || Array.isArray(selected)) return;

    setImagePath(selected);
    setImageSrc(convertFileSrc(selected));
    setDragStart(null);
    setDragEnd(null);
    setResults([]);
    setStatusText("Decoding full image…");

    try {
      const values = await invoke<string[]>("decode_qr_from_image", {
        path: selected,
      });
      decodeAndSetResults(values, "auto-image");
      setStatusText(
        values.length
          ? "Auto-detected from full image."
          : "No QR code found in full image.",
      );
    } catch (err) {
      setStatusText(typeof err === "string" ? err : "Failed to decode image.");
    }
  }, [decodeAndSetResults]);

  const decodeSelection = useCallback(
    async (rect: SelectionRect) => {
      if (!imageRef.current || !imageWrapRef.current) return;
      const wrap = imageWrapRef.current.getBoundingClientRect();
      if (wrap.width <= 0 || wrap.height <= 0) return;

      const img = imageRef.current;
      const scaleX = img.naturalWidth / wrap.width;
      const scaleY = img.naturalHeight / wrap.height;
      const sx = Math.max(0, Math.floor(rect.x * scaleX));
      const sy = Math.max(0, Math.floor(rect.y * scaleY));
      const sw = Math.max(1, Math.floor(rect.width * scaleX));
      const sh = Math.max(1, Math.floor(rect.height * scaleY));

      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const imageData = ctx.getImageData(0, 0, sw, sh);
      const rgba = Array.from(imageData.data);

      setStatusText("Decoding selection…");
      const values = await invoke<string[]>("decode_qr_from_region", {
        image_bytes: rgba,
        width: sw,
        height: sh,
      });
      decodeAndSetResults(values, "image-selection");
      setStatusText(values.length ? "Done." : "No QR code found in selection.");
    },
    [decodeAndSetResults],
  );

  const handleMouseDown = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!imageWrapRef.current) return;
      const rect = imageWrapRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
      setIsDragging(true);
      setDragStart({ x, y });
      setDragEnd({ x, y });
    },
    [],
  );

  const handleMouseMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!isDragging || !imageWrapRef.current || !dragStart) return;
      const rect = imageWrapRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
      setDragEnd({ x, y });
    },
    [dragStart, isDragging],
  );

  const handleMouseUp = useCallback(async () => {
    setIsDragging(false);
    if (selectionRect) {
      try {
        await decodeSelection(selectionRect);
      } catch (err) {
        setStatusText(
          typeof err === "string" ? err : "Failed to decode selection.",
        );
      }
    }
  }, [decodeSelection, selectionRect]);

  useEffect(() => {
    let unlisten: null | (() => void) = null;
    void listen<CaptureRegionPayload>(
      "capture-region-selected",
      async (event) => {
        try {
          setStatusText("Capturing screen region…");
          const result = await invoke<CaptureResult>(
            "capture_and_decode_region",
            event.payload,
          );
          if (result.image_b64) {
            setImagePath(null);
            setImageSrc(`data:image/png;base64,${result.image_b64}`);
            setDragStart(null);
            setDragEnd(null);
          }
          decodeAndSetResults(result.values, "screen-capture");
          setStatusText(
            result.values.length
              ? "Done."
              : "No QR code found in captured region.",
          );
        } catch (err) {
          setStatusText(typeof err === "string" ? err : "Capture failed.");
        } finally {
          const win = getCurrentWebviewWindow();
          await win.unminimize();
          await win.setFocus();
        }
      },
    ).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const isProbablyUrl = useCallback((value: string) => {
    try {
      const u = new URL(value.trim());
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, []);

  const handleCopy = useCallback(async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setStatusText("Copied.");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setStatusText("Copied.");
    }
  }, []);

  const handleOpenInBrowser = useCallback(async (value: string) => {
    await openShell(value.trim());
  }, []);

  const handleCaptureScreenRegion = useCallback(async () => {
    setStatusText("Opening capture overlay…");

    const existing = await WebviewWindow.getByLabel("capture-overlay");
    if (existing) {
      await existing.setFocus();
      return;
    }

    await getCurrentWebviewWindow().minimize();

    const bounds = await invoke<VirtualScreenBounds>(
      "get_virtual_screen_bounds",
    );
    const sf = bounds.scale_factor > 0 ? bounds.scale_factor : 1;

    try {
      const url = `/#/overlay?ox=${bounds.x}&oy=${bounds.y}&sf=${sf}`;
      const overlay = new WebviewWindow("capture-overlay", {
        url,
        title: "Capture QR region",
        decorations: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        focus: true,
        x: Math.round(bounds.x / sf),
        y: Math.round(bounds.y / sf),
        width: Math.ceil(bounds.width / sf),
        height: Math.ceil(bounds.height / sf),
      });

      overlay.once("tauri://created", () => {
        setStatusText("Drag to select a region…");
      });
      overlay.once("tauri://error", (e) => {
        void getCurrentWebviewWindow().setFocus();
        setStatusText(
          `Overlay error: ${typeof e === "object" ? JSON.stringify(e) : String(e)}`,
        );
      });
    } catch (err) {
      console.error(err);
      void getCurrentWebviewWindow().setFocus();
      setStatusText(`Overlay creation rejected: ${String(err)}`);
    }
  }, []);

  const sourcePill = (source: ResultSource) =>
    source === "auto-image"
      ? "Auto (full image)"
      : source === "image-selection"
        ? "Selected region"
        : "Screen capture";

  return (
    <div
      className="flex flex-col h-screen bg-slate-950 text-slate-100 p-5 gap-4"
      style={{
        background:
          "radial-gradient(circle at top, #0f172a 0, #020617 55%, #000 100%)",
      }}
    >
      {/* ── Header ── */}
      <header
        className="flex items-center justify-between px-5 py-3 rounded-full backdrop-blur-lg border border-slate-400/25"
        style={{
          background:
            "linear-gradient(135deg, rgba(15,23,42,0.9), rgba(15,118,110,0.7))",
          boxShadow:
            "0 18px 60px rgba(15,23,42,0.8), 0 0 0 1px rgba(148,163,184,0.25)",
        }}
      >
        <span className="text-base font-semibold tracking-wide">QR Reader</span>
        <div className="flex items-center gap-3">
          {/* Open Image */}
          <button
            type="button"
            onClick={handleOpenImage}
            className="relative inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-medium cursor-pointer transition-all duration-150 hover:-translate-y-px active:translate-y-0"
            style={{
              borderColor: "rgba(45,212,191,0.9)",
              border: "1px solid rgba(45,212,191,0.9)",
              background:
                "radial-gradient(circle at 0 0, rgba(34,211,238,0.2), transparent 55%), linear-gradient(135deg, #0f766e, #22c55e)",
              boxShadow:
                "0 0 0 1px rgba(45,212,191,0.65), 0 12px 35px rgba(34,197,94,0.35)",
            }}
          >
            Open image
          </button>
          {/* Capture Screen */}
          <button
            type="button"
            onClick={handleCaptureScreenRegion}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-medium cursor-pointer border border-slate-400/50 bg-slate-900/80 transition-all duration-150 hover:border-slate-400/90 hover:-translate-y-px hover:shadow-lg active:translate-y-0"
          >
            Capture on Screen
          </button>
        </div>
      </header>

      {/* ── Main ── */}
      <main className="flex flex-col flex-1 gap-4 min-h-0">
        {/* Canvas Panel */}
        <section
          className="relative flex flex-col flex-[3] min-w-0 rounded-2xl overflow-hidden border border-teal-700/40"
          style={{
            background:
              "radial-gradient(circle at top left, rgba(30,64,175,0.25), transparent 55%), radial-gradient(circle at bottom right, rgba(16,185,129,0.18), transparent 60%), rgba(15,23,42,0.95)",
            boxShadow:
              "0 18px 55px rgba(15,23,42,0.9), inset 0 0 0 1px rgba(15,118,110,0.4)",
          }}
        >
          <div
            className="absolute inset-0 pointer-events-none opacity-70"
            style={{
              background:
                "radial-gradient(circle at 10% 0, rgba(59,130,246,0.18), transparent 55%)",
            }}
          />

          {imageSrc ? (
            <div
              className="relative flex flex-1 w-full items-center justify-center overflow-hidden min-h-0 p-2 cursor-crosshair"
              style={{
                background:
                  "radial-gradient(circle at center, rgba(15,23,42,0.9), #020617)",
              }}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            >
              {/* imageWrapRef wraps only the image so selection rect coords are image-relative */}
              <div ref={imageWrapRef} className="relative inline-flex">
                <img
                  ref={imageRef}
                  src={imageSrc}
                  className="block max-w-full max-h-full object-contain select-none pointer-events-none"
                  style={{ maxHeight: "100%" }}
                  alt="Selected"
                />
                {selectionRect && (
                  <div
                    className="selection-rect"
                    style={{
                      left: selectionRect.x,
                      top: selectionRect.y,
                      width: selectionRect.width,
                      height: selectionRect.height,
                    }}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-slate-400 text-sm">
              <p>Open an image file, or capture a screen region.</p>
            </div>
          )}
        </section>

        {/* Result Panel */}
        <section
          className="relative flex flex-col flex-[2] min-w-[260px] rounded-2xl overflow-hidden border border-teal-700/40 p-4"
          style={{
            background:
              "radial-gradient(circle at top left, rgba(30,64,175,0.25), transparent 55%), radial-gradient(circle at bottom right, rgba(16,185,129,0.18), transparent 60%), rgba(15,23,42,0.95)",
            boxShadow:
              "0 18px 55px rgba(15,23,42,0.9), inset 0 0 0 1px rgba(15,118,110,0.4)",
          }}
        >
          {/* Result header */}
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-300">
              Results
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!results.length}
                onClick={() =>
                  void handleCopy(results.map((r) => r.text).join("\n\n"))
                }
                className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium border border-slate-400/50 bg-slate-900/80 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-all hover:-translate-y-px hover:border-slate-300/80"
              >
                Copy all
              </button>
              <button
                type="button"
                disabled={!results.length}
                onClick={() => {
                  setResults([]);
                  setImageSrc(null);
                  setImagePath(null);
                  setDragStart(null);
                  setDragEnd(null);
                  setStatusText("");
                }}
                className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium border border-slate-400/50 bg-slate-900/80 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-all hover:-translate-y-px hover:border-slate-300/80"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Result list / placeholder */}
          <div className="flex-1 overflow-y-auto min-h-0">
            {results.length ? (
              <div className="flex flex-col gap-3">
                {results.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-400/35 bg-slate-950/45 p-3.5"
                    style={{ boxShadow: "inset 0 0 0 1px rgba(15,23,42,0.85)" }}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[0.7rem] font-medium uppercase tracking-widest border border-teal-400/55 bg-teal-900/25 text-teal-50/90">
                        {sourcePill(r.source)}
                      </span>
                    </div>
                    <pre className="m-0 whitespace-pre-wrap break-words font-mono text-sm text-slate-100/95">
                      {r.text}
                    </pre>
                    <div className="flex gap-2 mt-3 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handleCopy(r.text)}
                        className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium border border-slate-400/50 bg-slate-900/80 cursor-pointer transition-all hover:-translate-y-px hover:border-slate-300/80"
                      >
                        Copy
                      </button>
                      {isProbablyUrl(r.text) && (
                        <button
                          type="button"
                          onClick={() => void handleOpenInBrowser(r.text)}
                          className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium border border-teal-400/55 bg-teal-900/25 text-teal-50/90 cursor-pointer transition-all hover:-translate-y-px hover:border-teal-300/80"
                        >
                          Open in browser
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <textarea
                readOnly
                placeholder="QR code results will appear here after decoding."
                value=""
                className="w-full h-full min-h-[180px] resize-none rounded-xl border border-slate-400/50 bg-slate-900/95 p-4 text-slate-100 font-mono text-sm outline-none placeholder:text-slate-500"
                style={{ boxShadow: "inset 0 0 0 1px rgba(15,23,42,0.9)" }}
              />
            )}
          </div>

          {/* Status bar */}
          {statusText && (
            <p className="mt-3 text-sm text-slate-300/85 shrink-0">
              {statusText}
            </p>
          )}
          {imagePath && (
            <p className="mt-1 text-xs text-slate-400/75 break-all shrink-0">
              {imagePath}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

// ─── App router ─────────────────────────────────────────────────────────────

function App() {
  const hash = window.location.hash ?? "";
  const isOverlay = hash.startsWith("#/overlay");
  return isOverlay ? <OverlayCapture /> : <MainApp />;
}

export default App;
