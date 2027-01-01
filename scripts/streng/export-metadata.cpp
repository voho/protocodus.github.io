// Preserve the engine's exact control order and normalized patch values.
// The six performance inputs follow the document controls, as in bridge.cpp.
#include "StrengPresets.h"
#include <algorithm>
#include <cstdio>

int main()
{
    using namespace streng;
    static_assert(kControlCount == 48 && kPresetCount == 8);
    std::printf("window.StrengBank={\"keys\":[");
    for (const auto& c : kControls) std::printf("\"%s\",", c.id);
    std::printf("\"pitch_wheel\",\"mod_wheel\",\"wheel_fine\",\"expression\",\"sustain_pedal\",\"vibrato_cc\"],\"scales\":[");
    for (const auto& c : kControls) std::printf("%d,", std::max(1, c.steps - 1));
    std::printf("1,1,1,1,1,1],\"patches\":[");
    for (int i = 0; i < kPresetCount; ++i)
    {
        const auto& patch = kPresets[i];
        if (i) std::printf(",");
        std::printf("{\"name\":\"%s\",\"values\":[", patch.name);
        for (auto v : patch.controls) std::printf("%.9g,", v);
        std::printf("0.5,0,0,1,0,0]}");
    }
    std::puts("]};");
}
