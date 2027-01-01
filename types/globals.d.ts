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
}

interface ArrayBuffer {
  readonly detached?: boolean;
}
