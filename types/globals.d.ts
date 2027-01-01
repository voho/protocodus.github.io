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
  webkitAudioContext?: typeof AudioContext;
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
