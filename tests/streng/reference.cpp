// The same interface a browser worklet calls, rendered to interleaved floats.
#include "../../scripts/streng/bridge.cpp"
#include <cstdio>
#include <cstring>

int main()
{
    char command[16] = {};
    int key = 0;
    float x = 0;
    float audio[kFrames * 2];
    while (std::scanf("%15s %d %f", command, &key, &x) == 3)
    {
        if (std::strcmp(command, "prepare") == 0) prepare(key);
        else if (std::strcmp(command, "value") == 0) value(key, x);
        else if (std::strcmp(command, "gate") == 0) gate(key, static_cast<int>(x));
        else if (std::strcmp(command, "reset") == 0) reset();
        else if (std::strcmp(command, "mute") == 0) mute();
        else if (std::strcmp(command, "process") == 0)
        {
            if (key < 1 || key > kFrames) return 2;
            process(key);
            for (int i = 0; i < key; ++i)
            {
                audio[i * 2] = left()[i];
                audio[i * 2 + 1] = right()[i];
            }
            if (std::fwrite(audio, sizeof(float) * 2, key, stdout) != static_cast<unsigned>(key)) return 3;
        }
        else return 4;
    }
    return std::feof(stdin) ? 0 : 1;
}
