#include "StrengEngine.h"
#include <new>
#include <cstdint>

namespace {
constexpr int kFrames = 1024;
static_assert(streng::kControlCount == 48);
alignas(streng::StrengEngine) unsigned char storage[sizeof(streng::StrengEngine)];
streng::StrengEngine *synth = nullptr;
unsigned preferred = 0;
alignas(16) float l[kFrames], r[kFrames];
}
#ifdef __wasm__
#define ENTRY(n) extern "C" __attribute__((export_name(#n)))
#else
#define ENTRY(n) extern "C"
#endif

ENTRY(prepare) void prepare(int rate) {
    if (synth != nullptr) synth->~StrengEngine();
    synth = new (storage) streng::StrengEngine();
    preferred = 0;
    synth->Prepare(rate);
}
ENTRY(value) void value(int index, float x) {
    if (index == streng::kStringChoice || (index >= 54 && index <= 56)) {
        const unsigned bit = index == streng::kStringChoice ? 1u : 2u << (index - 54);
        preferred = x >= .5f ? preferred | bit : preferred & ~bit;
        synth->SetPreferredStrings(preferred);
    }
    else if (index >= 0 && index < streng::kControlCount) synth->SetControl(index,x);
    else switch(index) {
      case streng::kControlCount + 0: synth->PitchBend(4.f * (x - 0.5f)); break;
      case streng::kControlCount + 1: synth->SetModWheel(x); break;
      case streng::kControlCount + 2: synth->SetModWheelFine(static_cast<int>(x * 127 + .5f)); break;
      case streng::kControlCount + 3: synth->SetExpression(x); break;
      case streng::kControlCount + 4: synth->SetSustainPedal(x >= .5f); break;
      case streng::kControlCount + 5: synth->SetVibratoCC(x); break;
    }
}
ENTRY(articulation) int articulation() {
    return static_cast<int>(6*synth->GetControl(streng::kArticulation)+.5f);
}
ENTRY(gate) void gate(int note, int velocity) {
    if (note < 0 || note > 127) return;
    if (velocity > 0) synth->NoteOn(note, velocity);
    else synth->NoteOff(note);
}
ENTRY(reset) void reset() { synth->Reset(); }
ENTRY(mute) void mute() { synth->AllSoundOff(); }
ENTRY(left) float *left() { return l; }
ENTRY(right) float *right() { return r; }
ENTRY(process) void process(int frames) {
    if (frames > 0 && frames <= kFrames) synth->Process(l, r, frames);
}
ENTRY(playing) int playing() { return synth->ActiveVoices(); }
ENTRY(direction) int direction() { return synth->BowDirection(0); }

ENTRY(family) int family() { return static_cast<int>(2*synth->GetControl(streng::kInstrument)+.5f); }
ENTRY(held) int held(int note) { return synth->IsPlayable(note) ? 1 : 0; }
