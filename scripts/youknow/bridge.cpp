// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
#include "controls.h"
#include "YouKnowProductConfiguration.h"
#include "ProtocodusDSP/Dynamics/OutputStage.h"
#include <array>

namespace {
youknow::YouKnowEngine* synth;
youknow::EngineParameters panel;
constexpr int blockSize = 128;
// Settle the chorus clock and DC couplings before the first note, as the
// instrument's demo renderer and a freshly loaded instance do.
constexpr double preRollSeconds = 0.37;
std::array<float, blockSize> left{}, right{};
// The Rack's level is Reason's: hot chords run past 0 dBFS into a mixer with
// headroom. A browser plays straight to the device, so the page lowers the
// whole instrument by 6 dB and guards it with the shared true-peak limiter.
constexpr float browserTrim = 0.5011872f;
protocodus::dsp::dynamics::OutputStage<2> output;

void apply() {
    auto snapshot = panel;
    youknow::ProductConfiguration::applyTo(snapshot);
    synth->setParameters(snapshot);
}
}
#define EXPORTED(name) extern "C" __attribute__((export_name(#name)))

EXPORTED(init) int init(double sampleRate) {
    synth = new youknow::YouKnowEngine();
    const bool configured = youknow::ProductConfiguration::configureBeforePrepare(*synth);
    synth->prepare(sampleRate, blockSize, 1);
    output.Prepare(sampleRate, {}, protocodus::dsp::dynamics::kTruePeakLimiter);
    panel = web::withPreset(web::newSession(), 0);
    apply();
    synth->setPitchBend(0);
    synth->setModWheel(0);
    for (int done = 0; done < static_cast<int>(preRollSeconds * sampleRate); done += blockSize)
        synth->process(left.data(), right.data(), blockSize);
    return configured ? 1 : 0;
}
EXPORTED(setPreset) void setPreset(int index) {
    if (index < 0 || index >= web::presetCount) return;
    panel = web::withPreset(panel, index);
    apply();
}
EXPORTED(setControl) void setControl(int index, float value) {
    if (index < 0 || index >= web::controlCount || !std::isfinite(value)) return;
    web::write(index, panel, value);
    apply();
}
EXPORTED(noteOn) void noteOn(int note, int velocity, int) {
    if (note < 0 || note > 127) return;
    if (velocity <= 0) synth->noteOff(note);
    else synth->noteOn(note, std::clamp(velocity, 1, 127) / 127.f);
}
EXPORTED(noteOff) void noteOff(int note, int) { if (note >= 0 && note <= 127) synth->noteOff(note); }
// The controllers the instrument's own processor maps.
EXPORTED(controlChange) void controlChange(int cc, int value, int) {
    const float unit = std::clamp(value, 0, 127) / 127.f;
    switch (cc) {
    case 1: synth->setModWheel(unit); break;
    case 64: synth->setSustainPedal(value >= 64); break;
    case 120: synth->allSoundOff(); break;
    case 123: synth->allNotesOff(); break;
    }
}
// The bender lever, -1..1 of its travel.
EXPORTED(pitchBend) void pitchBend(float position, int) {
    if (std::isfinite(position)) synth->setPitchBend(std::clamp(position, -1.f, 1.f));
}
EXPORTED(allKeysUp) void allKeysUp() { synth->setSustainPedal(false); synth->allNotesOff(); }
EXPORTED(allSoundOff) void allSoundOff() { synth->setSustainPedal(false); synth->allSoundOff(); output.Clear(); }
EXPORTED(leftSamples) float* leftSamples() { return left.data(); }
EXPORTED(rightSamples) float* rightSamples() { return right.data(); }
EXPORTED(render) void render(int count) {
    if (count <= 0 || count > blockSize) return;
    synth->process(left.data(), right.data(), count);
    for (int i = 0; i < count; ++i) {
        std::array<float, 2> frame{left[i] * browserTrim, right[i] * browserTrim};
        output.Process(frame);
        left[i] = frame[0];
        right[i] = frame[1];
    }
}
