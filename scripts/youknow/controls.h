// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
#pragma once
#include "YouKnowEngine.h"
#include "YouKnowPresets.h"
#include <algorithm>
#include <cmath>

namespace web {
using namespace youknow;
enum class Kind { range, choice, toggle };
struct Control {
    const char* id;
    const char* name;
    const char* section;
    float minimum, maximum;
    Kind kind;
    bool inPreset;
    const char* options; // choice labels, separated by '|'
};

// The front panel in its left-to-right order, with each control's travel as the
// engine and the Rack Extension store it. Unit Character and Aging are the
// Rack's own additions; Aging belongs to the session, not to a preset.
inline constexpr Control controls[] = {
    {"lfoRate", "Rate", "LFO", 0, 1, Kind::range, true, nullptr},
    {"lfoDelay", "Delay", "LFO", 0, 1, Kind::range, true, nullptr},
    {"range", "Range", "DCO", 0, 2, Kind::choice, true, "16'|8'|4'"},
    {"dcoLfo", "LFO", "DCO", 0, 1, Kind::range, true, nullptr},
    {"pwm", "PWM", "DCO", 0, YouKnowEngine::pwmPanelTopPosition, Kind::range, true, nullptr},
    {"pwmSource", "PWM mode", "DCO", 0, 1, Kind::choice, true, "LFO|Manual"},
    {"pulse", "Pulse", "DCO", 0, 1, Kind::toggle, true, nullptr},
    {"saw", "Saw", "DCO", 0, 1, Kind::toggle, true, nullptr},
    {"sub", "Sub", "DCO", 0, 1, Kind::range, true, nullptr},
    {"noise", "Noise", "DCO", 0, 1, Kind::range, true, nullptr},
    {"highPass", "HPF", "HPF", 0, 3, Kind::choice, true, "0|1|2|3"},
    {"cutoff", "Freq", "VCF", 0, 1, Kind::range, true, nullptr},
    {"resonance", "Res", "VCF", 0, 1, Kind::range, true, nullptr},
    {"envPolarity", "Env polarity", "VCF", 0, 1, Kind::choice, true, "Normal|Inverted"},
    {"vcfEnv", "Env", "VCF", 0, 1, Kind::range, true, nullptr},
    {"vcfLfo", "LFO", "VCF", 0, 1, Kind::range, true, nullptr},
    {"keyFollow", "Kybd", "VCF", 0, 1, Kind::range, true, nullptr},
    {"vcaMode", "VCA mode", "VCA", 0, 1, Kind::choice, true, "Env|Gate"},
    {"vcaLevel", "Level", "VCA", 0, 1, Kind::range, true, nullptr},
    {"attack", "A", "ENV", 0, 1, Kind::range, true, nullptr},
    {"decay", "D", "ENV", 0, 1, Kind::range, true, nullptr},
    {"sustain", "S", "ENV", 0, 1, Kind::range, true, nullptr},
    {"release", "R", "ENV", 0, 1, Kind::range, true, nullptr},
    {"chorus", "Chorus", "Chorus", 0, 3, Kind::choice, true, "Off|I|II|I+II"},
    {"keyMode", "Key mode", "Performance", 0, 2, Kind::choice, true, "Poly 1|Poly 2|Unison"},
    {"portamento", "Portamento", "Performance", 0, 1, Kind::range, true, nullptr},
    {"velocity", "Velocity", "Performance", 0, 1, Kind::range, true, nullptr},
    {"volume", "Volume", "Performance", 0, 1, Kind::range, true, nullptr},
    {"calibration", "Unit character", "Unit", 0, EngineParameters::calibrationCeiling, Kind::range, true, nullptr},
    {"aging", "Aging", "Unit", 0, 1, Kind::range, false, nullptr},
};
inline constexpr int controlCount = sizeof(controls) / sizeof(controls[0]);

template <typename E> E pick(float v, int count) {
    return static_cast<E>(std::clamp(static_cast<int>(std::lround(v)), 0, count - 1));
}

inline float read(int index, const EngineParameters& p) {
    switch (index) {
    case 0: return p.lfoRate;
    case 1: return p.lfoDelay;
    case 2: return static_cast<float>(p.range);
    case 3: return p.dcoLfoDepth;
    case 4: return p.pwmDepth;
    case 5: return static_cast<float>(p.pwmSource);
    case 6: return p.pulseEnabled ? 1.f : 0.f;
    case 7: return p.sawEnabled ? 1.f : 0.f;
    case 8: return p.subLevel;
    case 9: return p.noiseLevel;
    case 10: return static_cast<float>(p.highPass);
    case 11: return p.cutoff;
    case 12: return p.resonance;
    case 13: return static_cast<float>(p.envPolarity);
    case 14: return p.envDepth;
    case 15: return p.vcfLfoDepth;
    case 16: return p.keyFollow;
    case 17: return static_cast<float>(p.vcaMode);
    case 18: return p.vcaLevel;
    case 19: return p.attack;
    case 20: return p.decay;
    case 21: return p.sustain;
    case 22: return p.release;
    case 23: return static_cast<float>(p.chorus);
    case 24: return static_cast<float>(p.keyMode);
    case 25: return p.portamento;
    case 26: return p.velocityDepth;
    case 27: return p.volume;
    case 28: return p.calibration;
    case 29: return p.aging;
    }
    return 0;
}

inline void write(int index, EngineParameters& p, float input) {
    const Control& c = controls[index];
    const float v = std::clamp(input, c.minimum, c.maximum);
    switch (index) {
    case 0: p.lfoRate = v; break;
    case 1: p.lfoDelay = v; break;
    case 2: p.range = pick<DcoRange>(v, 3); break;
    case 3: p.dcoLfoDepth = v; break;
    case 4: p.pwmDepth = v; break;
    case 5: p.pwmSource = pick<PwmSource>(v, 2); break;
    case 6: p.pulseEnabled = v >= .5f; break;
    case 7: p.sawEnabled = v >= .5f; break;
    case 8: p.subLevel = v; break;
    case 9: p.noiseLevel = v; break;
    case 10: p.highPass = pick<HighPassMode>(v, 4); break;
    case 11: p.cutoff = v; break;
    case 12: p.resonance = v; break;
    case 13: p.envPolarity = pick<EnvPolarity>(v, 2); break;
    case 14: p.envDepth = v; break;
    case 15: p.vcfLfoDepth = v; break;
    case 16: p.keyFollow = v; break;
    case 17: p.vcaMode = pick<VcaMode>(v, 2); break;
    case 18: p.vcaLevel = v; break;
    case 19: p.attack = v; break;
    case 20: p.decay = v; break;
    case 21: p.sustain = v; break;
    case 22: p.release = v; break;
    case 23: p.chorus = pick<ChorusMode>(v, 4); break;
    case 24: p.keyMode = pick<KeyMode>(v, 3); break;
    case 25: p.portamento = v; break;
    case 26: p.velocityDepth = v; break;
    case 27: p.volume = v; break;
    case 28: p.calibration = v; break;
    case 29: p.aging = v; break;
    }
}

// The browser's preset list: the 128-tone hardware memory, then the YouKnow
// basses and pads, as the Rack Extension's patch browser lists them.
inline const presets::Preset& presetAt(int index) {
    const auto& factory = presets::factoryBank();
    return index < presets::presetCount ? factory[index] : presets::productBank()[index - presets::presetCount];
}
inline constexpr int presetCount = presets::presetCount + presets::productPresetCount;

// A preset's whole panel, decoded from its 18-byte tone exactly as the
// instrument's own preset demos decode it, over the session's Aging.
inline EngineParameters withPreset(const EngineParameters& session, int index) {
    const auto& preset = presetAt(index);
    const auto& patch = preset.patch;
    const auto& c = preset.controls;
    EngineParameters p;
    p.lfoRate = patch.lfoRate; p.lfoDelay = patch.lfoDelay; p.dcoLfoDepth = patch.dcoLfo;
    p.pwmDepth = std::min(patch.pwm, YouKnowEngine::pwmPanelTopPosition);
    p.noiseLevel = patch.noise; p.cutoff = patch.cutoff; p.resonance = patch.resonance;
    p.envDepth = patch.vcfEnv; p.vcfLfoDepth = patch.vcfLfo; p.keyFollow = patch.keyFollow;
    p.vcaLevel = patch.vcaLevel; p.attack = patch.attack; p.decay = patch.decay;
    p.sustain = patch.sustain; p.release = patch.release; p.subLevel = patch.sub;
    p.range = patch.range; p.sawEnabled = patch.saw; p.pulseEnabled = patch.pulse;
    p.pwmSource = patch.pwmSource; p.vcaMode = patch.vcaMode; p.envPolarity = patch.envPolarity;
    p.highPass = patch.highPass; p.chorus = patch.chorus;
    p.benderDcoDepth = c.benderDco; p.benderVcfDepth = c.benderVcf; p.benderLfoDepth = c.benderLfo;
    p.portamento = c.portamento; p.keyMode = c.keyMode; p.keyTranspose = c.transpose;
    p.masterTuneCents = c.masterTune; p.velocityDepth = c.velocity;
    p.aftertouchVcfDepth = c.aftertouchVcf; p.aftertouchVcaDepth = c.aftertouchVca;
    p.aftertouchLfoDepth = c.aftertouchLfo; p.velocityVcfDepth = c.velocityVcf;
    p.velocityPwmDepth = c.velocityPwm; p.unisonSync = c.unisonSync; p.unisonSpread = c.unisonSpread;
    p.chorusMono = c.chorusMono; p.calibration = c.calibration; p.chorusNoise = c.chorusNoise;
    p.polyphony = c.polyphony; p.volume = c.volume; p.outputTrimDb = c.outputTrimDb;
    p.aging = session.aging;
    return p;
}

// A new Rack instance's session controls: Aging at the middle of its travel.
inline EngineParameters newSession() {
    EngineParameters p;
    p.aging = .5f;
    return p;
}

inline const char* categoryName(presets::Preset::Category category) {
    switch (category) {
    case presets::Preset::Category::Bass: return "Bass";
    case presets::Preset::Category::Brass: return "Brass";
    case presets::Preset::Category::Strings: return "Strings";
    case presets::Preset::Category::Pad: return "Pad";
    case presets::Preset::Category::Other: return "Other";
    }
    return "Other";
}
}
