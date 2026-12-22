// Native oracle: the same bridge the browser runs, compiled for this machine.
#include <algorithm>
#include <array>
#include <cstdio>
#include <iostream>
#include <string>

extern "C" {
int init(double);
void setPreset(int);
void setControl(int, float);
void noteOn(int, int, int);
void noteOff(int, int);
void controlChange(int, int, int);
void pitchBend(float, int);
void allKeysUp();
void allSoundOff();
float* leftSamples();
float* rightSamples();
void render(int);
}

int main(int argc, char** argv) {
    if (argc != 3 || !init(std::stod(argv[1]))) return 1;
    const int block = std::stoi(argv[2]);
    if (block < 1 || block > 128) return 1;
    std::array<float, 256> interleaved{};
    std::string op;
    while (std::cin >> op) {
        int a{}, b{}, ch{};
        float f{};
        if (op == "setPreset" && std::cin >> a) setPreset(a);
        else if (op == "setControl" && std::cin >> a >> f) setControl(a, f);
        else if (op == "noteOn" && std::cin >> a >> b >> ch) noteOn(a, b, ch);
        else if (op == "noteOff" && std::cin >> a >> ch) noteOff(a, ch);
        else if (op == "controlChange" && std::cin >> a >> b >> ch) controlChange(a, b, ch);
        else if (op == "pitchBend" && std::cin >> f >> ch) pitchBend(f, ch);
        else if (op == "allKeysUp") allKeysUp();
        else if (op == "allSoundOff") allSoundOff();
        else if (op == "render" && std::cin >> a && a > 0) {
            while (a > 0) {
                const int count = std::min(a, block);
                render(count);
                for (int i = 0; i < count; ++i) {
                    interleaved[2 * i] = leftSamples()[i];
                    interleaved[2 * i + 1] = rightSamples()[i];
                }
                if (std::fwrite(interleaved.data(), 2 * sizeof(float), count, stdout) != static_cast<std::size_t>(count)) return 1;
                a -= count;
            }
        } else {
            std::cerr << "Bad event " << op << '\n';
            return 1;
        }
    }
}
