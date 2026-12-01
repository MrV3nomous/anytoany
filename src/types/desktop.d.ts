interface AnyToAnyDesktopRuntimeInfo {
  version: string;
  platform: string;
  pdfDocumentConversionAvailable: boolean;
}

interface AnyToAnyDesktopRegisteredFile {
  sourceId: string;
  name: string;
  size: number;
}

interface AnyToAnyDesktopMediaProgress {
  jobId: string;
  currentSeconds: number;
  durationSeconds: number;
  percent: number;
  phase?: string;
  elapsedSeconds?: number;
}

interface AnyToAnyDesktopMediaResult {
  outputId: string;
  fileName: string;
  mimeType: string;
  sourceBytes: number;
  outputBytes: number;
  previewDataUrl: string | null;
  outputDirectoryLabel: string;
}

declare global {
  interface Window {
    anytoanyDesktop?: {
      isDesktop: true;
      getRuntimeInfo: () => Promise<AnyToAnyDesktopRuntimeInfo>;
      registerFile: (file: File) => Promise<AnyToAnyDesktopRegisteredFile>;
      unregisterFile: (sourceId: string) => Promise<boolean>;
      createMediaThumbnail: (sourceId: string) => Promise<string | null>;
      createOutputThumbnail: (outputId: string) => Promise<string | null>;
      convertMedia: (payload: {
        jobId: string;
        sourceId: string;
        targetId: string;
        options: {
          quality: number;
          width?: number;
          height?: number;
          metadata: "preserve" | "strip";
        };
      }) => Promise<AnyToAnyDesktopMediaResult>;
      convertPdfDocument: (payload: {
        jobId: string;
        sourceId: string;
        targetId: "pdf-docx" | "pdf-doc";
      }) => Promise<AnyToAnyDesktopMediaResult>;
      convertPdfOcrDocument: (payload: {
        jobId: string;
        sourceId: string;
        text: string;
      }) => Promise<AnyToAnyDesktopMediaResult>;
      cancelMedia: (jobId: string) => Promise<boolean>;
      revealOutput: (outputId: string) => Promise<boolean>;
      revealOutputFolder: () => Promise<boolean>;
      onMediaProgress: (callback: (progress: AnyToAnyDesktopMediaProgress) => void) => () => void;
    };
  }
}

export {};
