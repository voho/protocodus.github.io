// Minimal ambient types for browser/Node globals used by shared audio-tool modules.
// Not deployed (excluded via .assetsignore).

interface ProtocodusAnalytics {
  track(event: string, params?: Record<string, unknown>): void;
  isEnabled?(): boolean;
}

interface AudioSessionLike {
  type: string;
}

interface Window {
  protocodusAnalytics?: ProtocodusAnalytics;
  protocodusAnalyticsConfig?: Record<string, unknown>;
  protocodusAnalyticsEnabled?: boolean;
  __protocodusMediaAnalytics?: boolean;
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  YT?: { Player?: new (el: Element, opts: Record<string, unknown>) => unknown };
  onYouTubeIframeAPIReady?: (...args: unknown[]) => void;
  webkitAudioContext?: typeof AudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
}

declare module 'node:fs/promises' {
  export function readFile(path: string | URL, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
}

interface Navigator {
  audioSession?: AudioSessionLike;
  deviceMemory?: number;
  gpu?: {
    requestAdapter(options?: { powerPreference?: string }): Promise<{
      features: { has(name: string): boolean };
      limits?: { maxBufferSize?: number };
    } | null>;
  };
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
  };
  userAgentData?: {
    platform?: string;
  };
}

declare namespace WebAssembly {
  const Suspending: unknown;
}

interface ArrayBuffer {
  readonly detached?: boolean;
}
