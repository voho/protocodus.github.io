// Factory and user preset management for Podcare Browser Studio.
import { DEFAULT_STAGE_ORDER, normalizeConfig } from './dsp/core.js';

export const USER_PRESETS_KEY = 'podcare_studio_presets_v1';
export const STUDIO_STATE_KEY = 'podcare_studio_state_v1';

const BASE_ORDER = [...DEFAULT_STAGE_ORDER];

export const FACTORY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'podcare-standard',
    name: 'Podcare Standard',
    description: 'Balanced 19-stage cleanup and −16 LUFS podcast master.',
    factory: true,
    config: {
      strength: 0.8,
      outSr: 44100,
      outFormat: 'wav16',
      nocut: false,
      lufs: -16,
      truePeakDb: -1.5,
      tpLimiterMarginDb: 1.0,
      master: true,
      compress: true,
      exciter: true,
      dropouts: true,
      declip: true,
      hpfHz: 80,
      dethump: true,
      dehum: true,
      align: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'neural',
      dereverb: true,
      tonebalance: true,
      declick: true,
      deess: true,
      resonance: true,
      clarity: true,
      gate: true,
      breath: true,
      tighten: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
  Object.freeze({
    id: 'gentle-polish',
    name: 'Gentle Polish',
    description: 'Light touch for clean studio mics — preserves natural air and dynamics.',
    factory: true,
    config: {
      strength: 0.45,
      outSr: 48000,
      outFormat: 'wav16',
      nocut: false,
      lufs: -16,
      truePeakDb: -1.5,
      master: true,
      dereverb: false,
      dropouts: true,
      declip: true,
      dethump: true,
      dehum: true,
      align: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'neural',
      tonebalance: true,
      declick: true,
      deess: true,
      resonance: true,
      clarity: true,
      gate: true,
      breath: true,
      tighten: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
  Object.freeze({
    id: 'noisy-room-rescue',
    name: 'Noisy Room Rescue',
    description: 'Aggressive hum, noise, reverb, and click suppression for tough locations.',
    factory: true,
    config: {
      strength: 0.95,
      outSr: 44100,
      outFormat: 'wav16',
      nocut: false,
      lufs: -16,
      truePeakDb: -1.5,
      denoiseDryDb: -24,
      master: true,
      dereverb: true,
      dropouts: true,
      declip: true,
      hpfHz: 90,
      dethump: true,
      dehum: true,
      align: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'neural',
      tonebalance: true,
      declick: true,
      deess: true,
      resonance: true,
      clarity: true,
      gate: true,
      breath: true,
      tighten: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
  Object.freeze({
    id: 'video-sync',
    name: 'Video Sync (No Cuts)',
    description: 'Locks timeline length identically for video editors (48 kHz, no tighten/align/bookends).',
    factory: true,
    config: {
      strength: 0.75,
      outSr: 48000,
      outFormat: 'wav24',
      nocut: true,
      lufs: -16,
      truePeakDb: -1.5,
      master: true,
      align: false,
      tighten: false,
      dropouts: true,
      declip: true,
      dethump: true,
      dehum: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'neural',
      dereverb: true,
      tonebalance: true,
      declick: true,
      deess: true,
      resonance: true,
      clarity: true,
      gate: true,
      breath: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
  Object.freeze({
    id: 'voiceover-broadcast',
    name: 'Voiceover Broadcast',
    description: 'EBU R128 −23 LUFS / −2.0 dBTP master at 48 kHz 24-bit with natural pacing.',
    factory: true,
    config: {
      strength: 0.8,
      outSr: 48000,
      outFormat: 'wav24',
      nocut: false,
      lufs: -23,
      truePeakDb: -2.0,
      tpLimiterMarginDb: 1.0,
      master: true,
      align: false,
      tighten: false,
      dropouts: true,
      declip: true,
      dethump: true,
      dehum: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'neural',
      dereverb: true,
      tonebalance: true,
      declick: true,
      deess: true,
      resonance: true,
      clarity: true,
      gate: true,
      breath: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
  Object.freeze({
    id: 'fast-draft',
    name: 'Fast Draft',
    description: 'Quick rough cut using fast spectral denoise, MP3 160k output, and skipping heavy passes.',
    factory: true,
    config: {
      strength: 0.6,
      outSr: 44100,
      outFormat: 'mp3_160',
      nocut: false,
      lufs: -16,
      truePeakDb: -1.5,
      master: true,
      dropouts: false,
      declip: true,
      dethump: true,
      dehum: true,
      align: true,
      plosives: true,
      denoise: true,
      denoiseEngine: 'spectral',
      dereverb: false,
      tonebalance: true,
      declick: false,
      deess: true,
      resonance: false,
      clarity: true,
      gate: true,
      breath: true,
      tighten: true,
      leveler: true,
      stageOrder: BASE_ORDER,
      stageOverrides: {},
    },
  }),
]);

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function plainConfig(raw) {
  const norm = normalizeConfig(raw || {});
  const out = {};
  for (const [k, v] of Object.entries(norm)) {
    if (k === 's') continue;
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  return out;
}

function sanitizePreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 64) : '';
  if (!name) return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().slice(0, 80)
    : `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    name,
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 180) : 'Saved custom preset.',
    factory: false,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    config: plainConfig(raw.config),
  };
}

export function loadUserPresets() {
  const raw = safeGet(USER_PRESETS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizePreset).filter(Boolean);
  } catch {
    return [];
  }
}

export function saveUserPresets(presets) {
  const clean = presets.map(sanitizePreset).filter(Boolean);
  safeSet(USER_PRESETS_KEY, JSON.stringify(clean));
  return clean;
}

export function getAllPresets() {
  return [...FACTORY_PRESETS, ...loadUserPresets()];
}

export function getFactoryPreset(id) {
  return FACTORY_PRESETS.find((p) => p.id === id) || null;
}

export function createUserPreset(name, config, description = 'Custom user preset.') {
  const trimmed = String(name || '').trim().slice(0, 64);
  if (!trimmed) throw new Error('Preset name cannot be empty.');
  const preset = {
    id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    description: String(description || 'Custom user preset.').trim().slice(0, 180),
    factory: false,
    updatedAt: new Date().toISOString(),
    config: plainConfig(config),
  };
  const next = [...loadUserPresets(), preset];
  saveUserPresets(next);
  return preset;
}

export function updateUserPreset(id, config, patch = {}) {
  const list = loadUserPresets();
  const idx = list.findIndex((p) => p.id === id);
  if (idx === -1) throw new Error('Preset not found.');
  list[idx] = {
    ...list[idx],
    ...patch,
    id: list[idx].id,
    factory: false,
    name: (patch.name ?? list[idx].name).trim().slice(0, 64) || list[idx].name,
    updatedAt: new Date().toISOString(),
    config: config ? plainConfig(config) : list[idx].config,
  };
  saveUserPresets(list);
  return list[idx];
}

export function renameUserPreset(id, newName) {
  const trimmed = String(newName || '').trim().slice(0, 64);
  if (!trimmed) throw new Error('Preset name cannot be empty.');
  return updateUserPreset(id, null, { name: trimmed });
}

export function duplicatePreset(source) {
  if (!source) throw new Error('No preset selected.');
  const baseName = `${source.name} Copy`.slice(0, 64);
  return createUserPreset(baseName, source.config, source.description);
}

export function deleteUserPreset(id) {
  const next = loadUserPresets().filter((p) => p.id !== id);
  saveUserPresets(next);
  return next;
}

export function exportPresetsJson(presets) {
  return JSON.stringify(
    {
      version: 1,
      app: 'podcare',
      exportedAt: new Date().toISOString(),
      presets: presets.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description || '',
        config: plainConfig(p.config),
      })),
    },
    null,
    2,
  );
}

export function importPresetsJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON file.');
  }
  const incoming = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.presets)
      ? parsed.presets
      : parsed?.config
        ? [parsed]
        : null;
  if (!incoming || incoming.length === 0) {
    throw new Error('No valid presets found in JSON.');
  }
  const existing = loadUserPresets();
  const existingIds = new Set(existing.map((p) => p.id));
  const added = [];
  for (const item of incoming) {
    const clean = sanitizePreset(item);
    if (!clean) continue;
    if (existingIds.has(clean.id) || FACTORY_PRESETS.some((f) => f.id === clean.id)) {
      clean.id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }
    existingIds.add(clean.id);
    existing.push(clean);
    added.push(clean);
  }
  if (!added.length) throw new Error('No valid preset definitions found.');
  saveUserPresets(existing);
  return added;
}

export function loadStudioState() {
  const raw = safeGet(STUDIO_STATE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      mode: parsed.mode === 'advanced' ? 'advanced' : 'simple',
      activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'podcare-standard',
      config: parsed.config ? plainConfig(parsed.config) : plainConfig(FACTORY_PRESETS[0].config),
      loudnessMatch: Boolean(parsed.loudnessMatch),
      loop: Boolean(parsed.loop),
      abMode: parsed.abMode === 'original' ? 'original' : 'processed',
    };
  } catch {
    return null;
  }
}

export function saveStudioState(state) {
  safeSet(
    STUDIO_STATE_KEY,
    JSON.stringify({
      mode: state.mode === 'advanced' ? 'advanced' : 'simple',
      activePresetId: state.activePresetId || '',
      config: plainConfig(state.config),
      loudnessMatch: Boolean(state.loudnessMatch),
      loop: Boolean(state.loop),
      abMode: state.abMode === 'original' ? 'original' : 'processed',
    }),
  );
}
