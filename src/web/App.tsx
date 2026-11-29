import { type DragEvent as ReactDragEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  CONVERSION_ROUTES,
  FAMILY_LABELS,
  type FileFamily,
  UNIVERSAL_FORMAT_CATALOG,
} from "../core/universal-catalog.js";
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
  convertInBrowser,
  detectBrowserImageEncoders,
  detectBrowserImageFormats,
} from "./browser-convert.js";
import { convertMediaInBrowser } from "./media-convert.js";
import { resolveOutputTargets } from "./output-selection.js";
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
  results?: ConvertedOutput[];
  targetOverride?: string[];
  error?: string;
}
interface ConvertedOutput {
  targetId: string;
  targetLabel: string;
  signature: string;
  result: BrowserConversionResult;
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
const MAX_FILES = 50;
const MAX_SOURCE_BYTES = 100 * 1024 * 1024;
const MAX_FILE_BYTES = 75 * 1024 * 1024;
const MAX_RESULT_BYTES = 250 * 1024 * 1024;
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
function makeFileKey(file: File): string {
  return `${file.webkitRelativePath || file.name}:${file.size}:${file.lastModified}`;
}
function makeId(file: File): string {
  return `${makeFileKey(file)}:${Math.random().toString(36).slice(2)}`;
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

function FilePreview({ blob, label, extension }: { blob: Blob; label: string; extension: string }) {
  const previewable = /^(image|video|audio)\//i.test(blob.type);
  const normalizedExtension = extension.replace(/^\./, "").toLowerCase();
  const isDocumentFile =
    /^(docm?|docx|dotx?|odt|rtf|txt|md|markdown|pdf|csv|tsv|xlsm?|xlsx|ods|pptm?|pptx|odp|epub|mobi|html?|xml|json|ya?ml)$/i.test(
      normalizedExtension,
    ) ||
    /^(application\/(pdf|msword|vnd\.openxmlformats-officedocument\.|vnd\.oasis\.opendocument)|text\/)/i.test(
      blob.type,
    );
  const placeholderDetail = isDocumentFile ? "Document file" : blob.type || "Local file";
  const url = useObjectUrl(blob, previewable);
  const [failedBlob, setFailedBlob] = useState<Blob | null>(null);
  const mediaFailed = failedBlob === blob;

  if (blob.type.startsWith("image/") && url && !mediaFailed) {
    return (
      <img
        className="file-preview-media"
        src={url}
        alt={label}
        loading="lazy"
        decoding="async"
        onError={() => setFailedBlob(blob)}
      />
    );
  }
  if (blob.type.startsWith("video/") && url && !mediaFailed) {
    return (
      <video
        className="file-preview-media"
        src={url}
        controls
        playsInline
        preload="none"
        aria-label={label}
        onError={() => setFailedBlob(blob)}
      >
        <track kind="captions" src="data:text/vtt,WEBVTT" />
      </video>
    );
  }
  if (blob.type.startsWith("audio/") && url && !mediaFailed) {
    return (
      <audio
        className="file-preview-audio"
        src={url}
        controls
        preload="none"
        aria-label={label}
        onError={() => setFailedBlob(blob)}
      >
        <track kind="captions" src="data:text/vtt,WEBVTT" />
      </audio>
    );
  }

  return (
    <div className="file-preview-placeholder" aria-hidden="true">
      <span>{normalizedExtension.slice(0, 6).toUpperCase() || "FILE"}</span>
      <small>{placeholderDetail}</small>
    </div>
  );
}

function ConvertedPreview({
  output,
  onDownload,
  onRemove,
  disabled,
}: {
  output: ConvertedOutput;
  onDownload: () => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const extension = fileExtension(output.result.fileName);
  return (
    <article className="converted-preview-card">
      <FilePreview blob={output.result.blob} label={output.result.fileName} extension={extension} />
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
          aria-label={`Download ${output.result.fileName}`}
          title={`Download ${output.result.fileName}`}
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
  const busyRef = useRef(false);
  const autoConvertTimersRef = useRef<Map<string, number>>(new Map());
  const groupAutoConvertTimersRef = useRef<Map<string, number>>(new Map());
  const groupRevisionRef = useRef<Map<string, number>>(new Map());
  const itemRevisionRef = useRef<Map<string, number>>(new Map());
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dirtyGroupKeys, setDirtyGroupKeys] = useState<Set<string>>(() => new Set());
  const [targetsByGroup, setTargetsByGroup] = useState<Record<string, BrowserTarget[]>>({});
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string[]>>({});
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
    "Files are processed locally in your browser. Nothing is uploaded.",
  );
  const retainedOutputBytesRef = useRef(0);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    return () => {
      for (const timer of autoConvertTimersRef.current.values()) window.clearTimeout(timer);
      autoConvertTimersRef.current.clear();
      for (const timer of groupAutoConvertTimersRef.current.values()) window.clearTimeout(timer);
      groupAutoConvertTimersRef.current.clear();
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

  const hasPendingGroupChanges = groups.some(
    (group) =>
      dirtyGroupKeys.has(group.key) &&
      group.items.some(
        (item) =>
          item.selected &&
          resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length > 0,
      ),
  );
  const hasActiveConversion = queue.some((item) => item.status === "converting");

  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const groupsSignature = groups
    .map((group) => `${group.key}:${group.items.map((item) => makeFileKey(item.file)).join(",")}`)
    .join("|");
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
    const releasedBytes = queue.reduce(
      (sum, item) =>
        keys.has(fileGroupKey(item.family, item.support, item.inputFormatId))
          ? sum +
            (item.results ?? []).reduce((fileSum, output) => fileSum + output.result.outputBytes, 0)
          : sum,
      0,
    );
    retainedOutputBytesRef.current = Math.max(0, retainedOutputBytesRef.current - releasedBytes);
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
    setSelectedTargets((current) => ({ ...current, [group.key]: nextGroupTargets }));
    invalidateGroupResults([group.key]);
    setQueue((current) =>
      current.map((item) =>
        fileGroupKey(item.family, item.support, item.inputFormatId) === group.key
          ? { ...item, status: "ready", error: undefined }
          : item,
      ),
    );
    const batchKey = browserBatchKeyForFamily(group.family);
    setBatchTargets((current) => ({ ...current, [batchKey]: [] }));
    if (
      group.items.some(
        (item) =>
          item.selected && resolveOutputTargets(nextGroupTargets, item.targetOverride).length > 0,
      )
    ) {
      scheduleGroupConversion(group, nextGroupTargets);
    } else {
      setDirtyGroupKeys((current) => {
        const next = new Set(current);
        next.delete(group.key);
        return next;
      });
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
    const previousBytes = (item.results ?? []).reduce(
      (sum, output) => sum + output.result.outputBytes,
      0,
    );
    retainedOutputBytesRef.current = Math.max(0, retainedOutputBytesRef.current - previousBytes);
    itemRevisionRef.current.set(itemId, (itemRevisionRef.current.get(itemId) ?? 0) + 1);
    setQueue((current) =>
      current.map((entry) =>
        entry.id === itemId
          ? {
              ...entry,
              targetOverride: matchesGroup ? undefined : nextTargets,
              results: [],
              status:
                group.support === "browser" && item.selected && nextTargets.length
                  ? "converting"
                  : "ready",
              error: undefined,
            }
          : entry,
      ),
    );
    if (group.support === "browser" && item.selected && nextTargets.length) {
      scheduleItemConversion(group, item, nextTargets);
    } else {
      cancelScheduledItemConversion(item.id);
      setNotice(
        nextTargets.length
          ? "This file requires a specialist desktop conversion engine."
          : `No output formats selected for ${item.file.name}.`,
      );
    }
  }

  function resetItemToGroupOutputs(group: FileGroup, itemId: string): void {
    const item = queue.find((entry) => entry.id === itemId);
    if (!item) return;
    const inheritedTargets = selectedTargets[group.key] ?? [];
    const previousBytes = (item.results ?? []).reduce(
      (sum, output) => sum + output.result.outputBytes,
      0,
    );
    retainedOutputBytesRef.current = Math.max(0, retainedOutputBytesRef.current - previousBytes);
    itemRevisionRef.current.set(itemId, (itemRevisionRef.current.get(itemId) ?? 0) + 1);
    setQueue((current) =>
      current.map((entry) =>
        entry.id === itemId
          ? {
              ...entry,
              targetOverride: undefined,
              results: [],
              status:
                group.support === "browser" && item.selected && inheritedTargets.length
                  ? "converting"
                  : "ready",
              error: undefined,
            }
          : entry,
      ),
    );
    setOpenFileTargets((current) => (current === itemId ? null : current));
    setFileFormatSearch((current) => ({ ...current, [itemId]: "" }));
    setShowAllFileTargets((current) => ({ ...current, [itemId]: false }));
    if (group.support === "browser" && item.selected && inheritedTargets.length)
      scheduleItemConversion(group, item, inheritedTargets);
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

    // Render useful formats immediately. Rare image formats start with a safe
    // inspection option while the extended codec catalogue is discovered.
    for (const group of initialGroups) {
      const files = group.items.map((item) => item.file);
      const options = getBrowserTargets(group.family, group.support, files, [], []);
      initialTargets[group.key] =
        group.family === "image" && !canUseFastImageTargets(files)
          ? options.filter((target) => target.id === "inspect-txt")
          : options;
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
        // Do not auto-select the temporary inspection option. The full codec
        // catalogue will choose the proper image default when it is available.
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
          // Keep the quick native targets in place so a selection made while
          // ImageMagick loads does not disappear or needlessly restart conversion.
          options = [
            ...immediateOptions,
            ...options.filter((target) => !immediateExtensions.has(target.extension.toLowerCase())),
          ];
        }
        nextTargets[group.key] = options;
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
  }, [groupsSignature, batchTargets]);

  const completedItems = useMemo(
    () => queue.filter((item) => (item.results?.length ?? 0) > 0),
    [queue],
  );
  const totalSourceBytes = queue.reduce((sum, item) => sum + item.file.size, 0);
  const totalOutputBytes = queue.reduce(
    (sum, item) =>
      sum +
      (item.results ?? []).reduce((fileSum, output) => fileSum + output.result.outputBytes, 0),
    0,
  );
  const totalOutputCount = queue.reduce((sum, item) => sum + (item.results?.length ?? 0), 0);
  const convertibleSelectedCount = groups.reduce((sum, group) => {
    if (group.support !== "browser" || !(targetsByGroup[group.key]?.length ?? 0)) return sum;
    return (
      sum +
      group.items.filter(
        (item) =>
          item.selected &&
          resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length > 0,
      ).length
    );
  }, 0);
  const convertibleOutputCount = groups.reduce((sum, group) => {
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
  }, 0);

  function addFiles(fileList: FileList | File[]): void {
    if (busy || packing) {
      setNotice("Finish the current batch action before adding more files.");
      return;
    }
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    const known = new Set(queue.map((item) => makeFileKey(item.file)));
    const additions: QueueItem[] = [];
    let rejected = 0;
    let bytes = totalSourceBytes;
    for (const file of incoming) {
      if (known.has(makeFileKey(file))) continue;
      if (
        queue.length + additions.length >= MAX_FILES ||
        file.size > MAX_FILE_BYTES ||
        bytes + file.size > MAX_SOURCE_BYTES
      ) {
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
      known.add(makeFileKey(file));
    }
    if (additions.length) setQueue((current) => [...current, ...additions]);
    setNotice(
      additions.length
        ? `${additions.length} file${additions.length === 1 ? "" : "s"} added and grouped by conversion capability.${rejected ? ` ${rejected} skipped by browser limits.` : " Choose an output for each group."}`
        : rejected
          ? "Browser queue limits: 50 files, 100 MB total and 75 MB per file."
          : "Those files are already in the workspace.",
    );
  }

  function removeFile(id: string): void {
    const removed = queue.find((item) => item.id === id);
    if (removed) itemRevisionRef.current.set(id, (itemRevisionRef.current.get(id) ?? 0) + 1);
    const releasedBytes = (removed?.results ?? []).reduce(
      (sum, output) => sum + output.result.outputBytes,
      0,
    );
    retainedOutputBytesRef.current = Math.max(0, retainedOutputBytesRef.current - releasedBytes);
    setQueue((current) => current.filter((item) => item.id !== id));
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
    setQueue([]);
    setDirtyGroupKeys(new Set());
    setTargetsByGroup({});
    setSelectedTargets({});
    setBatchTargets({});
    setShowAllTargets({});
    setOpenFileTargets(null);
    setShowAllFileTargets({});
    setFileFormatSearch({});
    retainedOutputBytesRef.current = 0;
    setImageCodecError("");
    setNotice("Workspace cleared. Source files and converted results were released from the page.");
  }

  function removeItemOutput(itemId: string, targetId: string): void {
    const item = queue.find((entry) => entry.id === itemId);
    const removed = item?.results?.find((output) => output.targetId === targetId);
    if (!item || !removed || item.status === "converting" || busy || packing) return;
    retainedOutputBytesRef.current = Math.max(
      0,
      retainedOutputBytesRef.current - removed.result.outputBytes,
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
    const totalTasks = items.reduce((sum, item) => sum + getItemTargets(item).length, 0);
    let completedTasks = 0;
    let succeeded = 0;
    for (const item of items) {
      if (revision !== undefined && (groupRevisionRef.current.get(group.key) ?? 0) !== revision)
        return succeeded;
      const liveItem = groupsRef.current
        .find((entry) => entry.key === group.key)
        ?.items.find((entry) => entry.id === item.id);
      if (background && !liveItem?.selected) continue;
      const activeItem = liveItem ?? item;
      const itemRevision = itemRevisionRef.current.get(item.id) ?? 0;
      const itemTargetIds = getItemTargets(activeItem);
      if (!itemTargetIds.length) continue;
      setQueue((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, status: "converting", error: undefined } : entry,
        ),
      );
      let itemError = "";
      let itemWasChanged = false;
      for (const targetId of itemTargetIds) {
        if (cancelRef.current) break;
        if (revision !== undefined && (groupRevisionRef.current.get(group.key) ?? 0) !== revision)
          return succeeded;
        if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
          itemWasChanged = true;
          break;
        }
        const target = availableTargets.find((entry) => entry.id === targetId);
        if (!target) continue;
        completedTasks += 1;
        if (!background)
          setProgress({
            label: `${item.file.name} → ${target.extension.toUpperCase()}`,
            current: completedTasks,
            total: totalTasks,
          });
        try {
          const signature = optionsSignature(target, activeOptions);
          const output =
            target.engine === "media"
              ? await convertMediaInBrowser(item.file, target, activeOptions, (current, total) => {
                  if (!background)
                    setProgress({
                      label: `${item.file.name} · ${Math.floor(current)}s / ${Math.ceil(total)}s`,
                      current: completedTasks,
                      total: totalTasks,
                    });
                })
              : await convertInBrowser(item.file, target.id, activeOptions);
          if (revision !== undefined && (groupRevisionRef.current.get(group.key) ?? 0) !== revision)
            return succeeded;
          if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
            itemWasChanged = true;
            break;
          }
          const currentItem = groupsRef.current
            .find((entry) => entry.key === group.key)
            ?.items.find((entry) => entry.id === item.id);
          const previousBytes =
            (currentItem?.results ?? activeItem.results ?? []).find(
              (entry) => entry.targetId === target.id,
            )?.result.outputBytes ?? 0;
          const nextTotal = retainedOutputBytesRef.current - previousBytes + output.outputBytes;
          if (nextTotal > MAX_RESULT_BYTES) {
            throw new Error(
              "The browser's 250 MB result-memory limit has been reached. Download results and clear the workspace before continuing.",
            );
          }
          retainedOutputBytesRef.current = nextTotal;
          setQueue((current) =>
            current.map((entry) => {
              if (entry.id !== item.id) return entry;
              const previousResults = entry.results ?? [];
              const nextResults = previousResults.filter((saved) => saved.targetId !== target.id);
              nextResults.push({
                targetId: target.id,
                targetLabel: target.label,
                signature,
                result: output,
              });
              return {
                ...entry,
                status: "converting",
                results: nextResults,
                error: itemError || undefined,
              };
            }),
          );
          succeeded += 1;
        } catch (error) {
          if (revision !== undefined && (groupRevisionRef.current.get(group.key) ?? 0) !== revision)
            return succeeded;
          if ((itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) {
            itemWasChanged = true;
            break;
          }
          itemError = error instanceof Error ? error.message : String(error);
        }
      }
      if (itemWasChanged || (itemRevisionRef.current.get(item.id) ?? 0) !== itemRevision) continue;
      setQueue((current) =>
        current.map((entry) => {
          if (entry.id !== item.id) return entry;
          const hasResults = (entry.results?.length ?? 0) > 0;
          return {
            ...entry,
            status: itemError ? "error" : hasResults ? "done" : "ready",
            error: itemError || undefined,
          };
        }),
      );
      if (cancelRef.current) break;
    }
    return succeeded;
  }

  async function convertOneGroup(
    group: FileGroup,
    groupTargetOverride?: string[],
    background = false,
    revision?: number,
  ): Promise<void> {
    const groupTargetIds = groupTargetOverride ?? selectedTargets[group.key] ?? [];
    const selectedCount = group.items.filter(
      (item) =>
        item.selected && resolveOutputTargets(groupTargetIds, item.targetOverride).length > 0,
    ).length;
    if (busyRef.current || packing || selectedCount === 0 || group.support !== "browser") return;
    cancelScheduledGroupConversions([group.key]);
    cancelRef.current = false;
    busyRef.current = true;
    if (!background) setBusy(true);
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
      if (!background) {
        setBusy(false);
        setProgress(null);
      }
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
    const itemRevision = itemRevisionRef.current.get(item.id) ?? 0;
    const conversionGroup = {
      ...group,
      items: group.items.map((entry) => (entry.id === item.id ? { ...entry, results: [] } : entry)),
    };
    try {
      await convertGroup(conversionGroup, true, item.id, itemTargets, undefined, true, revision);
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
    }
  }

  async function convertSelectedGroups(): Promise<void> {
    if (busyRef.current || packing || hasActiveConversion) return;
    const invalidDimension = [width, height].some(
      (value) =>
        value.trim() &&
        (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 100_000),
    );
    if (invalidDimension) {
      setNotice("Enter valid maximum dimensions between 1 and 100,000 pixels.");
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
    cancelScheduledGroupConversions(convertible.map((group) => group.key));
    cancelRef.current = false;
    retainedOutputBytesRef.current = queue.reduce(
      (sum, item) =>
        sum +
        (item.results ?? []).reduce((fileSum, output) => fileSum + output.result.outputBytes, 0),
      0,
    );
    busyRef.current = true;
    setBusy(true);
    let total = 0;
    for (const group of convertible) {
      for (const item of group.items.filter((entry) => entry.selected))
        total += resolveOutputTargets(selectedTargets[group.key] ?? [], item.targetOverride).length;
    }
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
    if (outputs.length === 1 && outputs[0]) {
      downloadBlob(outputs[0].result.blob, outputs[0].result.fileName);
      setNotice(`Download started: ${outputs[0].result.fileName}`);
      return;
    }

    setPacking(true);
    setNotice(`Preparing ${outputs.length} outputs for ${item.file.name}.`);
    const usedNames = new Set<string>();
    const entries = outputs.map(({ result }) => {
      const originalName = result.fileName;
      const dot = originalName.lastIndexOf(".");
      const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
      const extension = dot > 0 ? originalName.slice(dot) : "";
      let name = originalName;
      let suffix = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${stem} (${suffix++})${extension}`;
      }
      usedNames.add(name.toLowerCase());
      return { name, blob: result.blob };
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

    try {
      const archive = await createZipInWorker(entries);
      downloadBlob(archive, `${archiveStem}-outputs-${Date.now()}.zip`);
      setNotice(`ZIP download started with all ${outputs.length} outputs for ${item.file.name}.`);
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
    const single = results[0];
    if (results.length === 1 && single) {
      downloadBlob(single.result.blob, single.result.fileName);
      setNotice(`Download started: ${single.result.fileName}`);
      return;
    }
    setPacking(true);
    setNotice(
      "Preparing a ZIP of converted files in a background worker. This page remains responsive.",
    );
    const usedNames = new Set<string>();
    const entries = results.map(({ file, result }) => {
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
      return { name, blob: result.blob };
    });
    try {
      const archive = await createZipInWorker(entries);
      downloadBlob(archive, `anytoany-results-${Date.now()}.zip`);
      setNotice(`ZIP download started with ${results.length} converted outputs.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not package the results.");
    } finally {
      setPacking(false);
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
                  {formatBytes(totalSourceBytes)} · drop more files anywhere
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
                {groups.map((group, groupIndex) => {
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
                          The files remain on this device. Browser and desktop builds currently
                          share the same conversion routes. Specialist native desktop engines are
                          not connected in this release.
                        </p>
                      )}
                      <div className="group-files file-cards-grid">
                        {group.items.map((item) => {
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
                                      {item.results.map((output) => (
                                        <ConvertedPreview
                                          key={output.targetId}
                                          output={output}
                                          onDownload={() =>
                                            downloadBlob(output.result.blob, output.result.fileName)
                                          }
                                          onRemove={() =>
                                            removeItemOutput(item.id, output.targetId)
                                          }
                                          disabled={busy || packing || item.status === "converting"}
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
                    </section>
                  );
                })}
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
                      setNotice("Finishing the current file before stopping the batch…");
                    }}
                    type="button"
                  >
                    Stop after current file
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
                  Preparing your results ZIP in a background worker…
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
            ? `${totalOutputCount} output${totalOutputCount === 1 ? "" : "s"} ready · ${formatBytes(totalOutputBytes)} in memory.`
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
