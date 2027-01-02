// Preserve the engine's exact control order and normalized patch values.
// The original String slot becomes IV. Append III, II and I after
// the six performance inputs so the other indices remain stable.
#include "StrengPresets.h"
#include <algorithm>
#include <cstdio>

int main()
{
    using namespace streng;
    static_assert(kControlCount == 48 && kPresetCount == 8);
    std::printf("window.StrengBank={\"keys\":[");
    for (int i = 0; i < kControlCount; ++i) std::printf("\"%s\",", i == kStringChoice ? "prefer_iv" : kControls[i].id);
    std::printf("\"pitch_wheel\",\"mod_wheel\",\"wheel_fine\",\"expression\",\"sustain_pedal\",\"vibrato_cc\",\"prefer_iii\",\"prefer_ii\",\"prefer_i\"],\"scales\":[");
    for (int i = 0; i < kControlCount; ++i) std::printf("%d,", i == kStringChoice ? 1 : std::max(1, kControls[i].steps - 1));
    std::printf("1,1,1,1,1,1,1,1,1],\"patches\":[");
    for (int i = 0; i < kPresetCount; ++i)
    {
        const auto& patch = kPresets[i];
        if (i) std::printf(",");
        std::printf("{\"name\":\"%s\",\"values\":[", patch.name);
        const int chosen = DecodeStep(patch.controls[kStringChoice], 5);
        for (int j = 0; j < kControlCount; ++j)
            std::printf("%.9g,", j == kStringChoice ? float(chosen == 1) : patch.controls[j]);
        std::printf("0.5,0,0,1,0,0,%d,%d,%d]}", chosen == 2, chosen == 3, chosen == 4);
    }
    std::puts("]};");
}
