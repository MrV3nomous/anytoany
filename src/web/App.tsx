import { type DragEvent as ReactDragEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  CONVERSION_ROUTES,
  FAMILY_LABELS,
  type FileFamily,
  UNIVERSAL_FORMAT_CATALOG,
} from "../core/universal-catalog.js";
import {
  isBrowserBatchFileAllowed,
  isDesktopBatchFileAllowed,
  MAX_BROWSER_BATCH_FILE_BYTES,
  MAX_BROWSER_BATCH_FILES,
  MAX_BROWSER_BATCH_OUTPUTS,
  MAX_BROWSER_BATCH_SOURCE_BYTES,
  MAX_DESKTOP_BATCH_FILES,
} from "./batch-policy.js";
import {
  type BrowserSupport,
  type BrowserTarget,
  browserBatchKeyForFamily,
  browserBatchLabelForKey,
  browserSupportLabel,
  classifyBrowserFile,
  familyLabel,
  fileExtension,
  fileGroupKey,
  getBrowserTargets,
} from "./browser-catalog.js";
import {
  type BrowserConversionResult,
  type BrowserConvertOptions,
  cancelBrowserConversions,
  convertInBrowser,
  detectBrowserImageEncoders,
  detectBrowserImageFormats,
} from "./browser-convert.js";
import { convertMediaInBrowser } from "./media-convert.js";
import {
  reconcileGroupOutputSelection,
  reconcileOutputSelection,
  resolveOutputTargets,
} from "./output-selection.js";
import {
  clearStoredOutputsForSession,
  deleteStoredOutputs,
  pruneStaleStoredOutputs,
  readStoredOutput,
  requestPersistentResultStorage,
  writeStoredOutput,
} from "./result-store.js";
import { createZipInWorker } from "./zip-client.js";

interface QueueItem {
  id: string;
  file: File;
  family: FileFamily | "unknown";
  support: BrowserSupport;
  inputFormatId: string;
  inputFormatLabel: string;
  selected: boolean;
  status: "ready" | "converting" | "done" | "error";
  desktopSourceId?: string;
  desktopThumbnailDataUrl?: string | null;
  results?: ConvertedOutput[];
  targetOverride?: string[];
  error?: string;
}
interface StoredConversionResult extends Omit<BrowserConversionResult, "blob"> {
  storageKey?: string;
  desktopOutputId?: string;
  previewDataUrl?: string | null;
  outputDirectoryLabel?: string;
}
interface ConvertedOutput {
  targetId: string;
  targetLabel: string;
  signature: string;
  result: StoredConversionResult;
}
interface FileGroup {
  key: string;
  family: FileFamily | "unknown";
  support: BrowserSupport;
  inputFormatId: string;
  inputFormatLabel: string;
  items: QueueItem[];
}

const SIMPLE_CHIP_LIMIT = 4;
const HERO_CTA_LINES = [
  "Convert with ease.",
  "Make formats fit.",
  "Files, made flexible.",
] as const;
const FILE_PAGE_SIZE = 50;
const GROUP_PAGE_SIZE = 10;
const QUEUE_UPDATE_INTERVAL = 100;
const PROGRESS_UPDATE_INTERVAL = 500;
let queueItemSequence = 0;
let outputKeySequence = 0;
const RESULT_SESSION_ID =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${performance.now().toString(36)}`;
const SIMPLE_TARGET_PREFERENCES: Partial<Record<FileFamily | "unknown", readonly string[]>> = {
  image: [
    "jpg",
    "png",
    "magick:jpeg",
    "magick:png",
    "webp",
    "magick:webp",
    "avif",
    "magick:avif",
    "pdf",
    "image-ocr-txt",
    "inspect-txt",
  ],
  video: [
    "video-mp4",
    "video-webm",
    "video-mov",
    "video-gif",
    "video-frames",
    "extract-audio-mp3",
    "extract-audio-wav",
    "extract-subtitle-srt",
    "extract-subtitle-vtt",
  ],
  audio: [
    "audio-mp3",
    "audio-wav",
    "audio-flac",
    "audio-m4a",
    "audio-ogg",
    "audio-opus",
    "audio-waveform",
  ],
  pdf: [
    "pdf",
    "pdf-docx",
    "pdf-doc",
    "pdf-ocr-docx",
    "pdf-txt",
    "pdf-html",
    "pdf-md",
    "pdf-ocr-txt",
    "pdf-png",
    "pdf-jpg",
    "pdf-pages:png",
    "pdf-pages:jpeg",
  ],
  document: [
    "document-txt",
    "document-md",
    "document-html",
    "document-pdf",
    "txt",
    "md",
    "html",
    "pdf",
    "inspect-txt",
  ],
  spreadsheet: [
    "sheet:xlsx",
    "sheet:ods",
    "sheet:csv",
    "sheet:tsv",
    "sheet:json",
    "sheet:html",
    "sheet:md",
    "sheet:txt",
    "sheet:pdf",
    "sheet:xls",
  ],
  presentation: [
    "presentation-txt",
    "presentation-md",
    "presentation-html",
    "presentation-pdf",
    "inspect-txt",
  ],
  archive: ["archive-index", "zip", "tar", "tar-gz", "inspect-txt"],
  subtitle: ["srt", "vtt", "ass", "txt", "inspect-txt"],
  ebook: ["ebook-txt", "ebook-md", "ebook-html", "ebook-pdf", "inspect-txt"],
  data: [
    "sheet:xlsx",
    "sheet:ods",
    "sheet:csv",
    "sheet:tsv",
    "sheet:json",
    "sheet:html",
    "sheet:txt",
    "inspect-txt",
  ],
  "disk-image": ["inspect-txt"],
  font: ["inspect-txt"],
  "3d": ["inspect-txt"],
  cad: ["inspect-txt"],
  unknown: ["inspect-txt"],
};

function TypewriterText({ text }: { text: string }) {
  const occurrences = new Map<string, number>();
  const characters = Array.from(text).map((character, index) => {
    const occurrence = occurrences.get(character) ?? 0;
    occurrences.set(character, occurrence + 1);
    return { character, occurrence, delay: index * 30 };
  });
  return (
    <span className="typewriter-text">
      <span className="sr-only">{text}</span>
      <span className="typewriter-visual" aria-hidden="true">
        {characters.map(({ character, occurrence, delay }) => (
          <span
            className="typewriter-char"
            key={`${character}-${occurrence}`}
            style={{ animationDelay: `${delay}ms` }}
          >
            {character}
          </span>
        ))}
      </span>
    </span>
  );
}

function RotatingTypewriterText({ phrases }: { phrases: readonly string[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const interval = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % phrases.length);
    }, 5200);
    return () => window.clearInterval(interval);
  }, [phrases.length]);
  const phrase = phrases[activeIndex] ?? phrases[0] ?? "Convert with confidence.";
  return (
    <span className="rotating-typewriter" aria-live="off">
      <TypewriterText key={phrase} text={phrase} />
    </span>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function makeId(file: File): string {
  const token =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${++queueItemSequence}-${Math.random().toString(36).slice(2)}`;
  return `${file.webkitRelativePath || file.name}:${file.size}:${file.lastModified}:${token}`;
}
function makeOutputStorageKey(itemId: string, targetId: string): string {
  const token =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${++outputKeySequence}-${Math.random().toString(36).slice(2)}`;
  return `${RESULT_SESSION_ID}:${itemId}:${targetId}:${token}`;
}
async function resolveOutputBlob(result: StoredConversionResult): Promise<Blob> {
  if (!result.storageKey) {
    throw new Error(
      "This output is stored as a file on your computer. Open its output location instead.",
    );
  }
  const blob = await readStoredOutput(result.storageKey);
  if (!blob)
    throw new Error(
      `The stored output ${result.fileName} is no longer available. Convert this file again.`,
    );
  return blob;
}

function storedOutputKeys(outputs: ConvertedOutput[]): string[] {
  return outputs.flatMap((output) => (output.result.storageKey ? [output.result.storageKey] : []));
}
function safeDirectoryName(value: string): string {
  let name = Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f ? "_" : character;
  })
    .join("")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!name) name = "converted";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  return name.slice(0, 180);
}
function uniquePathName(path: string, used: Set<string>): string {
  const parts = path.split("/");
  const filename = parts.pop() ?? "converted";
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : "";
  let candidate = path;
  let suffix = 2;
  while (used.has(candidate.toLocaleLowerCase("en-US"))) {
    parts.push(`${stem} (${suffix++})${extension}`);
    candidate = parts.join("/");
    parts.pop();
  }
  used.add(candidate.toLocaleLowerCase("en-US"));
  return candidate;
}
function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function optionsSignature(target: BrowserTarget, options: BrowserConvertOptions): string {
  return JSON.stringify({ target: target.id, options });
}
function orderTargetsForFamily(
  family: FileFamily | "unknown",
  targets: BrowserTarget[],
): BrowserTarget[] {
  const preferredIds = SIMPLE_TARGET_PREFERENCES[family] ?? [];
  const ordered: BrowserTarget[] = [];
  const included = new Set<string>();
  for (const id of preferredIds) {
    const target = targets.find((candidate) => candidate.id === id);
    if (target && !included.has(target.id)) {
      ordered.push(target);
      included.add(target.id);
    }
  }
  for (const target of targets) {
    if (!included.has(target.id)) ordered.push(target);
  }
  return ordered;
}

function useObjectUrl(blob: Blob, enabled: boolean): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!enabled) {
      setUrl("");
      return;
    }
    const nextUrl = URL.createObjectURL(blob);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [blob, enabled]);
  return url;
}

const PREVIEW_IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "jpe",
  "jfif",
  "png",
  "apng",
  "webp",
  "avif",
  "gif",
  "bmp",
  "dib",
  "svg",
  "tif",
  "tiff",
  "heic",
  "heif",
  "psd",
  "psb",
  "jp2",
  "jxl",
  "ico",
  "icns",
  "tga",
  "dds",
  "raw",
  "dng",
  "cr2",
  "nef",
  "arw",
  "orf",
  "rw2",
  "raf",
]);
const PREVIEW_VIDEO_EXTENSIONS = new Set([
  "mp4",
  "m4v",
  "mov",
  "webm",
  "ogv",
  "mkv",
  "avi",
  "mpeg",
  "mpg",
  "3gp",
]);
const PREVIEW_AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "oga",
  "opus",
  "m4a",
  "aac",
  "flac",
  "wma",
  "aiff",
  "aif",
]);

const PREVIEW_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  apng: "image/apng",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  bmp: "image/bmp",
  dib: "image/bmp",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  heif: "image/heif",
  ico: "image/x-icon",
  jp2: "image/jp2",
  jxl: "image/jxl",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  ogv: "video/ogg",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  wma: "audio/x-ms-wma",
  aiff: "audio/aiff",
  aif: "audio/aiff",
};

const AUDIO_WAVEFORM_BARS = Array.from({ length: 25 }, (_, position) => ({
  id: `audio-bar-${position + 1}`,
  position,
}));

function FilePreview({
  blob,
  label,
  extension,
  previewEnabled = true,
  nativePreviewDataUrl,
  nativeSourceId,
  onNativeSourceRegistered,
  ensureNativeSource,
  skipVideoObjectUrl = false,
}: {
  blob: Blob;
  label: string;
  extension: string;
  previewEnabled?: boolean;
  nativePreviewDataUrl?: string | null;
  nativeSourceId?: string;
  onNativeSourceRegistered?: (sourceId: string) => void;
  ensureNativeSource?: () => Promise<string>;
  skipVideoObjectUrl?: boolean;
}) {
  const normalizedExtension = extension.replace(/^\./, "").toLowerCase();
  const detectedMime = blob.type.toLowerCase();
  const mime =
    detectedMime && detectedMime !== "application/octet-stream"
      ? detectedMime
      : PREVIEW_MIME_BY_EXTENSION[normalizedExtension] || detectedMime;
  const isImage = mime.startsWith("image/") || PREVIEW_IMAGE_EXTENSIONS.has(normalizedExtension);
  const isVideo = mime.startsWith("video/") || PREVIEW_VIDEO_EXTENSIONS.has(normalizedExtension);
  const isAudio = mime.startsWith("audio/") || PREVIEW_AUDIO_EXTENSIONS.has(normalizedExtension);
  const previewable = previewEnabled && (isImage || isVideo);
  const [isVisible, setIsVisible] = useState(false);
  const [generatedNativePreview, setGeneratedNativePreview] = useState<string | null>(null);
  const resolvedNativePreview = nativePreviewDataUrl ?? generatedNativePreview;
  const onNativeSourceRegisteredRef = useRef(onNativeSourceRegistered);
  onNativeSourceRegisteredRef.current = onNativeSourceRegistered;
  const ensureNativeSourceRef = useRef(ensureNativeSource);
  ensureNativeSourceRef.current = ensureNativeSource;
  const [mediaState, setMediaState] = useState<{
    blob: Blob;
    failed: boolean;
    poster: string;
  }>({ blob, failed: false, poster: "" });
  const mediaFailed = mediaState.blob === blob && mediaState.failed;
  const videoPoster = mediaState.blob === blob ? mediaState.poster : "";
  const previewRef = useRef<HTMLDivElement | null>(null);
  const url = useObjectUrl(
    blob,
    previewable &&
      isVisible &&
      !mediaFailed &&
      !resolvedNativePreview &&
      !(skipVideoObjectUrl && isVideo),
  );

  useEffect(() => {
    const element = previewRef.current;
    if (!previewEnabled || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [previewEnabled]);

  useEffect(() => {
    if (!isVisible || resolvedNativePreview || !previewEnabled || (!isVideo && !isAudio)) return;
    const desktop = window.anytoanyDesktop;
    if (!desktop) return;
    let active = true;
    void (async () => {
      let sourceId = nativeSourceId;
      if (!sourceId && ensureNativeSourceRef.current) {
        sourceId = await ensureNativeSourceRef.current();
      } else if (!sourceId) {
        const registered = await desktop.registerFile(blob as File);
        sourceId = registered.sourceId;
        if (!active) {
          await desktop.unregisterFile(sourceId).catch(() => undefined);
          return;
        }
        onNativeSourceRegisteredRef.current?.(sourceId);
      }
      if (!active) return;
      const preview = await desktop.createMediaThumbnail(sourceId);
      if (active && preview) setGeneratedNativePreview(preview);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [blob, nativeSourceId, isVisible, resolvedNativePreview, previewEnabled, isVideo, isAudio]);

  useEffect(() => {
    if (!isVideo || !url || mediaFailed) return;
    let active = true;
    let seekRequested = false;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";

    const captureFrame = () => {
      if (!active || !video.videoWidth || !video.videoHeight) return;
      const canvas = document.createElement("canvas");
      const scale = Math.min(480 / video.videoWidth, 270 / video.videoHeight, 1);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) return;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        setMediaState({ blob, failed: false, poster: canvas.toDataURL("image/jpeg", 0.72) });
      } catch {
        return;
      }
    };
    const onLoadedMetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        try {
          video.currentTime = Math.min(0.2, video.duration / 2);
          seekRequested = true;
        } catch {
          captureFrame();
        }
      } else {
        captureFrame();
      }
    };
    const onLoadedData = () => {
      if (!seekRequested) captureFrame();
    };
    const onSeeked = () => captureFrame();
    const onError = () => {
      if (active) setMediaState({ blob, failed: true, poster: "" });
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata, { once: true });
    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError);
    video.src = url;
    video.load();

    return () => {
      active = false;
      video.pause();
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
    };
  }, [blob, isVideo, url, mediaFailed]);

  const isDocumentFile =
    /^(docm?|docx|dotx?|odt|rtf|txt|md|markdown|pdf|csv|tsv|xlsm?|xlsx|ods|pptm?|pptx|odp|epub|mobi|html?|xml|json|ya?ml)$/i.test(
      normalizedExtension,
    );
  let placeholderDetail = mime && mime !== "application/octet-stream" ? mime : "Local file";
  if (isImage || PREVIEW_IMAGE_EXTENSIONS.has(normalizedExtension))
    placeholderDetail = "Image file";
  else if (isVideo || PREVIEW_VIDEO_EXTENSIONS.has(normalizedExtension))
    placeholderDetail = "Video file";
  else if (isAudio || PREVIEW_AUDIO_EXTENSIONS.has(normalizedExtension))
    placeholderDetail = "Audio file";
  else if (isDocumentFile) placeholderDetail = "Document file";
  let placeholderKind = "file";
  if (PREVIEW_IMAGE_EXTENSIONS.has(normalizedExtension)) placeholderKind = "image";
  else if (PREVIEW_VIDEO_EXTENSIONS.has(normalizedExtension)) placeholderKind = "video";
  else if (PREVIEW_AUDIO_EXTENSIONS.has(normalizedExtension)) placeholderKind = "audio";
  else if (normalizedExtension === "pdf") placeholderKind = "pdf";
  else if (/^(doc|docx|odt|rtf|txt|md)$/i.test(normalizedExtension)) placeholderKind = "document";
  else if (/^(xls|xlsx|csv|tsv|ods)$/i.test(normalizedExtension)) placeholderKind = "spreadsheet";
  else if (/^(ppt|pptx|odp)$/i.test(normalizedExtension)) placeholderKind = "presentation";
  else if (/^(zip|7z|rar|tar|gz|bz2|xz)$/i.test(normalizedExtension)) placeholderKind = "archive";
  else if (/^(epub|mobi|azw|azw3)$/i.test(normalizedExtension)) placeholderKind = "ebook";
  else if (/^(ttf|otf|woff|woff2)$/i.test(normalizedExtension)) placeholderKind = "font";
  else if (/^(glb|gltf|obj|stl|fbx|3mf)$/i.test(normalizedExtension)) placeholderKind = "model";
  else if (/^(dwg|dxf|step|stp|iges|igs)$/i.test(normalizedExtension)) placeholderKind = "cad";
  const placeholderSymbol: Record<string, string> = {
    image: "▧",
    video: "▶",
    audio: "♫",
    pdf: "PDF",
    document: "DOC",
    spreadsheet: "XLS",
    presentation: "PPT",
    archive: "ZIP",
    ebook: "BOOK",
    font: "Aa",
    model: "3D",
    cad: "CAD",
    file: "FILE",
  };

  if (resolvedNativePreview && previewEnabled && (isVideo || isAudio)) {
    return (
      <div
        className={`file-preview-frame ${isVideo ? "file-preview-video-frame" : "file-preview-audio-frame"}`}
        ref={previewRef}
      >
        <img
          className="file-preview-media"
          src={resolvedNativePreview}
          alt={`${label} ${isVideo ? "video thumbnail" : "audio waveform"}`}
          loading="lazy"
          decoding="async"
        />
        {isVideo && (
          <span className="file-preview-video-badge" aria-hidden="true">
            VIDEO
          </span>
        )}
      </div>
    );
  }
  if (isImage && url && !mediaFailed) {
    return (
      <div className="file-preview-frame" ref={previewRef}>
        <img
          className="file-preview-media"
          src={url}
          alt={label}
          loading="lazy"
          decoding="async"
          onError={() => setMediaState({ blob, failed: true, poster: "" })}
        />
      </div>
    );
  }
  if (isVideo && url && !mediaFailed) {
    return (
      <div className="file-preview-frame file-preview-video-frame" ref={previewRef}>
        {videoPoster ? (
          <img className="file-preview-media" src={videoPoster} alt={`${label} video thumbnail`} />
        ) : (
          <div
            className="file-preview-placeholder file-preview-video-pending"
            role="img"
            aria-label={`${label} video thumbnail`}
          >
            <span className="file-preview-symbol">▶</span>
            <strong>{normalizedExtension.toUpperCase() || "VIDEO"}</strong>
            <small>Preparing thumbnail</small>
          </div>
        )}
        <span className="file-preview-video-badge" aria-hidden="true">
          VIDEO
        </span>
      </div>
    );
  }
  if (isAudio && previewEnabled && !mediaFailed) {
    return (
      <div className="file-preview-frame file-preview-audio-frame" ref={previewRef}>
        <div className="audio-preview-art" role="img" aria-label={`${label} audio preview`}>
          <span aria-hidden="true">♫</span>
          <div className="audio-waveform" aria-hidden="true">
            {AUDIO_WAVEFORM_BARS.map((bar) => (
              <i
                key={bar.id}
                style={{
                  height: `${18 + ((bar.position * 17 + normalizedExtension.length * 11) % 56)}%`,
                }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`file-preview-placeholder file-preview-${placeholderKind}`}
      ref={previewRef}
      role="img"
      aria-label={`${placeholderDetail} file`}
    >
      <span className="file-preview-symbol">{placeholderSymbol[placeholderKind]}</span>
      <strong>{normalizedExtension.toUpperCase() || "FILE"}</strong>
      <small>{placeholderDetail}</small>
    </div>
  );
}
function ConvertedPreview({
  output,
  onDownload,
  onRemove,
  disabled,
  previewEnabled,
}: {
  output: ConvertedOutput;
  onDownload: () => void;
  onRemove: () => void;
  disabled: boolean;
  previewEnabled: boolean;
}) {
  const extension = fileExtension(output.result.fileName).toLowerCase();
  const mimeType = output.result.mimeType.toLowerCase();
  const isImageOutput = mimeType.startsWith("image/") || PREVIEW_IMAGE_EXTENSIONS.has(extension);
  const isVideoOutput = mimeType.startsWith("video/") || PREVIEW_VIDEO_EXTENSIONS.has(extension);
  const isAudioOutput = mimeType.startsWith("audio/") || PREVIEW_AUDIO_EXTENSIONS.has(extension);
  const cardRef = useRef<HTMLElement | null>(null);
  const previewKey =
    output.result.storageKey ?? output.result.desktopOutputId ?? output.result.fileName;
  const [preview, setPreview] = useState<{ key: string; blob: Blob | null }>({
    key: previewKey,
    blob: null,
  });
  const [nativePreview, setNativePreview] = useState<{ key: string; dataUrl: string | null }>({
    key: previewKey,
    dataUrl: null,
  });
  const previewBlob = preview.key === previewKey ? preview.blob : null;
  const nativePreviewDataUrl = nativePreview.key === previewKey ? nativePreview.dataUrl : null;
  const audioPreviewBlob = useMemo(
    () =>
      new Blob([], {
        type: mimeType || PREVIEW_MIME_BY_EXTENSION[extension] || "application/octet-stream",
      }),
    [extension, mimeType],
  );
  const visualPreviewBlob =
    previewEnabled && !nativePreviewDataUrl
      ? (previewBlob ?? (isAudioOutput && !output.result.previewDataUrl ? audioPreviewBlob : null))
      : null;
  useEffect(() => {
    const outputId = output.result.desktopOutputId;
    if (!previewEnabled || !outputId || (!isImageOutput && !isVideoOutput && !isAudioOutput)) {
      setNativePreview({ key: previewKey, dataUrl: null });
      return;
    }
    const desktop = window.anytoanyDesktop;
    if (!desktop) return;
    let active = true;
    let requested = false;
    const load = () => {
      if (requested) return;
      requested = true;
      void desktop
        .createOutputThumbnail(outputId)
        .then((dataUrl) => {
          if (active) setNativePreview({ key: previewKey, dataUrl });
        })
        .catch(() => {
          if (active) setNativePreview({ key: previewKey, dataUrl: null });
        });
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        active = false;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "160px" },
    );
    const element = cardRef.current;
    if (element) observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [
    output.result.desktopOutputId,
    previewKey,
    isImageOutput,
    isVideoOutput,
    isAudioOutput,
    previewEnabled,
  ]);
  useEffect(() => {
    if (!previewEnabled || (!isImageOutput && !isVideoOutput) || !output.result.storageKey) {
      setPreview({ key: previewKey, blob: null });
      return;
    }
    let active = true;
    const load = () => {
      void readStoredOutput(output.result.storageKey as string)
        .then((blob) => {
          if (active) setPreview({ key: previewKey, blob });
        })
        .catch(() => {
          if (active) setPreview({ key: previewKey, blob: null });
        });
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        active = false;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "160px" },
    );
    const element = cardRef.current;
    if (element) observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [output.result.storageKey, previewKey, isImageOutput, isVideoOutput, previewEnabled]);
  return (
    <article className="converted-preview-card" ref={cardRef}>
      {(output.result.previewDataUrl || nativePreviewDataUrl) && previewEnabled ? (
        <div className="file-preview-frame">
          <img
            className="file-preview-media"
            src={output.result.previewDataUrl || nativePreviewDataUrl || undefined}
            alt={`${output.result.fileName} preview`}
            loading="lazy"
            decoding="async"
          />
        </div>
      ) : visualPreviewBlob ? (
        <FilePreview
          blob={visualPreviewBlob}
          label={output.result.fileName}
          extension={extension}
        />
      ) : (
        <div className="file-preview-placeholder" aria-hidden="true">
          <span>{extension.toUpperCase()}</span>
          <small>Stored locally</small>
        </div>
      )}
      <div className="converted-preview-info">
        <strong title={output.result.fileName}>{output.result.fileName}</strong>
        <span className="converted-preview-meta">
          <span className="converted-preview-format">{extension.toUpperCase()}</span>
          <span>{formatBytes(output.result.outputBytes)}</span>
        </span>
      </div>
      <div className="converted-preview-actions">
        <button
          className="preview-download-button"
          type="button"
          onClick={onDownload}
          aria-label={`${output.result.desktopOutputId ? "Open output location for" : "Download"} ${output.result.fileName}`}
          title={`${output.result.desktopOutputId ? "Open output location" : "Download"}: ${output.result.fileName}`}
          disabled={disabled}
        >
          <span aria-hidden="true">↓</span>
        </button>
        <button
          className="output-remove-button"
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${output.result.fileName} from downloads`}
          title="Remove from download list"
          disabled={disabled}
        >
          ×
        </button>
      </div>
    </article>
  );
}
export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const activeNativeJobIdRef = useRef<string | null>(null);
  const activeOcrConversionRef = useRef(false);
  const pendingDesktopRegistrationsRef = useRef<Map<string, Promise<string>>>(new Map());
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const autoConvertTimersRef = useRef<Map<string, number>>(new Map());
  const groupAutoConvertTimersRef = useRef<Map<string, number>>(new Map());
  const groupRevisionRef = useRef<Map<string, number>>(new Map());
  const itemRevisionRef = useRef<Map<string, number>>(new Map());
  const [queue, setQueueState] = useState<QueueItem[]>([]);
  const queueRef = useRef<QueueItem[]>([]);
  const setQueue = (update: QueueItem[] | ((current: QueueItem[]) => QueueItem[])) => {
    const next = typeof update === "function" ? update(queueRef.current) : update;
    queueRef.current = next;
    setQueueState(next);
  };
  const [queueStructureVersion, setQueueStructureVersion] = useState(0);
  const [filePageByGroup, setFilePageByGroup] = useState<Record<string, number>>({});
  const [groupPage, setGroupPage] = useState(0);
  const [dirtyGroupKeys, setDirtyGroupKeys] = useState<Set<string>>(() => new Set());
  const [targetsByGroup, setTargetsByGroup] = useState<Record<string, BrowserTarget[]>>({});
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string[]>>({});
  const [pdfDocumentConversionAvailable, setPdfDocumentConversionAvailable] = useState(false);
  const [imageCodecLoading, setImageCodecLoading] = useState(false);
  const [imageCodecError, setImageCodecError] = useState("");
  const [batchTargets, setBatchTargets] = useState<Record<string, string[]>>({});
  const [formatSearch, setFormatSearch] = useState<Record<string, string>>({});
  const [showAllTargets, setShowAllTargets] = useState<Record<string, boolean>>({});
  const [openFileTargets, setOpenFileTargets] = useState<string | null>(null);
  const [showAllFileTargets, setShowAllFileTargets] = useState<Record<string, boolean>>({});
  const [fileFormatSearch, setFileFormatSearch] = useState<Record<string, string>>({});
  const [batchSearch, setBatchSearch] = useState<Record<string, string>>({});
  const [showAllBatchTargets, setShowAllBatchTargets] = useState<Record<string, boolean>>({});
  const [metadataMode, setMetadataMode] = useState<"preserve" | "strip">("preserve");
  const [quality, setQuality] = useState(88);
  const [compression, setCompression] = useState(true);
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [busy, setBusy] = useState(false);
  const [packing, setPacking] = useState(false);
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{
    label: string;
    current: number;
    total: number;
  } | null>(null);
  const [notice, setNotice] = useState(
    "Files are processed locally on this device. Nothing is uploaded.",
  );

  useEffect(() => {
    const desktop = window.anytoanyDesktop;
    if (!desktop?.isDesktop) return;
    let active = true;
    void desktop
      .getRuntimeInfo()
      .then((runtimeInfo) => {
        if (active) setPdfDocumentConversionAvailable(runtimeInfo.pdfDocumentConversionAvailable);
      })
      .catch(() => {
        if (active) setPdfDocumentConversionAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    void pruneStaleStoredOutputs().catch(() => undefined);
    return () => {
      mountedRef.current = false;
      for (const timer of autoConvertTimersRef.current.values()) window.clearTimeout(timer);
      autoConvertTimersRef.current.clear();
      for (const timer of groupAutoConvertTimersRef.current.values()) window.clearTimeout(timer);
      groupAutoConvertTimersRef.current.clear();
      const desktop = window.anytoanyDesktop;
      if (desktop) {
        for (const item of queueRef.current) {
          if (item.desktopSourceId)
            void desktop.unregisterFile(item.desktopSourceId).catch(() => undefined);
        }
      }
    };
  }, []);

  const groups = useMemo<FileGroup[]>(() => {
    const grouped = new Map<string, FileGroup>();
    for (const item of queue) {
      const key = fileGroupKey(item.family, item.support, item.inputFormatId);
      const existing = grouped.get(key);
      if (existing) existing.items.push(item);
      else
        grouped.set(key, {
          key,
          family: item.family,
          support: item.support,
          inputFormatId: item.inputFormatId,
          inputFormatLabel: item.inputFormatLabel,
          items: [item],
        });
    }
    return [...grouped.values()].sort((a, b) => {
      if (a.support !== b.support) return a.support === "browser" ? -1 : 1;
      const familyOrder = familyLabel(a.family).localeCompare(familyLabel(b.family));
      return familyOrder || a.inputFormatLabel.localeCompare(b.inputFormatLabel);
    });
  }, [queue]);
  const maxGroupPage = Math.max(0, Math.ceil(groups.length / GROUP_PAGE_SIZE) - 1);
  const currentGroupPage = Math.min(groupPage, maxGroupPage);
  const groupStart = currentGroupPage * GROUP_PAGE_SIZE;
  const visibleGroups = groups.slice(groupStart, groupStart + GROUP_PAGE_SIZE);

  const hasPendingGroupChanges = useMemo(
    () =>
      groups.some(
        (group) =>
          dirtyGroupKeys.has(group.key) &&
          group.items.some(
            (item) =>
              item.selected &&
              resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length >
                0,
          ),
      ),
    [groups, dirtyGroupKeys, selectedTargets],
  );
  const hasActiveConversion = useMemo(
    () => queue.some((item) => item.status === "converting"),
    [queue],
  );

  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const groupsSignature = String(queueStructureVersion);
  const groupsSignatureRef = useRef(groupsSignature);
  groupsSignatureRef.current = groupsSignature;
  const batchableFamilies = useMemo(() => {
    const batchKeys = [
      ...new Set(
        groups
          .filter((group) => group.support === "browser")
          .map((group) => browserBatchKeyForFamily(group.family)),
      ),
    ];

    return batchKeys.flatMap((key) => {
      const familyGroups = groups.filter(
        (group) =>
          browserBatchKeyForFamily(group.family) === key &&
          group.support === "browser" &&
          (targetsByGroup[group.key]?.length ?? 0) > 0,
      );
      if (familyGroups.length < 2) return [];
      const firstTargets = targetsByGroup[familyGroups[0].key] ?? [];
      const commonTargets = firstTargets.filter((target) =>
        familyGroups.every((group) =>
          (targetsByGroup[group.key] ?? []).some((candidate) => candidate.id === target.id),
        ),
      );
      return commonTargets.length
        ? [
            {
              key,
              label: browserBatchLabelForKey(key),
              groups: familyGroups,
              targets: commonTargets,
            },
          ]
        : [];
    });
  }, [groups, targetsByGroup]);

  function applyBatchTarget(batchKey: string, targetId: string): void {
    const nextBatchTargets = (() => {
      const current = batchTargets[batchKey] ?? [];
      return current.includes(targetId)
        ? current.filter((id) => id !== targetId)
        : [...current, targetId];
    })();
    const familyGroups = groups.filter(
      (group) => browserBatchKeyForFamily(group.family) === batchKey && group.support === "browser",
    );
    const groupSelections = new Map<string, string[]>();
    for (const group of familyGroups) {
      groupSelections.set(
        group.key,
        nextBatchTargets.filter((id) =>
          (targetsByGroup[group.key] ?? []).some((target) => target.id === id),
        ),
      );
    }
    setBatchTargets((current) => ({ ...current, [batchKey]: nextBatchTargets }));
    invalidateGroupResults(familyGroups.map((group) => group.key));
    setSelectedTargets((current) => {
      const next = { ...current };
      for (const group of familyGroups) next[group.key] = groupSelections.get(group.key) ?? [];
      return next;
    });
    setQueue((current) =>
      current.map((item) => {
        const groupKey = fileGroupKey(item.family, item.support, item.inputFormatId);
        if (!groupSelections.has(groupKey)) return item;
        return {
          ...item,
          targetOverride: undefined,
          status: "ready",
          error: undefined,
        };
      }),
    );
    for (const group of familyGroups) {
      const groupTargets = groupSelections.get(group.key) ?? [];
      const resetGroup = {
        ...group,
        items: group.items.map((item) => ({ ...item, targetOverride: undefined })),
      };
      if (
        resetGroup.items.some(
          (item) =>
            item.selected && resolveOutputTargets(groupTargets, item.targetOverride).length > 0,
        )
      ) {
        scheduleGroupConversion(resetGroup, groupTargets);
      } else {
        setDirtyGroupKeys((current) => {
          const next = new Set(current);
          next.delete(group.key);
          return next;
        });
      }
    }
  }

  function invalidateGroupResults(groupKeys: string[]): void {
    const keys = new Set(groupKeys);
    for (const key of keys)
      groupRevisionRef.current.set(key, (groupRevisionRef.current.get(key) ?? 0) + 1);
    if (!keys.size) return;
    cancelScheduledGroupConversions(groupKeys);
    const removedKeys = queue
      .filter((item) => keys.has(fileGroupKey(item.family, item.support, item.inputFormatId)))
      .flatMap((item) => storedOutputKeys(item.results ?? []));
    void deleteStoredOutputs(removedKeys).catch(() => undefined);
    setQueue((current) =>
      current.map((item) =>
        keys.has(fileGroupKey(item.family, item.support, item.inputFormatId))
          ? { ...item, results: [], status: "ready", error: undefined }
          : item,
      ),
    );
    setDirtyGroupKeys((current) => new Set([...current, ...keys]));
  }

  function toggleGroupTarget(group: FileGroup, targetId: string): void {
    const chosen = selectedTargets[group.key] ?? [];
    const nextGroupTargets = chosen.includes(targetId)
      ? chosen.filter((id) => id !== targetId)
      : [...chosen, targetId];
    const itemChanges = reconcileGroupOutputSelection(chosen, nextGroupTargets, group.items);
    const changesByItem = new Map(itemChanges.map((change) => [change.itemId, change] as const));

    void deleteStoredOutputs(
      itemChanges.flatMap((change) => storedOutputKeys(change.removedResults)),
    ).catch(() => undefined);

    cancelScheduledGroupConversions([group.key]);
    for (const change of itemChanges) {
      itemRevisionRef.current.set(
        change.itemId,
        (itemRevisionRef.current.get(change.itemId) ?? 0) + 1,
      );
    }
    setDirtyGroupKeys((current) => {
      if (!current.has(group.key)) return current;
      const next = new Set(current);
      next.delete(group.key);
      return next;
    });
    setSelectedTargets((current) => ({ ...current, [group.key]: nextGroupTargets }));
    setQueue((current) =>
      current.map((item) => {
        const change = changesByItem.get(item.id);
        if (!change) return item;
        return {
          ...item,
          results: change.retainedResults,
          status:
            group.support === "browser" && item.selected && change.targetsToConvert.length > 0
              ? "converting"
              : change.retainedResults.length
                ? "done"
                : "ready",
          error: undefined,
        };
      }),
    );

    const batchKey = browserBatchKeyForFamily(group.family);
    setBatchTargets((current) => ({ ...current, [batchKey]: [] }));

    let scheduledCount = 0;
    if (group.support === "browser") {
      for (const change of itemChanges) {
        if (!change.targetsToConvert.length) continue;
        const item = group.items.find((entry) => entry.id === change.itemId);
        if (!item?.selected) continue;
        scheduleItemConversion(group, item, change.targetsToConvert);
        scheduledCount += change.targetsToConvert.length;
      }
    }
    if (!scheduledCount && !nextGroupTargets.length) {
      setNotice("No output formats are selected for this group.");
    }
  }

  function toggleItemTarget(
    group: FileGroup,
    itemId: string,
    targetId: string,
    inheritedTargets: string[],
  ): void {
    const item = queue.find((entry) => entry.id === itemId);
    if (!item) return;
    const currentTargets = resolveOutputTargets(inheritedTargets, item.targetOverride);
    const nextTargets = currentTargets.includes(targetId)
      ? currentTargets.filter((id) => id !== targetId)
      : [...currentTargets, targetId];
    const matchesGroup =
      nextTargets.length === inheritedTargets.length &&
      nextTargets.every((id) => inheritedTargets.includes(id));
    const selectionChange = reconcileOutputSelection(
      currentTargets,
      nextTargets,
      item.results ?? [],
    );
    const targetsToConvert = selectionChange.targetsToConvert;
    void deleteStoredOutputs(storedOutputKeys(selectionChange.removedResults)).catch(
      () => undefined,
    );
    itemRevisionRef.current.set(itemId, (itemRevisionRef.current.get(itemId) ?? 0) + 1);
    setQueue((current) =>
      current.map((entry) =>
        entry.id === itemId
          ? {
              ...entry,
              targetOverride: matchesGroup ? undefined : nextTargets,
              results: selectionChange.retainedResults,
              status:
                group.support === "browser" && item.selected && targetsToConvert.length
                  ? "converting"
                  : selectionChange.retainedResults.length
                    ? "done"
                    : "ready",
              error: undefined,
            }
          : entry,
      ),
    );
    if (group.support === "browser" && item.selected && targetsToConvert.length > 0) {
      scheduleItemConversion(group, item, targetsToConvert);
    } else {
      cancelScheduledItemConversion(item.id);
      if (group.support !== "browser" && nextTargets.length) {
        setNotice("This file requires a specialist desktop conversion engine.");
      } else if (!nextTargets.length) {
        setNotice(`No output formats selected for ${item.file.name}.`);
      }
    }
  }

  function resetItemToGroupOutputs(group: FileGroup, itemId: string): void {
    const item = queue.find((entry) => entry.id === itemId);
    if (!item) return;
    const inheritedTargets = selectedTargets[group.key] ?? [];
    const currentTargets = resolveOutputTargets(inheritedTargets, item.targetOverride);
    const selectionChange = reconcileOutputSelection(
      currentTargets,
      inheritedTargets,
      item.results ?? [],
    );
    const targetsToConvert = selectionChange.targetsToConvert;
    void deleteStoredOutputs(storedOutputKeys(selectionChange.removedResults)).catch(
      () => undefined,
    );
    itemRevisionRef.current.set(itemId, (itemRevisionRef.current.get(itemId) ?? 0) + 1);
    setQueue((current) =>
      current.map((entry) =>
        entry.id === itemId
          ? {
              ...entry,
              targetOverride: undefined,
              results: selectionChange.retainedResults,
              status:
                group.support === "browser" && item.selected && targetsToConvert.length
                  ? "converting"
                  : selectionChange.retainedResults.length
                    ? "done"
                    : "ready",
              error: undefined,
            }
          : entry,
      ),
    );
    setOpenFileTargets((current) => (current === itemId ? null : current));
    setFileFormatSearch((current) => ({ ...current, [itemId]: "" }));
    setShowAllFileTargets((current) => ({ ...current, [itemId]: false }));
    if (group.support === "browser" && item.selected && targetsToConvert.length > 0) {
      scheduleItemConversion(group, item, targetsToConvert);
    }
  }

  function cancelScheduledItemConversion(itemId: string): void {
    const timer = autoConvertTimersRef.current.get(itemId);
    if (timer !== undefined) window.clearTimeout(timer);
    autoConvertTimersRef.current.delete(itemId);
  }

  function cancelScheduledGroupConversions(groupKeys: string[]): void {
    const keys = new Set(groupKeys);
    for (const groupKey of keys) {
      const timer = groupAutoConvertTimersRef.current.get(groupKey);
      if (timer !== undefined) window.clearTimeout(timer);
      groupAutoConvertTimersRef.current.delete(groupKey);
    }
    for (const item of queue) {
      if (keys.has(fileGroupKey(item.family, item.support, item.inputFormatId)))
        cancelScheduledItemConversion(item.id);
    }
  }

  function scheduleGroupConversion(group: FileGroup, targetIds: string[]): void {
    for (const item of group.items) cancelScheduledItemConversion(item.id);
    const previousTimer = groupAutoConvertTimersRef.current.get(group.key);
    if (previousTimer !== undefined) window.clearTimeout(previousTimer);
    groupAutoConvertTimersRef.current.delete(group.key);
    const hasSelectedOutputs = group.items.some(
      (item) => item.selected && resolveOutputTargets(targetIds, item.targetOverride).length > 0,
    );
    if (group.support !== "browser" || !hasSelectedOutputs) return;
    const revision = groupRevisionRef.current.get(group.key) ?? 0;
    const timer = window.setTimeout(() => {
      groupAutoConvertTimersRef.current.delete(group.key);
      const latestGroup = groupsRef.current.find((entry) => entry.key === group.key);
      if (!latestGroup) return;
      if (busyRef.current || packing) {
        scheduleGroupConversion(latestGroup, targetIds);
        return;
      }
      void convertOneGroup(latestGroup, targetIds, true, revision);
    }, 500);
    groupAutoConvertTimersRef.current.set(group.key, timer);
  }

  function scheduleItemConversion(group: FileGroup, item: QueueItem, targetIds: string[]): void {
    cancelScheduledItemConversion(item.id);
    if (groupAutoConvertTimersRef.current.has(group.key)) return;
    const revision = groupRevisionRef.current.get(group.key) ?? 0;
    const timer = window.setTimeout(() => {
      autoConvertTimersRef.current.delete(item.id);
      if (busyRef.current) {
        scheduleItemConversion(group, item, targetIds);
        return;
      }
      const latestGroup = groupsRef.current.find((entry) => entry.key === group.key);
      const latestItem = latestGroup?.items.find((entry) => entry.id === item.id);
      if (latestGroup && latestItem?.selected)
        void convertOneFileWithTargets(latestGroup, latestItem, targetIds, revision);
    }, 450);
    autoConvertTimersRef.current.set(item.id, timer);
  }

  useEffect(() => {
    let active = true;
    const effectGroupsSignature = groupsSignature;
    const initialGroups = groupsRef.current;
    const hasImageGroups = initialGroups.some(
      (group) =>
        (group.family === "image" || group.family === "pdf") && group.support === "browser",
    );
    const fastImageExtensions = [
      ".jpg",
      ".jpeg",
      ".jpe",
      ".jfif",
      ".jif",
      ".pjpeg",
      ".pjp",
      ".png",
      ".apng",
      ".webp",
      ".gif",
      ".bmp",
      ".tif",
      ".tiff",
      ".heic",
      ".heif",
      ".hif",
      ".heifs",
    ];
    const fastImageMimeTypes = new Set([
      "image/jpeg",
      "image/jpg",
      "image/pjpeg",
      "image/png",
      "image/x-png",
      "image/webp",
      "image/gif",
      "image/bmp",
      "image/x-ms-bmp",
      "image/tiff",
      "image/tif",
      "image/heic",
      "image/heif",
      "image/avif",
    ]);
    const canUseFastImageTargets = (files: readonly File[]) =>
      files.length > 0 &&
      files.every((file) => {
        const name = file.name.toLowerCase();
        const mime = file.type.toLowerCase().split(";")[0].trim();
        return (
          fastImageExtensions.some((extension) => name.endsWith(extension)) ||
          fastImageMimeTypes.has(mime)
        );
      });
    const initialTargets: Record<string, BrowserTarget[]> = {};
    const addDesktopPdfTargets = (group: FileGroup, options: BrowserTarget[]): BrowserTarget[] => {
      if (
        !pdfDocumentConversionAvailable ||
        !window.anytoanyDesktop?.isDesktop ||
        group.family !== "pdf"
      )
        return options;
      return [
        ...options,
        {
          id: "pdf-docx",
          label: "Word document (DOCX)",
          extension: "docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          description:
            "Reconstruct selectable PDF text and page objects into an editable Word document for PDFs up to 512 MB. To preserve page appearance, LibreOffice may position text in editable text boxes; tables, columns and reading order can need manual correction. Scanned pages remain images and are not OCR-converted.",
          engine: "document",
          category: "Word documents",
        },
        {
          id: "pdf-doc",
          label: "Legacy Word document (DOC)",
          extension: "doc",
          mimeType: "application/msword",
          description:
            "Create a legacy Word document from PDFs up to 512 MB using LibreOffice Writer PDF Import. Layout and text positions may need manual correction; scanned pages remain images and are not OCR-converted.",
          engine: "document",
          category: "Word documents",
        },
        {
          id: "pdf-ocr-docx",
          label: "Scanned PDF → OCR Word (DOCX)",
          extension: "docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          description:
            "Use browser OCR to recognise scanned PDF pages, then create an editable flowing Word document. Limited to 75 MB and 50 pages. Original page layout, tables and graphics are not reconstructed.",
          engine: "ocr-document",
          category: "Word documents · OCR",
        },
      ];
    };

    for (const group of initialGroups) {
      const files = group.items.map((item) => item.file);
      const options = getBrowserTargets(group.family, group.support, files, [], []);
      const initialOptions =
        group.family === "image" && !canUseFastImageTargets(files)
          ? options.filter((target) => target.id === "inspect-txt")
          : options;
      initialTargets[group.key] = addDesktopPdfTargets(group, initialOptions);
    }

    setTargetsByGroup(initialTargets);
    setImageCodecError("");
    setImageCodecLoading(hasImageGroups);
    setSelectedTargets((current) => {
      const nextSelected = { ...current };
      for (const group of initialGroups) {
        const options = initialTargets[group.key] ?? [];
        const files = group.items.map((item) => item.file);
        const deferredImage = group.family === "image" && !canUseFastImageTargets(files);
        const hasCurrentSelection = Object.hasOwn(current, group.key);

        if (deferredImage) continue;
        const rememberedBatchTargets = batchTargets[browserBatchKeyForFamily(group.family)] ?? [];
        const currentTargets = current[group.key] ?? [];
        const validBatchTargets = rememberedBatchTargets.filter((id) =>
          options.some((option) => option.id === id),
        );
        const validCurrentTargets = currentTargets.filter((id) =>
          options.some((option) => option.id === id),
        );
        const preferredDefault = orderTargetsForFamily(group.family, options)[0]?.id;
        nextSelected[group.key] = validBatchTargets.length
          ? validBatchTargets
          : hasCurrentSelection
            ? validCurrentTargets
            : preferredDefault
              ? [preferredDefault]
              : [];
      }
      return nextSelected;
    });

    if (!hasImageGroups) {
      setImageCodecLoading(false);
      return () => {
        active = false;
      };
    }

    void (async () => {
      let codecError = "";
      const imageFormatsPromise = detectBrowserImageFormats().catch((error: unknown) => {
        codecError = error instanceof Error ? error.message : String(error);
        return [];
      });
      const encodersPromise = detectBrowserImageEncoders().catch(() => [] as string[]);
      const [imageFormats, encoders] = await Promise.all([imageFormatsPromise, encodersPromise]);
      if (!active || effectGroupsSignature !== groupsSignatureRef.current) return;

      const nextTargets: Record<string, BrowserTarget[]> = {};
      for (const group of groupsRef.current) {
        const files = group.items.map((item) => item.file);
        let options = getBrowserTargets(group.family, group.support, files, encoders, imageFormats);
        if (group.family === "image" && canUseFastImageTargets(files)) {
          const immediateOptions = getBrowserTargets(
            group.family,
            group.support,
            files,
            encoders,
            [],
          );
          const immediateExtensions = new Set(
            immediateOptions.map((target) => target.extension.toLowerCase()),
          );

          options = [
            ...immediateOptions,
            ...options.filter((target) => !immediateExtensions.has(target.extension.toLowerCase())),
          ];
        }
        nextTargets[group.key] = addDesktopPdfTargets(group, options);
      }
      if (!active || effectGroupsSignature !== groupsSignatureRef.current) return;

      setTargetsByGroup(nextTargets);
      setImageCodecError(codecError);
      setImageCodecLoading(false);
      setSelectedTargets((current) => {
        const nextSelected: Record<string, string[]> = {};
        const aliases: Record<string, string> = {
          "pdf-png": "pdf-pages:png",
          "pdf-jpg": "pdf-pages:jpeg",
        };
        for (const group of groupsRef.current) {
          const options = nextTargets[group.key] ?? [];
          const previousOptions = initialTargets[group.key] ?? [];
          const resolveAvailableId = (id: string): string | undefined => {
            if (options.some((option) => option.id === id)) return id;
            const alias = aliases[id];
            if (alias && options.some((option) => option.id === alias)) return alias;
            const previous = previousOptions.find((option) => option.id === id);
            if (!previous) return undefined;
            return options.find(
              (option) => option.extension.toLowerCase() === previous.extension.toLowerCase(),
            )?.id;
          };
          const rememberedBatchTargets = batchTargets[browserBatchKeyForFamily(group.family)] ?? [];
          const validBatchTargets = rememberedBatchTargets
            .map(resolveAvailableId)
            .filter((id): id is string => Boolean(id));
          const currentTargets = current[group.key] ?? [];
          const validCurrentTargets = currentTargets
            .map(resolveAvailableId)
            .filter((id): id is string => Boolean(id));
          const hasCurrentSelection = Object.hasOwn(current, group.key);
          const preferredDefault = orderTargetsForFamily(group.family, options)[0]?.id;
          nextSelected[group.key] = validBatchTargets.length
            ? [...new Set(validBatchTargets)]
            : hasCurrentSelection
              ? [...new Set(validCurrentTargets)]
              : preferredDefault
                ? [preferredDefault]
                : [];
        }
        return nextSelected;
      });
      if (codecError) {
        setNotice(
          "Extended image formats could not be loaded. Common browser outputs remain available where supported.",
        );
      }
    })().catch((error: unknown) => {
      if (!active) return;
      setImageCodecLoading(false);
      setImageCodecError(error instanceof Error ? error.message : String(error));
      setNotice(
        "The local browser codec engine could not be initialised. Common browser image outputs may still be available.",
      );
    });
    return () => {
      active = false;
    };
  }, [groupsSignature, batchTargets, pdfDocumentConversionAvailable]);

  const completedItems = useMemo(
    () => queue.filter((item) => (item.results?.length ?? 0) > 0),
    [queue],
  );
  const totalSourceBytes = useMemo(
    () => queue.reduce((sum, item) => sum + item.file.size, 0),
    [queue],
  );
  const totalOutputBytes = useMemo(
    () =>
      queue.reduce(
        (sum, item) =>
          sum +
          (item.results ?? []).reduce((fileSum, output) => fileSum + output.result.outputBytes, 0),
        0,
      ),
    [queue],
  );
  const totalOutputCount = useMemo(
    () => queue.reduce((sum, item) => sum + (item.results?.length ?? 0), 0),
    [queue],
  );
  const convertibleSelectedCount = useMemo(
    () =>
      groups.reduce((sum, group) => {
        if (group.support !== "browser" || !(targetsByGroup[group.key]?.length ?? 0)) return sum;
        return (
          sum +
          group.items.filter(
            (item) =>
              item.selected &&
              resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length >
                0,
          ).length
        );
      }, 0),
    [groups, targetsByGroup, selectedTargets],
  );
  const convertibleOutputCount = useMemo(
    () =>
      groups.reduce((sum, group) => {
        if (group.support !== "browser" || !(targetsByGroup[group.key]?.length ?? 0)) return sum;
        return (
          sum +
          group.items
            .filter((item) => item.selected)
            .reduce(
              (fileSum, item) =>
                fileSum +
                resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length,
              0,
            )
        );
      }, 0),
    [groups, targetsByGroup, selectedTargets],
  );

  async function ensureDesktopSource(item: QueueItem): Promise<string> {
    const desktop = window.anytoanyDesktop;
    if (!desktop)
      throw new Error("Native desktop processing is not available in this app session.");
    if (item.desktopSourceId) return item.desktopSourceId;
    const latest = queueRef.current.find((entry) => entry.id === item.id);
    if (latest?.desktopSourceId) return latest.desktopSourceId;
    const pending = pendingDesktopRegistrationsRef.current.get(item.id);
    if (pending) return pending;
    const registration = desktop
      .registerFile(item.file)
      .then(async (registered) => {
        const current = queueRef.current.find((entry) => entry.id === item.id);
        if (!mountedRef.current || !current) {
          await desktop.unregisterFile(registered.sourceId).catch(() => undefined);
          throw new Error(
            "This file was removed from the queue before native processing could start.",
          );
        }
        if (current.desktopSourceId) {
          await desktop.unregisterFile(registered.sourceId).catch(() => undefined);
          return current.desktopSourceId;
        }
        setQueue((entries) =>
          entries.map((entry) =>
            entry.id === item.id ? { ...entry, desktopSourceId: registered.sourceId } : entry,
          ),
        );
        return registered.sourceId;
      })
      .finally(() => {
        pendingDesktopRegistrationsRef.current.delete(item.id);
      });
    pendingDesktopRegistrationsRef.current.set(item.id, registration);
    return registration;
  }

  function addFiles(fileList: FileList | File[]): void {
    if (busyRef.current || busy || packing) {
      setNotice("Finish the current batch action before adding more files.");
      return;
    }
    if (!fileList.length) return;
    const currentQueue = queueRef.current;
    const currentFileCount = currentQueue.length;
    const currentBytes = currentQueue.reduce((sum, item) => sum + item.file.size, 0);
    const additions: QueueItem[] = [];
    let rejected = 0;
    let bytes = currentBytes;
    const desktop = window.anytoanyDesktop?.isDesktop === true;
    for (let index = 0; index < fileList.length; index += 1) {
      if (
        currentFileCount + additions.length >=
        (desktop ? MAX_DESKTOP_BATCH_FILES : MAX_BROWSER_BATCH_FILES)
      ) {
        rejected += fileList.length - index;
        break;
      }
      const file = fileList[index];
      if (!file) continue;
      const allowed = desktop
        ? isDesktopBatchFileAllowed(
            currentFileCount,
            currentBytes,
            additions.length,
            bytes - currentBytes,
            file.size,
          )
        : isBrowserBatchFileAllowed(
            currentFileCount,
            currentBytes,
            additions.length,
            bytes - currentBytes,
            file.size,
          );
      if (!allowed) {
        rejected += 1;
        continue;
      }
      const classification = classifyBrowserFile(file);
      additions.push({
        id: makeId(file),
        file,
        family: classification.family,
        support: classification.support,
        inputFormatId: classification.formatKey,
        inputFormatLabel: classification.formatLabel,
        selected: true,
        status: "ready",
      });
      bytes += file.size;
    }
    if (additions.length) {
      const nextQueue = [...currentQueue, ...additions];
      setQueue(nextQueue);
      setQueueStructureVersion((current) => current + 1);
    }
    const limitMessage = desktop
      ? `The desktop queue supports up to ${MAX_DESKTOP_BATCH_FILES.toLocaleString()} files. Some files exceeded the safe numeric size range.`
      : `Browser queue limits: ${MAX_BROWSER_BATCH_FILES.toLocaleString()} files, ${formatBytes(MAX_BROWSER_BATCH_SOURCE_BYTES)} total and ${formatBytes(MAX_BROWSER_BATCH_FILE_BYTES)} per file.`;
    setNotice(
      additions.length
        ? `${additions.length} file${additions.length === 1 ? "" : "s"} added and grouped by conversion capability.${desktop ? " Desktop media and PDF-to-Word conversions use native engines when available." : ""}${rejected ? ` ${rejected} skipped by ${desktop ? "desktop" : "browser"} limits.` : " Choose an output for each group."}`
        : rejected
          ? limitMessage
          : "No files were accepted. Check the file queue limits.",
    );
  }

  function removeFile(id: string): void {
    const removed = queue.find((item) => item.id === id);
    if (removed) itemRevisionRef.current.set(id, (itemRevisionRef.current.get(id) ?? 0) + 1);
    if (removed?.desktopSourceId && window.anytoanyDesktop) {
      void window.anytoanyDesktop.unregisterFile(removed.desktopSourceId).catch(() => undefined);
    }
    void deleteStoredOutputs(storedOutputKeys(removed?.results ?? [])).catch(() => undefined);
    const nextQueue = queueRef.current.filter((item) => item.id !== id);
    setQueue(nextQueue);
    setQueueStructureVersion((current) => current + 1);
    if (
      removed &&
      queue.filter(
        (item) =>
          fileGroupKey(item.family, item.support, item.inputFormatId) ===
          fileGroupKey(removed.family, removed.support, removed.inputFormatId),
      ).length === 1
    ) {
      const removedGroupKey = fileGroupKey(removed.family, removed.support, removed.inputFormatId);
      setDirtyGroupKeys((current) => {
        const next = new Set(current);
        next.delete(removedGroupKey);
        return next;
      });
    }
    cancelScheduledItemConversion(id);
    setOpenFileTargets((current) => (current === id ? null : current));
    setShowAllFileTargets((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setFileFormatSearch((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }
  function clearQueue(): void {
    if (busy || packing) return;
    for (const group of groupsRef.current)
      groupRevisionRef.current.set(group.key, (groupRevisionRef.current.get(group.key) ?? 0) + 1);
    for (const timer of autoConvertTimersRef.current.values()) window.clearTimeout(timer);
    autoConvertTimersRef.current.clear();
    for (const timer of groupAutoConvertTimersRef.current.values()) window.clearTimeout(timer);
    groupAutoConvertTimersRef.current.clear();
    if (window.anytoanyDesktop) {
      for (const item of queueRef.current) {
        if (item.desktopSourceId)
          void window.anytoanyDesktop.unregisterFile(item.desktopSourceId).catch(() => undefined);
      }
    }
    setQueue([]);
    setDirtyGroupKeys(new Set());
    setTargetsByGroup({});
    setSelectedTargets({});
    setBatchTargets({});
    setShowAllTargets({});
    setOpenFileTargets(null);
    setShowAllFileTargets({});
    setFileFormatSearch({});
    void clearStoredOutputsForSession(RESULT_SESSION_ID).catch(() => undefined);
    setQueueStructureVersion((current) => current + 1);
    setFilePageByGroup({});
    setGroupPage(0);
    setImageCodecError("");
    setNotice("Workspace cleared. Source files and converted results were released from the page.");
  }

  function removeItemOutput(itemId: string, targetId: string): void {
    const item = queue.find((entry) => entry.id === itemId);
    const removed = item?.results?.find((output) => output.targetId === targetId);
    if (!item || !removed || item.status === "converting" || busy || packing) return;
    void deleteStoredOutputs(removed.result.storageKey ? [removed.result.storageKey] : []).catch(
      () => undefined,
    );
    setQueue((current) =>
      current.map((entry) => {
        if (entry.id !== itemId) return entry;
        const results = (entry.results ?? []).filter((output) => output.targetId !== targetId);
        return { ...entry, results, status: results.length ? "done" : "ready", error: undefined };
      }),
    );
    setNotice(`Removed ${removed.result.fileName} from this file's download list.`);
  }

  function selectAllFiles(): void {
    setQueue((current) =>
      current.map((item) => {
        const groupKey = fileGroupKey(item.family, item.support, item.inputFormatId);
        const targets = resolveOutputTargets(selectedTargets[groupKey] ?? [], item.targetOverride);
        return {
          ...item,
          selected: true,
          status: item.support === "browser" && targets.length ? "converting" : item.status,
        };
      }),
    );
    for (const group of groupsRef.current)
      scheduleGroupConversion(
        { ...group, items: group.items.map((item) => ({ ...item, selected: true })) },
        selectedTargets[group.key] ?? [],
      );
  }

  function toggleFile(id: string, selected: boolean): void {
    const item = queue.find((entry) => entry.id === id);
    if (!item) return;
    itemRevisionRef.current.set(id, (itemRevisionRef.current.get(id) ?? 0) + 1);
    const itemTargets = resolveOutputTargets(
      selectedTargets[fileGroupKey(item.family, item.support, item.inputFormatId)] ?? [],
      item.targetOverride,
    );
    setQueue((current) =>
      current.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              selected,
              status: selected
                ? item.support === "browser" && itemTargets.length
                  ? "converting"
                  : entry.status
                : entry.results?.length
                  ? "done"
                  : "ready",
            }
          : entry,
      ),
    );
    if (selected) {
      const group = groupsRef.current.find(
        (entry) => entry.key === fileGroupKey(item.family, item.support, item.inputFormatId),
      );
      if (group && itemTargets.length) scheduleItemConversion(group, item, itemTargets);
    } else {
      cancelScheduledItemConversion(id);
    }
  }
  function toggleGroup(group: FileGroup, selected: boolean): void {
    for (const item of group.items)
      itemRevisionRef.current.set(item.id, (itemRevisionRef.current.get(item.id) ?? 0) + 1);
    if (!selected) cancelScheduledGroupConversions([group.key]);
    const groupTargets = selectedTargets[group.key] ?? [];
    setQueue((current) =>
      current.map((item) => {
        if (fileGroupKey(item.family, item.support, item.inputFormatId) !== group.key) return item;
        const hasTargets = resolveOutputTargets(groupTargets, item.targetOverride).length > 0;
        return {
          ...item,
          selected,
          status: selected
            ? group.support === "browser" && hasTargets
              ? "converting"
              : item.status
            : item.results?.length
              ? "done"
              : "ready",
        };
      }),
    );
    if (selected) {
      const updatedGroup = { ...group, items: group.items.map((item) => ({ ...item, selected })) };
      scheduleGroupConversion(updatedGroup, groupTargets);
    }
  }

  const convertOptions: BrowserConvertOptions = {
    quality,
    width: width.trim() ? Number(width) : undefined,
    height: height.trim() ? Number(height) : undefined,
    compression,
    metadata: metadataMode,
  };
  const convertOptionsRef = useRef(convertOptions);
  convertOptionsRef.current = convertOptions;

  async function convertGroup(
    group: FileGroup,
    onlySelected = true,
    onlyItemId?: string,
    onlyItemTargetIds?: string[],
    groupTargetOverride?: string[],
    background = false,
    revision?: number,
  ): Promise<number> {
    const groupTargetIds = groupTargetOverride ?? selectedTargets[group.key] ?? [];
    const availableTargets = targetsByGroup[group.key] ?? [];
    const activeOptions = convertOptionsRef.current;
    const getItemTargets = (item: QueueItem) =>
      onlyItemId === item.id && onlyItemTargetIds
        ? onlyItemTargetIds
        : resolveOutputTargets(groupTargetIds, item.targetOverride);
    const items = group.items.filter(
      (item) =>
        (onlyItemId ? item.id === onlyItemId : onlySelected ? item.selected : true) &&
        getItemTargets(item).length > 0,
    );
    const expectedGroupRevision = revision ?? groupRevisionRef.current.get(group.key) ?? 0;
    const startingItemRevisions = new Map(
      items.map((item) => [item.id, itemRevisionRef.current.get(item.id) ?? 0]),
    );
    const totalTasks = items.reduce((sum, item) => sum + getItemTargets(item).length, 0);
    const pendingUpdates = new Map<string, QueueItem>();
    const createdStorageKeys = new Map<string, Set<string>>();
    const obsoleteStorageKeys = new Map<string, Set<string>>();
    const allCreatedStorageKeys = new Set<string>();
    let completedTasks = 0;
    let succeeded = 0;
    let processedItems = 0;
    const processedItemIds = new Set<string>();
    let lastProgressUpdate = 0;
    const flushUpdates = () => {
      if (!pendingUpdates.size) return;
      const updates = new Map(pendingUpdates);
      pendingUpdates.clear();
      setQueue((current) => current.map((entry) => updates.get(entry.id) ?? entry));
    };
    const updateItem = (item: QueueItem, patch: Partial<QueueItem>) => {
      const current = pendingUpdates.get(item.id) ?? item;
      pendingUpdates.set(item.id, { ...current, ...patch });
    };
    const discardItemResults = (itemId: string) => {
      pendingUpdates.delete(itemId);
      const keys = [...(createdStorageKeys.get(itemId) ?? [])];
      succeeded = Math.max(0, succeeded - keys.length);
      createdStorageKeys.delete(itemId);
      obsoleteStorageKeys.delete(itemId);
      for (const key of keys) allCreatedStorageKeys.delete(key);
      if (keys.length) void deleteStoredOutputs(keys).catch(() => undefined);
    };
    const discardGroupResults = () => {
      pendingUpdates.clear();
      const keys = new Set(allCreatedStorageKeys);
      for (const obsolete of obsoleteStorageKeys.values()) {
        for (const key of obsolete) keys.add(key);
      }
      succeeded = Math.max(0, succeeded - allCreatedStorageKeys.size);
      allCreatedStorageKeys.clear();
      createdStorageKeys.clear();
      obsoleteStorageKeys.clear();
      if (keys.size) void deleteStoredOutputs([...keys]).catch(() => undefined);
    };
    const updateProgress = (label: string) => {
      if (background) return;
      const now = Date.now();
      if (
        completedTasks !== 1 &&
        completedTasks !== totalTasks &&
        now - lastProgressUpdate < PROGRESS_UPDATE_INTERVAL
      )
        return;
      lastProgressUpdate = now;
      setProgress({ label, current: completedTasks, total: totalTasks });
    };

    for (const item of items) {
      if (cancelRef.current) break;
      if ((groupRevisionRef.current.get(group.key) ?? 0) !== expectedGroupRevision) {
        discardGroupResults();
        return succeeded;
      }
      if (background && !item.selected) {
        processedItemIds.add(item.id);
        continue;
      }
      const itemRevision = startingItemRevisions.get(item.id) ?? 0;
      if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
        discardItemResults(item.id);
        processedItemIds.add(item.id);
        continue;
      }
      const itemTargetIds = getItemTargets(item);
      if (!itemTargetIds.length) continue;
      let workingResults = [...(item.results ?? [])];
      let itemError = "";
      let itemWasChanged = false;
      updateItem(item, { status: "converting", error: undefined, results: workingResults });
      if (processedItems === 0) flushUpdates();

      for (const targetId of itemTargetIds) {
        if ((groupRevisionRef.current.get(group.key) ?? 0) !== expectedGroupRevision) {
          discardGroupResults();
          return succeeded;
        }
        if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
          discardItemResults(item.id);
          itemWasChanged = true;
          break;
        }
        const target = availableTargets.find((entry) => entry.id === targetId);
        if (!target) continue;
        completedTasks += 1;
        updateProgress(`${item.file.name} → ${target.extension.toUpperCase()}`);
        try {
          const signature = optionsSignature(target, activeOptions);
          const desktop = window.anytoanyDesktop;
          const useNativeMedia = Boolean(desktop?.isDesktop && target.engine === "media");
          const useNativeDocument = Boolean(desktop?.isDesktop && target.engine === "document");
          const useNativeOcrDocument = Boolean(
            desktop?.isDesktop && target.engine === "ocr-document",
          );
          if (
            desktop?.isDesktop &&
            item.file.size > MAX_BROWSER_BATCH_FILE_BYTES &&
            !useNativeMedia &&
            !useNativeDocument
          ) {
            if (useNativeOcrDocument) {
              throw new Error(
                "Scanned PDF → OCR Word is limited to 75 MiB. For larger PDFs, use PDF → DOCX only when the document contains selectable text; scanned pages otherwise remain page images.",
              );
            }
            throw new Error(
              "This file is queued safely, but its selected conversion route uses the browser engine and cannot process files above the browser size limit. Choose a supported native desktop output.",
            );
          }
          let storedResult: StoredConversionResult;
          if ((useNativeMedia || useNativeDocument || useNativeOcrDocument) && desktop) {
            const sourceId = await ensureDesktopSource(item);
            const jobId = crypto.randomUUID();
            activeNativeJobIdRef.current = jobId;
            const stopListening = desktop.onMediaProgress((nativeProgress) => {
              if (nativeProgress.jobId !== jobId || background) return;
              const percent = Math.max(0, Math.min(100, nativeProgress.percent));
              const elapsedLabel =
                typeof nativeProgress.elapsedSeconds === "number"
                  ? ` · ${Math.floor(nativeProgress.elapsedSeconds / 60)}:${String(
                      nativeProgress.elapsedSeconds % 60,
                    ).padStart(2, "0")}`
                  : "";
              const progressDetail =
                useNativeDocument || useNativeOcrDocument
                  ? `${nativeProgress.phase?.replaceAll("-", " ") || "Preparing Word document"}${elapsedLabel}`
                  : `${Math.floor(nativeProgress.currentSeconds)}s / ${Math.ceil(nativeProgress.durationSeconds)}s`;
              setProgress({
                label: `${item.file.name} · ${progressDetail} · ${Math.round(percent)}%`,
                current: completedTasks,
                total: totalTasks,
              });
            });
            try {
              let nativeOutput: Awaited<ReturnType<typeof desktop.convertMedia>>;
              if (useNativeMedia) {
                nativeOutput = await desktop.convertMedia({
                  jobId,
                  sourceId,
                  targetId: target.id,
                  options: {
                    quality: activeOptions.quality,
                    width: activeOptions.width,
                    height: activeOptions.height,
                    metadata: activeOptions.metadata,
                  },
                });
              } else if (useNativeOcrDocument) {
                if (!background) {
                  setProgress({
                    label: `${item.file.name} · OCR scanning PDF pages`,
                    current: completedTasks,
                    total: totalTasks,
                  });
                }
                activeOcrConversionRef.current = true;
                let recognizedText: string;
                try {
                  const ocrResult = await convertInBrowser(item.file, "pdf-ocr-txt", activeOptions);
                  recognizedText = await ocrResult.blob.text();
                } finally {
                  activeOcrConversionRef.current = false;
                }
                if (cancelRef.current) throw new Error("Conversion cancelled.");
                nativeOutput = await desktop.convertPdfOcrDocument({
                  jobId,
                  sourceId,
                  text: recognizedText,
                });
              } else {
                nativeOutput = await desktop.convertPdfDocument({
                  jobId,
                  sourceId,
                  targetId: target.id as "pdf-docx" | "pdf-doc",
                });
              }
              storedResult = {
                fileName: nativeOutput.fileName,
                mimeType: nativeOutput.mimeType,
                sourceBytes: nativeOutput.sourceBytes,
                outputBytes: nativeOutput.outputBytes,
                desktopOutputId: nativeOutput.outputId,
                previewDataUrl: nativeOutput.previewDataUrl,
                outputDirectoryLabel: nativeOutput.outputDirectoryLabel,
              };
            } finally {
              stopListening();
              if (activeNativeJobIdRef.current === jobId) activeNativeJobIdRef.current = null;
            }
          } else {
            const output =
              target.engine === "media"
                ? await convertMediaInBrowser(
                    item.file,
                    target,
                    activeOptions,
                    (current, total) => {
                      const now = Date.now();
                      if (!background && now - lastProgressUpdate >= PROGRESS_UPDATE_INTERVAL) {
                        lastProgressUpdate = now;
                        setProgress({
                          label: `${item.file.name} · ${Math.floor(current)}s / ${Math.ceil(total)}s`,
                          current: completedTasks,
                          total: totalTasks,
                        });
                      }
                    },
                  )
                : await convertInBrowser(item.file, target.id, activeOptions);
            const storageKey = makeOutputStorageKey(item.id, target.id);
            await writeStoredOutput(storageKey, output.blob);
            const itemStorageKeys = createdStorageKeys.get(item.id) ?? new Set<string>();
            itemStorageKeys.add(storageKey);
            createdStorageKeys.set(item.id, itemStorageKeys);
            allCreatedStorageKeys.add(storageKey);
            storedResult = {
              fileName: output.fileName,
              mimeType: output.mimeType,
              sourceBytes: output.sourceBytes,
              outputBytes: output.outputBytes,
              storageKey,
            };
          }
          if ((groupRevisionRef.current.get(group.key) ?? 0) !== expectedGroupRevision) {
            discardGroupResults();
            return succeeded;
          }
          if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
            discardItemResults(item.id);
            itemWasChanged = true;
            break;
          }
          const previousOutput = workingResults.find((entry) => entry.targetId === target.id);
          if (previousOutput) {
            const obsoleteKeys = obsoleteStorageKeys.get(item.id) ?? new Set<string>();
            if (previousOutput.result.storageKey)
              obsoleteKeys.add(previousOutput.result.storageKey);
            obsoleteStorageKeys.set(item.id, obsoleteKeys);
          }
          workingResults = workingResults.filter((entry) => entry.targetId !== target.id);
          workingResults.push({
            targetId: target.id,
            targetLabel: target.label,
            signature,
            result: storedResult,
          });
          updateItem(item, { status: "converting", results: workingResults, error: undefined });
          succeeded += 1;
        } catch (error) {
          if ((groupRevisionRef.current.get(group.key) ?? 0) !== expectedGroupRevision) {
            discardGroupResults();
            return succeeded;
          }
          if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
            discardItemResults(item.id);
            itemWasChanged = true;
            break;
          }
          const errorCode =
            error && typeof error === "object" && "code" in error
              ? String((error as { code?: unknown }).code ?? "")
              : "";
          if (errorCode === "CANCELLED") {
            cancelRef.current = true;
            itemError = "";
            break;
          }
          itemError = error instanceof Error ? error.message : String(error);
          const storageFailure =
            (error instanceof DOMException &&
              ["QuotaExceededError", "UnknownError", "InvalidStateError", "AbortError"].includes(
                error.name,
              )) ||
            /storage|indexeddb|database transaction|quota/i.test(itemError);
          if (storageFailure) {
            cancelRef.current = true;
            break;
          }
        }
        if (pendingUpdates.size >= QUEUE_UPDATE_INTERVAL) flushUpdates();
      }

      if (!itemWasChanged && (itemRevisionRef.current.get(item.id) ?? 0) === itemRevision) {
        updateItem(item, {
          status: itemError ? "error" : workingResults.length ? "done" : "ready",
          results: workingResults,
          error: itemError || undefined,
        });
        const obsoleteKeys = [...(obsoleteStorageKeys.get(item.id) ?? [])];
        obsoleteStorageKeys.delete(item.id);
        if (obsoleteKeys.length) void deleteStoredOutputs(obsoleteKeys).catch(() => undefined);
      }
      processedItems += 1;
      processedItemIds.add(item.id);
      if (processedItems % QUEUE_UPDATE_INTERVAL === 0 || cancelRef.current) flushUpdates();
      if (cancelRef.current) break;
    }
    if (cancelRef.current && processedItemIds.size < items.length) {
      const pendingIds = new Set(
        items.filter((item) => !processedItemIds.has(item.id)).map((item) => item.id),
      );
      setQueue((current) =>
        current.map((entry) => {
          if (!pendingIds.has(entry.id) || entry.status !== "converting") return entry;
          return { ...entry, status: entry.results?.length ? "done" : "ready" };
        }),
      );
    }
    flushUpdates();
    return succeeded;
  }

  async function convertOneGroup(
    group: FileGroup,
    groupTargetOverride?: string[],
    background = false,
    revision?: number,
  ): Promise<void> {
    const groupTargetIds = groupTargetOverride ?? selectedTargets[group.key] ?? [];
    const selectedItems = group.items.filter(
      (item) =>
        item.selected && resolveOutputTargets(groupTargetIds, item.targetOverride).length > 0,
    );
    const selectedCount = selectedItems.length;
    const taskCount = selectedItems.reduce(
      (total, item) => total + resolveOutputTargets(groupTargetIds, item.targetOverride).length,
      0,
    );
    if (busyRef.current || packing || selectedCount === 0 || group.support !== "browser") return;
    if (taskCount > MAX_BROWSER_BATCH_OUTPUTS) {
      setQueue((current) =>
        current.map((item) => {
          if (
            fileGroupKey(item.family, item.support, item.inputFormatId) !== group.key ||
            item.status !== "converting"
          )
            return item;
          return { ...item, status: item.results?.length ? "done" : "ready" };
        }),
      );
      setNotice(
        `This group contains ${taskCount.toLocaleString()} output jobs. The safe batch limit is ${MAX_BROWSER_BATCH_OUTPUTS.toLocaleString()}; reduce the number of selected output formats.`,
      );
      return;
    }
    cancelScheduledGroupConversions([group.key]);
    cancelRef.current = false;
    busyRef.current = true;
    setBusy(true);
    await requestPersistentResultStorage();
    try {
      const count = await convertGroup(
        group,
        true,
        undefined,
        undefined,
        groupTargetIds,
        background,
        revision,
      );
      if (revision === undefined || (groupRevisionRef.current.get(group.key) ?? 0) === revision) {
        setDirtyGroupKeys((current) => {
          const next = new Set(current);
          next.delete(group.key);
          return next;
        });
        if (!background)
          setNotice(
            cancelRef.current
              ? `Stopped after the current file. ${count} conversion${count === 1 ? "" : "s"} completed for this ${familyLabel(group.family).toLowerCase()} group.`
              : `${count} conversion${count === 1 ? "" : "s"} completed for this ${familyLabel(group.family).toLowerCase()} group.`,
          );
      }
    } catch (error) {
      if (!background)
        setNotice(
          error instanceof Error ? error.message : "The group conversion could not be completed.",
        );
      if (revision === undefined || (groupRevisionRef.current.get(group.key) ?? 0) === revision) {
        setQueue((current) =>
          current.map((item) =>
            fileGroupKey(item.family, item.support, item.inputFormatId) === group.key &&
            item.status === "converting"
              ? {
                  ...item,
                  status: "error",
                  error: error instanceof Error ? error.message : String(error),
                }
              : item,
          ),
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setProgress(null);
    }
  }

  async function convertOneFileWithTargets(
    group: FileGroup,
    item: QueueItem,
    itemTargets: string[],
    revision?: number,
  ): Promise<void> {
    if (busyRef.current || packing || itemTargets.length === 0 || group.support !== "browser")
      return;
    cancelRef.current = false;
    busyRef.current = true;
    setBusy(true);
    await requestPersistentResultStorage();
    const itemRevision = itemRevisionRef.current.get(item.id) ?? 0;
    try {
      await convertGroup(group, true, item.id, itemTargets, undefined, true, revision);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if ((itemRevisionRef.current.get(item.id) ?? 0) === itemRevision) {
        setQueue((current) =>
          current.map((entry) =>
            entry.id === item.id ? { ...entry, status: "error", error: message } : entry,
          ),
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function convertSelectedGroups(): Promise<void> {
    if (busyRef.current || packing || hasActiveConversion) return;
    const invalidDimension = [width, height].some(
      (value) =>
        value.trim() &&
        (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 16_384),
    );
    if (invalidDimension) {
      setNotice("Enter valid maximum dimensions between 1 and 16,384 pixels.");
      return;
    }
    const convertible = groups.filter(
      (group) =>
        group.support === "browser" &&
        (targetsByGroup[group.key]?.length ?? 0) > 0 &&
        group.items.some(
          (item) =>
            item.selected &&
            resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length > 0,
        ),
    );
    if (!convertible.length) {
      setNotice("Select files in a browser-supported group and choose an output format.");
      return;
    }
    let total = 0;
    for (const group of convertible) {
      for (const item of group.items) {
        if (item.selected)
          total += resolveOutputTargets(
            selectedTargets[group.key] ?? [],
            item.targetOverride,
          ).length;
      }
    }
    if (total > MAX_BROWSER_BATCH_OUTPUTS) {
      setNotice(
        `This batch contains ${total.toLocaleString()} output jobs. The safe batch limit is ${MAX_BROWSER_BATCH_OUTPUTS.toLocaleString()}; reduce the number of selected output formats.`,
      );
      return;
    }
    cancelScheduledGroupConversions(convertible.map((group) => group.key));
    cancelRef.current = false;
    busyRef.current = true;
    setBusy(true);
    await requestPersistentResultStorage();
    let success = 0;
    try {
      for (const group of convertible) {
        if (cancelRef.current) break;
        const converted = await convertGroup(group, true);
        success += converted;
        setDirtyGroupKeys((current) => {
          const next = new Set(current);
          next.delete(group.key);
          return next;
        });
      }
      setNotice(
        cancelRef.current
          ? `Conversion stopped. ${success} file${success === 1 ? "s" : ""} completed before cancellation.`
          : `${success} of ${total} selected conversions completed. Each file can have multiple output formats.`,
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "A conversion could not be completed.");
    } finally {
      busyRef.current = false;
      setBusy(false);
      setProgress(null);
    }
  }

  async function openConvertedOutput(result: StoredConversionResult): Promise<void> {
    if (result.desktopOutputId && window.anytoanyDesktop) {
      await window.anytoanyDesktop.revealOutput(result.desktopOutputId);
      setNotice(`Opened the output location for ${result.fileName}.`);
      return;
    }
    const blob = await resolveOutputBlob(result);
    downloadBlob(blob, result.fileName);
    setNotice(`Download started: ${result.fileName}`);
  }

  async function downloadItemOutputs(item: QueueItem): Promise<void> {
    const outputs = item.results ?? [];
    const groupKey = fileGroupKey(item.family, item.support, item.inputFormatId);
    if (
      !outputs.length ||
      item.status === "converting" ||
      busy ||
      packing ||
      dirtyGroupKeys.has(groupKey)
    )
      return;
    try {
      if (outputs.length === 1 && outputs[0]) {
        await openConvertedOutput(outputs[0].result);
        return;
      }
      const nativeOutputs = outputs.filter((entry) => entry.result.desktopOutputId);
      const browserOutputs = outputs.filter((entry) => entry.result.storageKey);
      if (nativeOutputs.length && window.anytoanyDesktop) {
        await window.anytoanyDesktop.revealOutputFolder();
        if (!browserOutputs.length) {
          setNotice(
            `All ${nativeOutputs.length.toLocaleString()} native outputs are saved in Downloads\\AnyToAny. The folder is open.`,
          );
          return;
        }
      }
      if (!browserOutputs.length) {
        setNotice("No browser-stored outputs are available to package.");
        return;
      }
      setPacking(true);
      setNotice(`Preparing ${outputs.length.toLocaleString()} outputs for ${item.file.name}.`);
      const usedNames = new Set<string>();
      const entries = browserOutputs.map(({ result }) => {
        const originalName = result.fileName;
        const dot = originalName.lastIndexOf(".");
        const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
        const extension = dot > 0 ? originalName.slice(dot) : "";
        let name = originalName;
        let suffix = 2;
        while (usedNames.has(name.toLowerCase())) name = `${stem} (${suffix++})${extension}`;
        usedNames.add(name.toLowerCase());
        return { name, storageKey: result.storageKey as string, size: result.outputBytes };
      });
      const archiveStem =
        item.file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[<>:"/\\|?*]/g, "_")
          .split("")
          .filter((character) => {
            const code = character.charCodeAt(0);
            return code > 31 && code !== 127;
          })
          .join("") || "file";
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options?: {
            suggestedName?: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const fileHandlePromise = picker?.call(window, {
        suggestedName: `${archiveStem}-outputs-${Date.now()}.zip`,
        types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
      });
      const fileHandle = fileHandlePromise ? await fileHandlePromise : undefined;
      const archive = await createZipInWorker(entries, fileHandle, (completed, total) => {
        setProgress({
          label: `Packaging outputs · ${completed.toLocaleString()} / ${total.toLocaleString()}`,
          current: completed,
          total,
        });
      });
      if (archive.blob) downloadBlob(archive.blob, `${archiveStem}-outputs-${Date.now()}.zip`);
      setNotice(
        archive.saved
          ? `ZIP archive saved with ${browserOutputs.length.toLocaleString()} browser outputs for ${item.file.name}.${nativeOutputs.length ? ` ${nativeOutputs.length} native outputs are in Downloads\\AnyToAny.` : ""}`
          : `ZIP download started with ${browserOutputs.length.toLocaleString()} browser outputs for ${item.file.name}.${nativeOutputs.length ? ` ${nativeOutputs.length} native outputs are in Downloads\\AnyToAny.` : ""}`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : `Could not package outputs for ${item.file.name}.`,
      );
    } finally {
      setPacking(false);
    }
  }

  async function downloadResults(): Promise<void> {
    const results = queue.flatMap((item) =>
      (item.results ?? []).map((output) => ({ file: item.file, result: output.result })),
    );
    if (hasActiveConversion) {
      setNotice(
        "Wait for the current file conversions to finish before downloading the complete result set.",
      );
      return;
    }
    if (hasPendingGroupChanges) {
      setNotice("Convert the changed group outputs before downloading results.");
      return;
    }
    if (!results.length || hasActiveConversion || busy || packing) return;
    try {
      const single = results[0];
      if (results.length === 1 && single) {
        await openConvertedOutput(single.result);
        return;
      }
      const nativeResults = results.filter(({ result }) => result.desktopOutputId);
      const browserResults = results.filter(({ result }) => result.storageKey);
      if (nativeResults.length && window.anytoanyDesktop) {
        await window.anytoanyDesktop.revealOutputFolder();
        if (!browserResults.length) {
          setNotice(
            `${nativeResults.length.toLocaleString()} native outputs are saved in Downloads\\AnyToAny. The folder is open.`,
          );
          return;
        }
      }
      if (!browserResults.length) {
        setNotice("No browser-stored outputs are available to package.");
        return;
      }
      setPacking(true);
      setNotice(
        `Preparing a ZIP of ${results.length.toLocaleString()} converted files. Large exports are streamed to disk where supported.`,
      );
      const usedNames = new Set<string>();
      const entries = browserResults.map(({ file, result }) => {
        const originalPath = file.webkitRelativePath
          ? file.webkitRelativePath.replace(/[^/]+$/, result.fileName)
          : result.fileName;
        let name = originalPath;
        let suffix = 2;
        while (usedNames.has(name.toLowerCase())) {
          const dot = originalPath.lastIndexOf(".");
          const stem = dot > -1 ? originalPath.slice(0, dot) : originalPath;
          const extension = dot > -1 ? originalPath.slice(dot) : "";
          name = `${stem} (${suffix++})${extension}`;
        }
        usedNames.add(name.toLowerCase());
        return { name, storageKey: result.storageKey as string, size: result.outputBytes };
      });
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options?: {
            suggestedName?: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const fileHandlePromise = picker?.call(window, {
        suggestedName: `anytoany-results-${Date.now()}.zip`,
        types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
      });
      const fileHandle = fileHandlePromise ? await fileHandlePromise : undefined;
      const archive = await createZipInWorker(entries, fileHandle, (completed, total) => {
        setProgress({
          label: `Packaging outputs · ${completed.toLocaleString()} / ${total.toLocaleString()}`,
          current: completed,
          total,
        });
      });
      if (archive.blob) downloadBlob(archive.blob, `anytoany-results-${Date.now()}.zip`);
      setNotice(
        archive.saved
          ? `ZIP archive saved with ${browserResults.length.toLocaleString()} browser outputs.${nativeResults.length ? ` ${nativeResults.length.toLocaleString()} native outputs are in Downloads\\AnyToAny.` : ""}`
          : `ZIP download started with ${browserResults.length.toLocaleString()} browser outputs.${nativeResults.length ? ` ${nativeResults.length.toLocaleString()} native outputs are in Downloads\\AnyToAny.` : ""}`,
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not package the results.");
    } finally {
      setPacking(false);
    }
  }

  async function saveResultsToFolder(): Promise<void> {
    const picker = (
      window as Window & {
        showDirectoryPicker?: (options?: {
          mode: "readwrite";
        }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;
    if (!picker) {
      setNotice(
        "Folder export is not supported by this browser. Use Download results to create a ZIP archive.",
      );
      return;
    }
    if (busy || packing || hasActiveConversion || hasPendingGroupChanges) return;
    const results = queue.flatMap((item) =>
      (item.results ?? []).map((output) => ({ file: item.file, result: output.result })),
    );
    if (!results.length) return;
    const nativeResults = results.filter(({ result }) => result.desktopOutputId);
    const browserResults = results.filter(({ result }) => result.storageKey);
    if (nativeResults.length && window.anytoanyDesktop) {
      await window.anytoanyDesktop.revealOutputFolder();
      if (!browserResults.length) {
        setNotice(
          `${nativeResults.length.toLocaleString()} native outputs are already saved in Downloads\\AnyToAny. The folder is open.`,
        );
        return;
      }
      setNotice(
        "Native outputs are in Downloads\\AnyToAny. Use Download results for browser-stored outputs.",
      );
      return;
    }
    const directoryPromise = picker.call(window, { mode: "readwrite" });
    setPacking(true);
    setNotice(
      `Saving ${results.length.toLocaleString()} converted files to a folder. Keep this window open until export finishes.`,
    );
    const usedNames = new Set<string>();
    let saved = 0;
    let failed = 0;
    try {
      const root = await directoryPromise;
      for (let index = 0; index < results.length; index += 1) {
        const entry = results[index];
        if (!entry) continue;
        try {
          if (!entry.result.storageKey)
            throw new Error("This result is already stored as a native file on disk.");
          const blob = await readStoredOutput(entry.result.storageKey);
          if (!blob) throw new Error("The stored result is missing.");
          const sourcePath = (entry.file.webkitRelativePath || entry.result.fileName).replace(
            /\\/g,
            "/",
          );
          const sourceParts = sourcePath
            .split("/")
            .filter((part) => part && part !== "." && part !== "..");
          sourceParts.pop();
          const relativePath = uniquePathName(
            [...sourceParts.map(safeDirectoryName), safeDirectoryName(entry.result.fileName)].join(
              "/",
            ),
            usedNames,
          );
          const outputParts = relativePath.split("/");
          const fileName = outputParts.pop() ?? "converted";
          let targetDirectory = root;
          for (const part of outputParts) {
            targetDirectory = await targetDirectory.getDirectoryHandle(part, { create: true });
          }
          const handle = await targetDirectory.getFileHandle(fileName, { create: true });
          const writable = await handle.createWritable({ keepExistingData: false });
          try {
            await blob.stream().pipeTo(writable);
          } catch (error) {
            await writable.abort().catch(() => undefined);
            throw error;
          }
          saved += 1;
        } catch {
          failed += 1;
        }
        if ((index + 1) % 25 === 0 || index + 1 === results.length) {
          setProgress({
            label: `Saving files · ${(index + 1).toLocaleString()} / ${results.length.toLocaleString()}`,
            current: index + 1,
            total: results.length,
          });
        }
      }
      setNotice(
        `${saved.toLocaleString()} files saved to the selected folder.${failed ? ` ${failed.toLocaleString()} files could not be exported; their results remain stored in AnyToAny.` : " All outputs were exported successfully."}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotice(
        error instanceof DOMException && error.name === "AbortError"
          ? "Folder export cancelled. Your converted results remain stored locally."
          : `Folder export could not be completed: ${message}`,
      );
    } finally {
      setPacking(false);
      setProgress(null);
    }
  }

  function targetOptions(group: FileGroup): BrowserTarget[] {
    return orderTargetsForFamily(group.family, targetsByGroup[group.key] ?? []);
  }

  function filterTargets(targets: BrowserTarget[], query: string): BrowserTarget[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return targets;
    return targets.filter((target) =>
      `${target.label} ${target.extension} ${target.category ?? ""} ${target.description}`
        .toLowerCase()
        .includes(needle),
    );
  }

  function visibleTargets(
    targets: BrowserTarget[],
    query: string,
    selectedIds: string[],
  ): BrowserTarget[] {
    const filtered = filterTargets(targets, query);
    const selected = targets.filter((target) => selectedIds.includes(target.id));
    return [
      ...selected.filter((target) => !filtered.some((entry) => entry.id === target.id)),
      ...filtered,
    ];
  }

  function targetChips(
    targets: BrowserTarget[],
    selectedIds: string[],
    onToggle: (targetId: string) => void,
    disabled: boolean,
    limit?: number,
  ) {
    const initial = limit ? targets.slice(0, limit) : targets;
    const selectedOutside = targets.filter(
      (target) =>
        selectedIds.includes(target.id) && !initial.some((entry) => entry.id === target.id),
    );
    return [...selectedOutside, ...initial].map((target) => (
      <button
        className={`format-chip ${selectedIds.includes(target.id) ? "is-selected" : ""}`}
        key={target.id}
        type="button"
        aria-pressed={selectedIds.includes(target.id)}
        title={target.description}
        onClick={() => onToggle(target.id)}
        disabled={disabled}
      >
        <span className="format-chip-check">{selectedIds.includes(target.id) ? "✓" : "+"}</span>
        <span className="format-chip-label">{target.label}</span>
      </button>
    ));
  }

  function capabilityRows() {
    const routeOutputOverrides: Record<string, string[]> = {
      "file-inspection": [".txt"],
      "odt-extract": [".txt", ".md", ".html", ".pdf"],
      "epub-extract": [".txt", ".md", ".html", ".pdf"],
      "docx-extract": [".txt", ".md", ".html", ".pdf"],
      "presentation-text": [".txt", ".md", ".html", ".pdf"],
      "pdf-ocr": [".txt"],
      "pdf-export": [".pdf", ".txt", ".md", ".html", ".zip"],
      "image-to-pdf": [".pdf"],
      "video-audio-extract": [],
      "video-subtitle-extract": [".srt", ".vtt"],
      "video-frame-export": [".jpg", ".png", ".gif", ".zip"],
      "audio-waveform": [".png", ".jpg"],
      "spreadsheet-convert": [
        ".xlsx",
        ".xls",
        ".ods",
        ".csv",
        ".tsv",
        ".json",
        ".html",
        ".md",
        ".txt",
        ".pdf",
      ],
      "text-convert": [".txt", ".md", ".html", ".pdf", ".csv", ".tsv", ".json"],
      "archive-repack": [".zip", ".tar", ".tar.gz"],
      "disc-image-create": [".iso"],
      "subtitle-convert": [".srt", ".vtt", ".ass", ".ssa"],
    };
    return Object.entries(FAMILY_LABELS).map(([family, label]) => {
      const inputFormats = UNIVERSAL_FORMAT_CATALOG.filter((format) => format.family === family);
      const extensions = [...new Set(inputFormats.flatMap((format) => format.extensions))].sort(
        (a, b) => a.localeCompare(b),
      );
      const routes = CONVERSION_ROUTES.filter(
        (route) => route.status !== "planned" && route.from.includes(family as FileFamily),
      );
      const targetExtensions = new Set<string>();
      for (const route of routes) {
        const override = routeOutputOverrides[route.id];
        if (override) {
          for (const extension of override) {
            targetExtensions.add(extension);
          }
          continue;
        }
        for (const targetFamily of route.to) {
          const extensionsForFamily = UNIVERSAL_FORMAT_CATALOG.filter(
            (format) =>
              format.family === targetFamily && format.writeEngines.length > 0 && !format.readOnly,
          ).flatMap((format) => format.extensions);
          for (const extension of extensionsForFamily) {
            targetExtensions.add(extension);
          }
        }
      }
      if (routes.some((route) => route.id === "video-audio-extract")) {
        const audioExtensions = UNIVERSAL_FORMAT_CATALOG.filter(
          (format) =>
            format.family === "audio" && format.writeEngines.length > 0 && !format.readOnly,
        ).flatMap((format) => format.extensions);
        for (const extension of audioExtensions) {
          targetExtensions.add(extension);
        }
      }
      return {
        family,
        label,
        extensions,
        targets: [...targetExtensions].sort((a, b) => a.localeCompare(b)),
      };
    });
  }

  function changeMode(nextMode: "simple" | "advanced"): void {
    setMode(nextMode);
    if (nextMode === "simple") {
      setShowAllTargets({});
      setShowAllFileTargets({});
      setFormatSearch({});
      setFileFormatSearch({});
      setBatchSearch({});
    }
  }

  function handlePageDragOver(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault();
    if (event.dataTransfer.types.includes("Files")) setDragging(true);
  }

  function handlePageDragLeave(event: ReactDragEvent<HTMLElement>): void {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  }

  function handlePageDrop(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  }

  const capabilities = capabilityRows();

  return (
    <main
      className={`app-shell mode-${mode} ${dragging ? "is-page-dragging" : ""} ${queue.length > 0 ? "has-queued-files" : ""}`}
      data-theme="studio"
      id="top"
      onDragOver={handlePageDragOver}
      onDragLeave={handlePageDragLeave}
      onDrop={handlePageDrop}
    >
      <header className="topbar">
        <a className="brand" href="#top" aria-label="AnyToAny home">
          <img className="brand-mark" src="/anytoany-mark.svg" alt="" />
          <span>AnyToAny</span>
          <span className="brand-product-credit">Halder Digital Studio</span>
        </a>
        <div className="topbar-right">
          <span className="privacy-indicator">
            <span className="privacy-dot" /> Files stay on your device
          </span>
          <span className="studio-creator">Soumik Halder</span>
          <span className="version">BETA 0.9.4</span>
        </div>
      </header>

      <section className="hero">
        <div className="hero-copy-block">
          <div className="eyebrow">
            <TypewriterText text="FILE CONVERSION, MADE SIMPLE" />
          </div>
          <h1>
            <TypewriterText text="Files in." />
            <br />
            <span>
              <RotatingTypewriterText phrases={HERO_CTA_LINES} />
            </span>
          </h1>
          <p>
            One calm workspace for every file. Convert, compare and download — right on your device.
          </p>
          <div className="hero-promise">
            <span className="hero-promise-label">
              <TypewriterText text="MADE FOR THE WAY YOU WORK" />
            </span>
            <span className="hero-promise-detail">
              Images · audio · video · documents · and more
            </span>
          </div>
          <a className="hero-cta" href="#workspace" aria-label="Start converting">
            <span className="hero-cta-copy">
              <TypewriterText text="Start converting" />
            </span>
            <span className="hero-cta-arrow" aria-hidden="true">
              ↓
            </span>
          </a>
        </div>
        <div className="hero-aside">
          <fieldset className="mode-selector">
            <legend className="sr-only">Workspace mode</legend>
            <button
              className={mode === "simple" ? "is-active" : ""}
              onClick={() => changeMode("simple")}
              type="button"
              aria-pressed={mode === "simple"}
            >
              Simple
            </button>
            <button
              className={mode === "advanced" ? "is-active" : ""}
              onClick={() => changeMode("advanced")}
              type="button"
              aria-pressed={mode === "advanced"}
            >
              Advanced
            </button>
          </fieldset>
          <p className="mode-caption">
            {mode === "simple"
              ? "Popular formats, fewer choices."
              : "All formats and processing controls."}
          </p>
        </div>
      </section>

      <section className="universal-workspace" id="workspace" aria-label="Universal file converter">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
            event.target.value = "";
          }}
          hidden
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
            event.target.value = "";
          }}
          hidden
        />

        {queue.length === 0 && (
          <section
            className={`universal-dropzone ${dragging ? "is-dragging" : ""}`}
            aria-label="File drop area"
          >
            <div className="upload-symbol" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 16.5v2A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-2"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h2>
              <TypewriterText text="Drop any files here" />
            </h2>
            <p>
              Or{" "}
              <button
                className="text-button"
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                choose files
              </button>{" "}
              from your device
            </p>
            <div className="drop-actions">
              <button
                className="folder-button"
                onClick={() => folderInputRef.current?.click()}
                type="button"
              >
                Browse a folder <span>↗</span>
              </button>
            </div>
            <span className="drop-note">
              IMAGES · VIDEO · AUDIO · DOCUMENTS · DATA · ARCHIVES · AND MORE
            </span>
            <span className="drop-note-explainer">
              Files are grouped automatically. Drag files anywhere on this page to add them.
            </span>
            <span className="drop-note-explainer">
              Up to 10,000 files per batch. Conversion runs sequentially and results are stored
              locally.
            </span>
          </section>
        )}

        {queue.length > 0 && (
          <>
            <div className="queue-toolbar">
              <div>
                <div className="section-kicker">
                  <TypewriterText text="YOUR FILES" />
                </div>
                <h2>
                  <TypewriterText text="Ready to convert" />{" "}
                  <span className="count-pill">{queue.length}</span>
                </h2>
                <p>
                  {groups.length} group{groups.length === 1 ? "" : "s"} ·{" "}
                  {formatBytes(totalSourceBytes)} · {MAX_BROWSER_BATCH_FILES.toLocaleString()} file
                  batch limit · drop more files anywhere
                </p>
              </div>
              <div className="toolbar-actions">
                <button
                  className="quiet-button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy || packing}
                  type="button"
                >
                  Add files +
                </button>
                {mode === "advanced" && (
                  <button
                    className="quiet-button"
                    onClick={() => folderInputRef.current?.click()}
                    disabled={busy || packing}
                    type="button"
                  >
                    Add folder
                  </button>
                )}
                {mode === "advanced" && (
                  <button
                    className="quiet-button"
                    onClick={selectAllFiles}
                    disabled={!queue.length || busy || packing}
                    type="button"
                  >
                    Select all
                  </button>
                )}
                <button
                  className="quiet-button"
                  onClick={clearQueue}
                  disabled={!queue.length || busy || packing}
                  type="button"
                >
                  Clear workspace
                </button>
              </div>
            </div>

            {batchableFamilies.length > 0 && (
              <details className="batch-targets-panel" open={mode === "advanced"}>
                <summary className="batch-targets-heading">
                  <strong>
                    <TypewriterText text="Apply outputs to matching groups" />
                  </strong>
                  <span>Optional · choose once for groups that share the same formats</span>
                </summary>
                <div className="batch-targets-content">
                  <p className="batch-help">
                    Select a format to apply it to every compatible group. Selected files start
                    converting automatically after a short pause.
                  </p>
                  {batchableFamilies.map((batch) => {
                    const selectedIds = batchTargets[batch.key] ?? [];
                    const searchedTargets = visibleTargets(
                      batch.targets,
                      batchSearch[batch.key] ?? "",
                      selectedIds,
                    );
                    const showTargets =
                      mode === "advanced" ||
                      batch.targets.length <= SIMPLE_CHIP_LIMIT ||
                      Boolean(showAllBatchTargets[batch.key]) ||
                      Boolean((batchSearch[batch.key] ?? "").trim());
                    return (
                      <div className="batch-format-control" key={batch.key}>
                        <div className="batch-control-title">
                          <span>{batch.label}</span>
                          <small>{batch.groups.length} groups</small>
                        </div>
                        {mode === "advanced" && batch.targets.length > 10 && (
                          <input
                            type="search"
                            aria-label={`Search batch output formats for ${batch.label}`}
                            placeholder="Find format…"
                            value={batchSearch[batch.key] ?? ""}
                            onChange={(event) =>
                              setBatchSearch((current) => ({
                                ...current,
                                [batch.key]: event.target.value,
                              }))
                            }
                            disabled={busy || packing}
                          />
                        )}
                        <div className="format-chip-list">
                          {targetChips(
                            searchedTargets,
                            selectedIds,
                            (targetId) => applyBatchTarget(batch.key, targetId),
                            busy || packing,
                            showTargets ? undefined : SIMPLE_CHIP_LIMIT,
                          )}
                          {!showTargets && (
                            <button
                              type="button"
                              className="format-more-button"
                              aria-label={`Show all batch output formats for ${batch.label}`}
                              onClick={() =>
                                setShowAllBatchTargets((current) => ({
                                  ...current,
                                  [batch.key]: true,
                                }))
                              }
                            >
                              More formats · {batch.targets.length - SIMPLE_CHIP_LIMIT}
                            </button>
                          )}
                          {mode === "simple" &&
                            showAllBatchTargets[batch.key] &&
                            batch.targets.length > SIMPLE_CHIP_LIMIT && (
                              <button
                                type="button"
                                className="format-more-button"
                                onClick={() =>
                                  setShowAllBatchTargets((current) => ({
                                    ...current,
                                    [batch.key]: false,
                                  }))
                                }
                              >
                                Show fewer
                              </button>
                            )}
                          {mode === "advanced" && Boolean(batchSearch[batch.key]) && (
                            <button
                              type="button"
                              className="format-more-button"
                              onClick={() =>
                                setBatchSearch((current) => ({ ...current, [batch.key]: "" }))
                              }
                            >
                              Clear search
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            )}

            {queue.length > 0 && (
              <div className="groups-list">
                {visibleGroups.map((group, visibleGroupIndex) => {
                  const groupIndex = groupStart + visibleGroupIndex;
                  const targets = targetOptions(group);
                  const selectedIds = selectedTargets[group.key] ?? [];
                  const selected = group.items.filter((item) => item.selected);
                  const allSelected = selected.length === group.items.length;
                  const selectedTargetsList = targets.filter((target) =>
                    selectedIds.includes(target.id),
                  );
                  const groupConvertibleCount = group.items.filter(
                    (item) =>
                      item.selected &&
                      resolveOutputTargets(selectedIds, item.targetOverride).length > 0,
                  ).length;
                  const groupIsReady = group.support === "browser" && targets.length > 0;
                  const maxFilePage = Math.max(
                    0,
                    Math.ceil(group.items.length / FILE_PAGE_SIZE) - 1,
                  );
                  const filePage = Math.min(filePageByGroup[group.key] ?? 0, maxFilePage);
                  const fileStart = filePage * FILE_PAGE_SIZE;
                  const searchedTargets = visibleTargets(
                    targets,
                    formatSearch[group.key] ?? "",
                    selectedIds,
                  );
                  const showAll =
                    Boolean(showAllTargets[group.key]) ||
                    Boolean((formatSearch[group.key] ?? "").trim());
                  const groupHasOpenCustomizer = group.items.some(
                    (item) => item.id === openFileTargets,
                  );
                  return (
                    <section
                      className={`file-group family-${group.family} ${showAll ? "is-format-expanded" : ""} ${groupHasOpenCustomizer ? "is-customizer-active" : ""}`}
                      key={group.key}
                      data-family-label={familyLabel(group.family)}
                      style={{ animationDelay: `${Math.min(groupIndex, 6) * 45}ms` }}
                    >
                      <div className="group-heading">
                        <div className="group-title-wrap">
                          {mode === "advanced" && (
                            <label
                              className="group-select-all"
                              title="Select or deselect this group"
                            >
                              <input
                                type="checkbox"
                                checked={allSelected}
                                onChange={(event) => toggleGroup(group, event.target.checked)}
                                disabled={busy || packing}
                              />
                              <span className="checkbox-ui" />
                            </label>
                          )}
                          <div className="group-title-copy">
                            <h3>
                              <TypewriterText text={familyLabel(group.family)} />{" "}
                              <em>· {group.inputFormatLabel}</em>
                            </h3>
                            <span>
                              {group.items.length} file{group.items.length === 1 ? "" : "s"} ·{" "}
                              {selected.length} selected
                            </span>
                          </div>
                          {(mode === "advanced" || group.support !== "browser") && (
                            <span className={`support-pill ${group.support}`}>
                              {browserSupportLabel(group.support)}
                            </span>
                          )}
                        </div>
                      </div>
                      {groupIsReady ? (
                        <div className="group-output-picker">
                          <div className="group-output-heading">
                            <div className="group-output-heading-copy">
                              <div className="group-output-title-row">
                                <strong>
                                  <TypewriterText text="Group outputs" />
                                </strong>
                                <span className="group-output-selection-count">
                                  {selectedIds.length
                                    ? `${selectedIds.length} selected`
                                    : "Choose formats"}
                                </span>
                              </div>
                              <span>
                                Choose one or more formats. Selected files convert automatically
                                unless you customize a file.
                              </span>
                              {(group.family === "image" || group.family === "pdf") &&
                                imageCodecLoading && (
                                  <span className="codec-loading-note">
                                    {group.family === "image" &&
                                    targets.length === 1 &&
                                    targets[0].id === "inspect-txt"
                                      ? "Checking extended image support…"
                                      : "Common outputs are ready · extended formats are loading…"}
                                  </span>
                                )}
                            </div>
                            {mode === "advanced" && targets.length > 10 && (
                              <input
                                className="format-search"
                                type="search"
                                aria-label={`Search output formats for ${group.inputFormatLabel}`}
                                placeholder="Find a format…"
                                value={formatSearch[group.key] ?? ""}
                                onChange={(event) =>
                                  setFormatSearch((current) => ({
                                    ...current,
                                    [group.key]: event.target.value,
                                  }))
                                }
                                disabled={busy || packing}
                              />
                            )}
                          </div>
                          <div
                            className={`format-chip-list group-format-chips ${showAll ? "is-expanded" : ""}`}
                          >
                            {targetChips(
                              searchedTargets,
                              selectedIds,
                              (targetId) => toggleGroupTarget(group, targetId),
                              busy || packing,
                              showAll ? undefined : SIMPLE_CHIP_LIMIT,
                            )}
                            {!showAll && targets.length > SIMPLE_CHIP_LIMIT && (
                              <button
                                type="button"
                                className="format-more-button"
                                aria-label={`Show all output formats for ${group.inputFormatLabel}`}
                                onClick={() =>
                                  setShowAllTargets((current) => ({
                                    ...current,
                                    [group.key]: true,
                                  }))
                                }
                              >
                                More formats · {Math.max(0, targets.length - SIMPLE_CHIP_LIMIT)}
                              </button>
                            )}
                            {showAllTargets[group.key] && (
                              <button
                                type="button"
                                className="format-more-button"
                                onClick={() =>
                                  setShowAllTargets((current) => ({
                                    ...current,
                                    [group.key]: false,
                                  }))
                                }
                              >
                                Show fewer
                              </button>
                            )}
                            {mode === "advanced" && formatSearch[group.key] && (
                              <button
                                type="button"
                                className="format-more-button"
                                onClick={() =>
                                  setFormatSearch((current) => ({ ...current, [group.key]: "" }))
                                }
                              >
                                Clear search
                              </button>
                            )}
                          </div>
                          <div className="group-output-actions">
                            <div className="group-output-selection-summary">
                              <div className="group-output-selection-meta">
                                <span
                                  className="group-output-selection-indicator"
                                  aria-hidden="true"
                                />
                                <strong>
                                  {selectedIds.length
                                    ? `${selectedIds.length} output${selectedIds.length === 1 ? "" : "s"} selected`
                                    : "No outputs selected"}
                                </strong>
                              </div>
                              <div className="group-output-selected-tags">
                                <span className="sr-only">Selected group output formats</span>
                                {selectedTargetsList.length ? (
                                  <>
                                    {selectedTargetsList.slice(0, 4).map((target) => (
                                      <span className="group-output-selected-tag" key={target.id}>
                                        {target.extension.toUpperCase()}
                                      </span>
                                    ))}
                                    {selectedTargetsList.length > 4 && (
                                      <span className="group-output-selected-tag">
                                        +{selectedTargetsList.length - 4}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="group-output-empty-hint">
                                    Choose formats above to build this group’s output set
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              className="group-convert-button"
                              onClick={() => void convertOneGroup(group)}
                              disabled={
                                busy ||
                                packing ||
                                hasActiveConversion ||
                                !groupConvertibleCount ||
                                !groupIsReady
                              }
                              type="button"
                            >
                              <span>
                                {group.items.some((item) => item.status === "converting")
                                  ? "Converting…"
                                  : dirtyGroupKeys.has(group.key)
                                    ? "Convert now"
                                    : "Convert group"}
                              </span>
                              <strong>
                                {groupConvertibleCount}{" "}
                                {groupConvertibleCount === 1 ? "file" : "files"}
                              </strong>
                              <span className="group-convert-arrow" aria-hidden="true">
                                ↗
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="desktop-route-note">
                          {group.family === "image" && imageCodecLoading
                            ? "Loading the local image codec catalogue. Outputs will appear as soon as the device formats are detected."
                            : (group.family === "image" || group.family === "pdf") &&
                                imageCodecError
                              ? "The local image codec could not start. Refresh the app or use a compatible conversion route where available."
                              : group.support === "unknown"
                                ? "This extension is not in the format catalogue yet. A TXT inspection report is available."
                                : "A specialist local conversion engine is required for this format. TXT inspection remains available."}
                        </div>
                      )}
                      {mode === "advanced" && groupIsReady && selectedTargetsList[0] && (
                        <p className="group-description">
                          {selectedTargetsList.map((target) => target.description).join(" · ")}
                        </p>
                      )}
                      {(group.support !== "browser" ||
                        (group.family === "image" && !groupIsReady && !imageCodecLoading)) && (
                        <p className="group-description">
                          The files remain on this device. Windows desktop builds use native media
                          and PDF-to-Word engines where available; other routes remain limited to
                          the browser capabilities shown in the format choices.
                        </p>
                      )}
                      {group.family === "pdf" &&
                        window.anytoanyDesktop?.isDesktop &&
                        !pdfDocumentConversionAvailable && (
                          <p className="desktop-route-note">
                            PDF-to-Word export requires the bundled LibreOffice Writer engine.
                            Prepare the desktop engine package and restart AnyToAny to enable DOCX
                            and DOC outputs.
                          </p>
                        )}
                      <div className="group-files file-cards-grid">
                        {group.items.slice(fileStart, fileStart + FILE_PAGE_SIZE).map((item) => {
                          let status = "Ready";
                          if (item.status === "converting") status = "Converting…";
                          else if (item.status === "error") status = "Output issue";
                          else if (item.results?.length)
                            status = `${item.results.length} output${item.results.length === 1 ? "" : "s"} ready`;
                          const ext = fileExtension(item.file.name);
                          const inherited = selectedIds;
                          const itemTargets = resolveOutputTargets(inherited, item.targetOverride);
                          const pickerOpen = openFileTargets === item.id;
                          const fileTargets = visibleTargets(
                            targets,
                            fileFormatSearch[item.id] ?? "",
                            itemTargets,
                          );
                          const showAllFileOptions =
                            Boolean(showAllFileTargets[item.id]) ||
                            Boolean((fileFormatSearch[item.id] ?? "").trim());
                          const itemTargetLabels = [
                            ...new Set(
                              targets
                                .filter((target) => itemTargets.includes(target.id))
                                .map((target) => target.extension.toUpperCase()),
                            ),
                          ];
                          return (
                            <article
                              className={`file-card family-${item.family} ${item.family === "audio" ? "is-audio" : ""} ${item.selected ? "" : "is-deselected"} ${pickerOpen ? "is-customizer-open" : ""}`}
                              key={item.id}
                              data-family-label={familyLabel(item.family)}
                              aria-busy={item.status === "converting"}
                            >
                              <div className="file-card-header">
                                {mode === "advanced" && (
                                  <label
                                    className="file-checkbox"
                                    title={`Include ${item.file.name} in group conversion`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={item.selected}
                                      onChange={(event) =>
                                        toggleFile(item.id, event.target.checked)
                                      }
                                      disabled={busy || packing}
                                    />
                                    <span className="checkbox-ui" />
                                  </label>
                                )}
                                <div className="file-type-icon">
                                  <span>{ext.slice(0, 5)}</span>
                                </div>
                                <div className="file-card-name">
                                  <strong title={item.file.name}>{item.file.name}</strong>
                                  <span>
                                    {formatBytes(item.file.size)} · {ext.toUpperCase()}
                                  </span>
                                </div>
                                <span
                                  className={`file-card-status ${item.status}`}
                                  title={item.error ?? status}
                                  role="status"
                                  aria-live="polite"
                                >
                                  {status}
                                </span>
                                <button
                                  className="remove-button"
                                  aria-label={`Remove ${item.file.name}`}
                                  title="Remove file"
                                  onClick={() => removeFile(item.id)}
                                  disabled={busy || packing}
                                  type="button"
                                >
                                  <span aria-hidden="true">×</span>
                                </button>
                              </div>

                              <div className="file-comparison">
                                <section
                                  className="comparison-panel original-panel"
                                  aria-label={`Source file ${item.file.name}`}
                                >
                                  <div className="comparison-panel-heading">
                                    <span>SOURCE FILE</span>
                                    <strong>{ext.toUpperCase()}</strong>
                                  </div>
                                  <div className="original-panel-body">
                                    <div className="comparison-preview">
                                      <FilePreview
                                        blob={item.file}
                                        label={item.file.name}
                                        extension={ext}
                                        nativePreviewDataUrl={item.desktopThumbnailDataUrl}
                                        nativeSourceId={item.desktopSourceId}
                                        ensureNativeSource={() => ensureDesktopSource(item)}
                                        onNativeSourceRegistered={(sourceId) => {
                                          if (
                                            !queueRef.current.some((entry) => entry.id === item.id)
                                          ) {
                                            void window.anytoanyDesktop
                                              ?.unregisterFile(sourceId)
                                              .catch(() => undefined);
                                            return;
                                          }
                                          setQueue((current) =>
                                            current.map((entry) =>
                                              entry.id === item.id
                                                ? { ...entry, desktopSourceId: sourceId }
                                                : entry,
                                            ),
                                          );
                                        }}
                                        skipVideoObjectUrl={Boolean(window.anytoanyDesktop)}
                                      />
                                    </div>
                                    <div className="comparison-caption">
                                      <strong>Original file</strong>
                                      <span>{formatBytes(item.file.size)} · Kept unchanged</span>
                                    </div>
                                  </div>
                                </section>

                                <section
                                  className="comparison-panel final-panel"
                                  aria-label={`Converted outputs for ${item.file.name}`}
                                  aria-busy={item.status === "converting"}
                                >
                                  <div className="comparison-panel-heading">
                                    <span>CONVERTED FILES</span>
                                    <div className="converted-output-heading-actions">
                                      <strong>
                                        {item.status === "converting"
                                          ? "UPDATING"
                                          : item.results?.length
                                            ? `${item.results.length} READY`
                                            : "OUTPUTS TO CREATE"}
                                      </strong>
                                      {item.status === "converting" && (
                                        <span
                                          className="conversion-inline-loader"
                                          aria-hidden="true"
                                        >
                                          <span />
                                        </span>
                                      )}
                                      {item.status !== "converting" &&
                                        (item.results?.length ?? 0) > 1 && (
                                          <button
                                            className="download-all-file-outputs"
                                            type="button"
                                            onClick={() => void downloadItemOutputs(item)}
                                            disabled={busy || packing}
                                            aria-label={`Download all ${item.results?.length ?? 0} outputs for ${item.file.name} as a ZIP`}
                                          >
                                            <span>Download all</span>
                                            <span aria-hidden="true">↓</span>
                                          </button>
                                        )}
                                    </div>
                                  </div>
                                  {item.results?.length ? (
                                    <div className="converted-preview-list">
                                      {item.results.map((output, outputIndex) => (
                                        <ConvertedPreview
                                          key={output.targetId}
                                          output={output}
                                          onDownload={() => {
                                            void openConvertedOutput(output.result).catch(
                                              (error: unknown) =>
                                                setNotice(
                                                  error instanceof Error
                                                    ? error.message
                                                    : "Could not open the converted output.",
                                                ),
                                            );
                                          }}
                                          onRemove={() =>
                                            removeItemOutput(item.id, output.targetId)
                                          }
                                          disabled={busy || packing || item.status === "converting"}
                                          previewEnabled={
                                            queue.length <= 20 &&
                                            group.items.length <= 10 &&
                                            outputIndex < 2
                                          }
                                        />
                                      ))}
                                    </div>
                                  ) : null}
                                  {(item.results?.length ?? 0) > 3 && (
                                    <div className="output-list-hint">
                                      Scroll inside to see all {item.results?.length ?? 0} outputs
                                    </div>
                                  )}
                                  {item.error && item.results?.length ? (
                                    <div className="output-error-note" role="alert">
                                      {item.error}
                                    </div>
                                  ) : null}
                                  {!item.results?.length && (
                                    <div
                                      className={`converted-empty-state ${item.status === "converting" ? "is-converting" : ""} ${item.status === "error" ? "has-error" : ""}`}
                                    >
                                      {item.status === "converting"
                                        ? "Creating your selected outputs…"
                                        : item.status === "error"
                                          ? (item.error ??
                                            "Conversion needs attention. Try another output format.")
                                          : itemTargetLabels.length
                                            ? item.selected
                                              ? "Your converted files will appear here."
                                              : "Select this file to include it in conversion."
                                            : "Choose output formats above."}
                                    </div>
                                  )}
                                </section>
                              </div>

                              <div className="file-card-actions">
                                <div
                                  className={`file-output-summary ${item.targetOverride !== undefined ? "is-custom" : "is-inherited"}`}
                                >
                                  <div className="file-output-summary-main">
                                    <span className="file-output-summary-label">
                                      <span
                                        className="file-output-summary-dot"
                                        aria-hidden="true"
                                      />
                                      {item.targetOverride !== undefined
                                        ? "CUSTOM FOR THIS FILE"
                                        : "USING GROUP OUTPUTS"}
                                    </span>
                                    <div className="file-output-summary-targets">
                                      {itemTargetLabels.length ? (
                                        itemTargetLabels.slice(0, 4).map((label) => (
                                          <span className="file-output-target-pill" key={label}>
                                            {label}
                                          </span>
                                        ))
                                      ) : (
                                        <span className="file-output-empty">
                                          {item.targetOverride !== undefined
                                            ? "No outputs selected"
                                            : "Choose formats above"}
                                        </span>
                                      )}
                                      {itemTargetLabels.length > 4 && (
                                        <span className="file-output-target-pill">
                                          +{itemTargetLabels.length - 4}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  className={`file-output-toggle ${pickerOpen ? "is-open" : ""}`}
                                  aria-label={`${pickerOpen ? "Close" : "Customize"} output formats for ${item.file.name}`}
                                  onClick={() =>
                                    setOpenFileTargets((current) =>
                                      current === item.id ? null : item.id,
                                    )
                                  }
                                  disabled={busy || packing || !targets.length}
                                  type="button"
                                  aria-expanded={pickerOpen}
                                  aria-controls={`file-output-picker-${item.id}`}
                                >
                                  {pickerOpen ? "Close" : "Customize outputs"}
                                </button>
                              </div>

                              {pickerOpen && (
                                <div
                                  className="file-output-picker"
                                  id={`file-output-picker-${item.id}`}
                                >
                                  <div className="file-output-heading">
                                    <div>
                                      <strong>Outputs for this file</strong>
                                      <span>
                                        Only this file changes. Other files keep the group outputs.
                                      </span>
                                    </div>
                                    {item.targetOverride !== undefined && (
                                      <button
                                        className="use-group-outputs-button"
                                        type="button"
                                        onClick={() => resetItemToGroupOutputs(group, item.id)}
                                        disabled={busy || packing}
                                        title="Remove this file's custom choices and use the group's formats"
                                      >
                                        ↶ Use group outputs
                                      </button>
                                    )}
                                  </div>
                                  {mode === "advanced" && targets.length > 10 && (
                                    <input
                                      className="file-output-search"
                                      type="search"
                                      aria-label={`Search output formats for ${item.file.name}`}
                                      placeholder="Find a format…"
                                      value={fileFormatSearch[item.id] ?? ""}
                                      onChange={(event) =>
                                        setFileFormatSearch((current) => ({
                                          ...current,
                                          [item.id]: event.target.value,
                                        }))
                                      }
                                      disabled={busy || packing}
                                    />
                                  )}
                                  <div className="format-chip-list">
                                    {targetChips(
                                      fileTargets,
                                      itemTargets,
                                      (targetId) =>
                                        toggleItemTarget(group, item.id, targetId, inherited),
                                      busy || packing,
                                      showAllFileOptions ? undefined : SIMPLE_CHIP_LIMIT,
                                    )}
                                    {!showAllFileOptions && targets.length > SIMPLE_CHIP_LIMIT && (
                                      <button
                                        type="button"
                                        className="format-more-button"
                                        aria-label={`Show all output formats for ${item.file.name}`}
                                        onClick={() =>
                                          setShowAllFileTargets((current) => ({
                                            ...current,
                                            [item.id]: true,
                                          }))
                                        }
                                      >
                                        More formats ·{" "}
                                        {Math.max(0, targets.length - SIMPLE_CHIP_LIMIT)}
                                      </button>
                                    )}
                                    {showAllFileTargets[item.id] &&
                                      targets.length > SIMPLE_CHIP_LIMIT && (
                                        <button
                                          type="button"
                                          className="format-more-button"
                                          onClick={() =>
                                            setShowAllFileTargets((current) => ({
                                              ...current,
                                              [item.id]: false,
                                            }))
                                          }
                                        >
                                          Show fewer
                                        </button>
                                      )}
                                    {mode === "advanced" && fileFormatSearch[item.id] && (
                                      <button
                                        type="button"
                                        className="format-more-button"
                                        onClick={() =>
                                          setFileFormatSearch((current) => ({
                                            ...current,
                                            [item.id]: "",
                                          }))
                                        }
                                      >
                                        Clear search
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                      {group.items.length > FILE_PAGE_SIZE && (
                        <div className="group-files-pagination">
                          <span>
                            Showing {(fileStart + 1).toLocaleString()}–
                            {Math.min(
                              group.items.length,
                              fileStart + FILE_PAGE_SIZE,
                            ).toLocaleString()}{" "}
                            of {group.items.length.toLocaleString()} files
                          </span>
                          <div className="group-files-pagination-actions">
                            <button
                              type="button"
                              className="quiet-button"
                              disabled={filePage === 0}
                              onClick={() =>
                                setFilePageByGroup((current) => ({
                                  ...current,
                                  [group.key]: Math.max(0, filePage - 1),
                                }))
                              }
                            >
                              Previous
                            </button>
                            <button
                              type="button"
                              className="quiet-button"
                              disabled={filePage >= maxFilePage}
                              onClick={() =>
                                setFilePageByGroup((current) => ({
                                  ...current,
                                  [group.key]: Math.min(maxFilePage, filePage + 1),
                                }))
                              }
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
            {groups.length > GROUP_PAGE_SIZE && (
              <div className="groups-pagination">
                <span>
                  Showing {(groupStart + 1).toLocaleString()}–
                  {Math.min(groups.length, groupStart + GROUP_PAGE_SIZE).toLocaleString()} of{" "}
                  {groups.length.toLocaleString()} groups
                </span>
                <div className="groups-pagination-actions">
                  <button
                    type="button"
                    className="quiet-button"
                    disabled={currentGroupPage === 0}
                    onClick={() =>
                      setGroupPage((current) =>
                        Math.max(0, Math.min(currentGroupPage - 1, current - 1)),
                      )
                    }
                  >
                    Previous groups
                  </button>
                  <button
                    type="button"
                    className="quiet-button"
                    disabled={currentGroupPage >= maxGroupPage}
                    onClick={() =>
                      setGroupPage((current) =>
                        Math.min(maxGroupPage, Math.max(currentGroupPage + 1, current + 1)),
                      )
                    }
                  >
                    Next groups
                  </button>
                </div>
              </div>
            )}

            {mode === "advanced" && queue.length > 0 && (
              <div className="conversion-options-row">
                <div className="options-heading">
                  <div className="section-kicker">
                    <TypewriterText text="OPTIONAL PROCESSING" />
                  </div>
                  <h3>
                    <TypewriterText text="Fine-tune output" />
                  </h3>
                  <p>Settings apply only to formats that support them.</p>
                </div>
                <div className="option-control quality-control">
                  <label htmlFor="quality">
                    Quality <strong>{quality}%</strong>
                  </label>
                  <input
                    id="quality"
                    type="range"
                    min="1"
                    max="100"
                    value={quality}
                    onChange={(event) => setQuality(Number(event.target.value))}
                    disabled={busy || packing}
                  />
                </div>
                <div className="option-control dimension-control">
                  <div className="dimension-label">
                    Maximum dimensions <span>PX</span>
                  </div>
                  <div className="dimension-inputs">
                    <input
                      aria-label="Maximum width"
                      inputMode="numeric"
                      placeholder="Width"
                      value={width}
                      onChange={(event) => setWidth(event.target.value.replace(/\D/g, ""))}
                      disabled={busy || packing}
                    />
                    <span>×</span>
                    <input
                      aria-label="Maximum height"
                      inputMode="numeric"
                      placeholder="Height"
                      value={height}
                      onChange={(event) => setHeight(event.target.value.replace(/\D/g, ""))}
                      disabled={busy || packing}
                    />
                  </div>
                </div>
                <label className="compression-toggle">
                  <input
                    type="checkbox"
                    checked={compression}
                    onChange={(event) => setCompression(event.target.checked)}
                    disabled={busy || packing}
                  />
                  <span className="checkbox-ui" />
                  <span>
                    <strong>Compression</strong>
                    <small>Use efficient encoding where available.</small>
                  </span>
                </label>
                <div className="option-control metadata-control">
                  <label htmlFor="metadata-mode">Image metadata</label>
                  <select
                    id="metadata-mode"
                    value={metadataMode}
                    onChange={(event) =>
                      setMetadataMode(event.target.value as "preserve" | "strip")
                    }
                    disabled={busy || packing}
                  >
                    <option value="preserve">Preserve when supported</option>
                    <option value="strip">Remove metadata</option>
                  </select>
                  <small>
                    Location, camera and other embedded details may be retained or removed.
                  </small>
                </div>
              </div>
            )}

            <div className="workspace-actions">
              <div className="workspace-status" role="status" aria-live="polite">
                <span className="privacy-dot" />
                <div>
                  <strong>{notice}</strong>
                  {progress && (
                    <small>
                      {progress.label} · {progress.current} of {progress.total}
                    </small>
                  )}
                </div>
              </div>
              <div className="primary-actions">
                {busy ? (
                  <button
                    className="secondary-action"
                    onClick={() => {
                      cancelRef.current = true;
                      const activeJobId = activeNativeJobIdRef.current;
                      if (activeOcrConversionRef.current) {
                        cancelBrowserConversions();
                        setNotice("Cancelling the active PDF OCR operation…");
                      } else if (activeJobId && window.anytoanyDesktop) {
                        void window.anytoanyDesktop.cancelMedia(activeJobId).catch(() => undefined);
                        setNotice("Cancelling the active native conversion…");
                      } else {
                        setNotice(
                          "Finishing the current browser conversion before stopping the batch…",
                        );
                      }
                    }}
                    type="button"
                  >
                    Stop conversion
                  </button>
                ) : null}
                <button
                  className="primary-action"
                  onClick={() => void convertSelectedGroups()}
                  disabled={
                    busy || packing || hasActiveConversion || convertibleSelectedCount === 0
                  }
                  type="button"
                >
                  {busy
                    ? "Converting…"
                    : mode === "simple"
                      ? `Convert all groups · ${convertibleSelectedCount} ${convertibleSelectedCount === 1 ? "file" : "files"}`
                      : `Convert selected groups · ${convertibleSelectedCount} files · ${convertibleOutputCount} outputs`}{" "}
                  <span>↗</span>
                </button>
                {typeof (window as Window & { showDirectoryPicker?: unknown })
                  .showDirectoryPicker === "function" && (
                  <button
                    className="secondary-action"
                    onClick={() => void saveResultsToFolder()}
                    disabled={
                      !completedItems.length ||
                      busy ||
                      packing ||
                      hasPendingGroupChanges ||
                      hasActiveConversion
                    }
                    type="button"
                  >
                    Save to folder · {totalOutputCount.toLocaleString()} <span>↗</span>
                  </button>
                )}
                <button
                  className="secondary-action"
                  onClick={() => void downloadResults()}
                  disabled={
                    !completedItems.length ||
                    busy ||
                    packing ||
                    hasPendingGroupChanges ||
                    hasActiveConversion
                  }
                  type="button"
                >
                  Download results · {totalOutputCount} <span>↓</span>
                </button>
              </div>
              {packing && (
                <div className="packing-note">
                  {progress?.label ?? "Preparing or exporting your converted files…"}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      <footer className="footer universal-footer">
        <div className="footer-brand">
          <img src="/anytoany-mark.svg" alt="" />
          <strong>ANYTOANY</strong>
          <span>Universal file conversion workspace</span>
        </div>
        <p>
          {totalOutputCount
            ? `${totalOutputCount.toLocaleString()} output${totalOutputCount === 1 ? "" : "s"} ready · ${formatBytes(totalOutputBytes)} stored locally.`
            : "Your files are processed locally. Results remain in this page session until you download or clear them."}
        </p>
        <div className="footer-studio">
          <span>HALDER DIGITAL STUDIO</span>
          <span>Created by Soumik Halder</span>
        </div>
        <details className="capability-index">
          <summary>Supported file types &amp; outputs</summary>
          <div className="capability-index-content">
            <p>
              Input extensions are listed at left; possible output extensions are at right. Browser
              outputs depend on the codecs loaded by this device. Some CLI outputs require FFmpeg,
              LibreOffice, 7-Zip, Poppler, Calibre or another specialist engine.
            </p>
            {capabilities.map((entry) => (
              <div className="capability-row" key={entry.family}>
                <strong>{entry.label}</strong>
                <span>{entry.extensions.join(" · ") || "Additional formats"}</span>
                <em>
                  {entry.targets.length
                    ? `→ ${entry.targets.join(" · ")}`
                    : "→ TXT inspection only / specialist engine required"}
                </em>
              </div>
            ))}
            <p className="capability-note">
              TXT inspection is available for any file. OCR is available for images and PDFs. TXT
              inspection reports file structure and readable strings; it is not a semantic decode.
              Planned routes are not advertised as implemented.
            </p>
          </div>
        </details>
      </footer>
      {dragging && (
        <div className="global-drop-overlay" aria-hidden="true">
          <span>Drop to add files</span>
        </div>
      )}
    </main>
  );
}
