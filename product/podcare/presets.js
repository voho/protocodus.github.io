// @ts-check
// Factory and user preset management for Podcare Browser Studio.
import { DEFAULT_CONFIG, DEFAULT_STAGE_ORDER, normalizeConfig } from './dsp/core.js';

export const USER_PRESETS_KEY = 'podcare_studio_presets_v1';
export const STUDIO_STATE_KEY = 'podcare_studio_state_v1';

// Every other setting is the default: normalizeConfig fills it in.
export const FACTORY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'podcare-standard',
    name: 'Balanced',
    description: 'Most conversations',
    factory: true,
    config: { strength: 0.8 },
  }),
  Object.freeze({
    id: 'gentle',
    name: 'Gentle',
    description: 'Clear audio in a quiet room',
    factory: true,
    config: { strength: 0.45 },
  }),
  Object.freeze({
    id: 'strong',
    name: 'Strong',
    description: 'Noisy rooms or strong echo',
    factory: true,
    config: { strength: 0.95 },
  }),
  Object.freeze({
    id: 'interview',
    name: 'Remote interview',
    description: 'Calls and multiple microphones',
    factory: true,
    config: {
      strength: 0.85,
      nocut: false,
      dropouts: true,
      align: true,
      tighten: true,
      maxPauseS: 1.4,
      targetPauseS: 0.5,
      lufs: -16,
      stageOverrides: {
        dropouts: { maxGapMs: 50 },
        mixdown: { depthDb: 15 },
        leveler: { rangeDb: 7 },
      },
    },
  }),
  Object.freeze({
    id: 'voiceover',
    name: 'Voiceover & narration',
    description: 'Studio mic with natural pacing',
    factory: true,
    config: {
      strength: 0.55,
      nocut: true,
      tighten: false,
      align: false,
      lufs: -16,
      stageOverrides: {
        gate: { depthDb: 4 },
        breath: { depthDb: 5 },
      },
    },
  }),
  Object.freeze({
    id: 'audiobook',
    name: 'Audiobook (ACX)',
    description: 'Long-form narration at −19 LUFS',
    factory: true,
    config: {
      strength: 0.5,
      nocut: true,
      tighten: false,
      align: false,
      lufs: -19,
      truePeakDb: -3.0,
      tpLimiterMarginDb: 0.3,
      stageOverrides: {
        gate: { depthDb: 3 },
        breath: { depthDb: 4 },
        leveler: { rangeDb: 5 },
      },
    },
  }),
  Object.freeze({
    id: 'broadcast',
    name: 'Broadcast (EBU R128)',
    description: 'Radio and TV at −23 LUFS',
    factory: true,
    config: {
      strength: 0.4,
      nocut: true,
      tighten: false,
      align: false,
      lufs: -23,
      truePeakDb: -1.0,
      tpLimiterMarginDb: 0.5,
      stageOverrides: {
        leveler: { rangeDb: 4 },
        master: { compRatio: 1.3 },
      },
    },
  }),
  Object.freeze({
    id: 'field',
    name: 'Field & echoey room',
    description: 'Heavy noise, echo and bumps',
    factory: true,
    config: {
      strength: 0.92,
      denoiseEngine: 'studio',
      hpfHz: 95,
      protectClear: false,
      stageOverrides: {
        dereverb: { tailDb: 16, taps: 20, iterations: 2 },
        dethump: { depthDb: 18, marginDb: 13 },
      },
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
    const seen = new Set(FACTORY_PRESETS.map((p) => p.id));
    const out = [];
    for (const item of parsed) {
      const clean = sanitizePreset(item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveUserPresets(presets) {
  const clean = presets.map(sanitizePreset).filter(Boolean);
  if (!safeSet(USER_PRESETS_KEY, JSON.stringify(clean))) {
    throw new Error('This browser is blocking storage, so the preset was not saved.');
  }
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
    name: String(patch.name ?? list[idx].name).trim().slice(0, 64) || list[idx].name,
    updatedAt: new Date().toISOString(),
    config: config ? plainConfig(config) : list[idx].config,
  };
  const saved = saveUserPresets(list);
  return saved[idx];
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
    const config = plainConfig(parsed.config || FACTORY_PRESETS[0].config);
    // Strong used to force a 90 Hz cut even on deep, clean voices.
    // Adopt the new automatic setting only for that old factory value.
    if (parsed.activePresetId === 'strong' && parsed.config?.protectClear === undefined &&
        config.hpfHz === 90 && config.strength === 0.95) config.hpfHz = DEFAULT_CONFIG.hpfHz;
    // Migrate only the automatic order of an old built-in preset. User-saved
    // presets and any deliberate reordering remain exactly as saved.
    if (!parsed.orderVersion && getFactoryPreset(parsed.activePresetId)) {
      const old = DEFAULT_STAGE_ORDER.map((id) => id === 'dethump' ? 'dehum' : id === 'dehum' ? 'dethump' : id);
      if (config.stageOrder.every((id, i) => old[i] === id)) config.stageOrder = [...DEFAULT_STAGE_ORDER];
    }
    return {
      mode: parsed.mode === 'advanced' ? 'advanced' : 'simple',
      activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'podcare-standard',
      config,
      loudnessMatch: parsed.loudnessMatch !== false,
    };
  } catch {
    return null;
  }
}

export function saveStudioState(state) {
  safeSet(
    STUDIO_STATE_KEY,
    JSON.stringify({
      orderVersion: 2,
      mode: state.mode === 'advanced' ? 'advanced' : 'simple',
      activePresetId: state.activePresetId || '',
      config: plainConfig(state.config),
      loudnessMatch: Boolean(state.loudnessMatch),
    }),
  );
}
