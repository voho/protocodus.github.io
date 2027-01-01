// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
#pragma once
#include "KeyraPresets.h"
#include <algorithm>
#include <cmath>
#include <cstddef>

namespace web {
enum class ControlType { number, body, microphone, polarity, preparation, temperament };
struct Control {
    const char* id;
    const char* name;
    float minimum, maximum;
    bool inPreset;
    ControlType type;
    float keyra::Parameters::* member;
    int mic = 0;
};

// Parameter IDs, physical ranges and presentation order from the native host.
// The member or microphone index is shared by the bridge and catalog exporter.
inline constexpr Control controls[] = {
    {"gain", "Output", 0, 1, false, ControlType::number, &keyra::Parameters::gain},
    {"width", "Stereo width", 0, 1, true, ControlType::number, &keyra::Parameters::width},
    {"tuning", "Concert tuning", 415, 466, false, ControlType::number, &keyra::Parameters::tuning},
    {"mute", "Felt mute", 0, 1, false, ControlType::number, &keyra::Parameters::mute},
    {"sustain", "Sustain pedal", 0, 1, false, ControlType::number, &keyra::Parameters::sustain},
    {"sostenuto", "Sostenuto pedal", 0, 1, false, ControlType::number, &keyra::Parameters::sostenuto},
    {"soft", "Soft pedal", 0, 1, false, ControlType::number, &keyra::Parameters::soft},
    {"mechanics", "Mechanics", 0, 2, false, ControlType::number, &keyra::Parameters::mechanics},
    {"body", "Piano", 0, 4, true, ControlType::body, nullptr},
    {"hammer", "Hammer hardness", -1, 1, true, ControlType::number, &keyra::Parameters::hammer},
    {"age", "String age", 0, 1, true, ControlType::number, &keyra::Parameters::age},
    {"detune", "Unison detune", 0, 1, true, ControlType::number, &keyra::Parameters::detune},
    {"stretch", "Stretch tuning", 0, 2, true, ControlType::number, &keyra::Parameters::stretch},
    {"dynamics", "Dynamic range", 0, 1, true, ControlType::number, &keyra::Parameters::dynamics},
    {"lid", "Lid", 0, 1, true, ControlType::number, &keyra::Parameters::lid},
    {"soundboard", "Soundboard resonance", 0, 1, true, ControlType::number, &keyra::Parameters::soundboard},
    {"sympathetic", "Sympathetic resonance", 0, 1, true, ControlType::number, &keyra::Parameters::sympathetic},
    {"duplex", "Duplex resonance", 0, 1, true, ControlType::number, &keyra::Parameters::duplex},
    {"micClose", "Close mics", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micClose},
    {"micXY", "XY mics", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micXY},
    {"micLive", "Live mics", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micLive},
    {"micDistant", "Distant mics", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micDistant},
    {"room", "Room", 0, 1, true, ControlType::number, &keyra::Parameters::room},
    {"felt", "Practice felt", 0, 1, true, ControlType::number, &keyra::Parameters::felt},
    {"micTube", "Tube mic", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micTube},
    {"invertClose", "Close mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micClose},
    {"invertXY", "XY mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micXY},
    {"invertLive", "Live mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micLive},
    {"invertDistant", "Distant mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micDistant},
    {"invertTube", "Tube mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micTube},
    {"preparation", "Preparation", 0, keyra::model::preparationCount - 1, true, ControlType::preparation, nullptr},
    {"prepAmount", "Preparation amount", 0, 1, true, ControlType::number, &keyra::Parameters::prepAmount},
    {"prepPosition", "String position", .08f, .50f, true, ControlType::number, &keyra::Parameters::prepPosition},
    {"temperament", "Temperament", 0, keyra::model::temperamentCount - 1, false, ControlType::temperament, nullptr},
    {"micUnder", "Under mic", 0, 1, true, ControlType::microphone, nullptr, keyra::model::micUnder},
    {"invertUnder", "Under mic polarity", 0, 1, false, ControlType::polarity, nullptr, keyra::model::micUnder},
    {"softHammer", "Soft strikes", -1, 1, true, ControlType::number, &keyra::Parameters::softHammer},
};
static_assert(keyra::model::micCount == 6, "Map the level and polarity of each microphone");
inline constexpr int controlCount = sizeof(controls) / sizeof(controls[0]);

inline float read(const Control& c, const keyra::Parameters& p) {
    switch (c.type) {
    case ControlType::preparation: return static_cast<int>(p.preparation);
    case ControlType::temperament: return static_cast<int>(p.temperament);
    case ControlType::body: return static_cast<int>(p.body);
    case ControlType::microphone: return p.mic[c.mic];
    case ControlType::polarity: return p.invert[c.mic] ? 1.f : 0.f;
    case ControlType::number: return p.*c.member;
    }
    return 0;
}

inline void write(const Control& c, keyra::Parameters& p, float input) {
    const float value = std::clamp(input, c.minimum, c.maximum);
    switch (c.type) {
    case ControlType::preparation: p.preparation = static_cast<keyra::model::Preparation>(std::lround(value)); break;
    case ControlType::temperament: p.temperament = static_cast<keyra::model::Temperament>(std::lround(value)); break;
    case ControlType::body: p.body = static_cast<keyra::model::Body>(std::lround(value)); break;
    case ControlType::microphone: p.mic[c.mic] = value; break;
    case ControlType::polarity: p.invert[c.mic] = value >= .5f; break;
    case ControlType::number: p.*c.member = value; break;
    }
}
}
