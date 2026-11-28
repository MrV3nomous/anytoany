interface AnyToAnyDesktopRuntimeInfo {
  version: string;
  platform: string;
}

declare global {
  interface Window {
    anytoanyDesktop?: {
      isDesktop: true;
      getRuntimeInfo: () => Promise<AnyToAnyDesktopRuntimeInfo>;
    };
  }
}

export {};
