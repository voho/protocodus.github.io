// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
// The circuit selections of the YouKnow Rack Extension sold in the Reason Shop,
// copied from protocodus/reason-rack-extensions Examples/YouKnow/ProductConfiguration.h
// (Rack main, which pins this same engine revision) so the browser renders the
// instrument people buy. The engine's own defaults remain its reference build.
#pragma once
#include "YouKnowActiveProductFidelity.h"

namespace web {
struct YouKnowProduct {
    // The Rack's KR-106 level alignment: a pure final gain of +18 dB.
    static constexpr float outputGain = 7.94328235f;
    // Stored CHORUS NOISE positions play the modelled hiss at 30% amplitude.
    static constexpr float chorusNoiseAmplitudeScale = 0.3f;
    // The Rack's measured net source drive after the oscillator calibration.
    static constexpr float filterSourceBalance =
        0.7f / youknow::ProductFidelityProfile::oscillatorLevelScale;

    static bool configureBeforePrepare(youknow::YouKnowEngine& engine) noexcept {
        engine.selectConverterTimingProfile(youknow::YouKnowEngine::ConverterTimingProfile::MeasuredChartGeometry);
        // The Rack's default CIRCUIT RATE and QUALITY (1x) settings.
        engine.setInitialCircuitRate(youknow::CircuitRate::Normal);
        return engine.configureSingleVoiceLastNotePriority(true)
            && engine.configurePhysicalVoicePowerOnGlide(true)
            && engine.configureFilterSourceBalance(filterSourceBalance)
            && engine.configureOutputGain(outputGain)
            && youknow::ActiveProductFidelityProfile::tryConfigureBeforePrepare(engine);
    }

    // On every parameter snapshot, after the panel's controls.
    static void applyTo(youknow::EngineParameters& p) noexcept {
        youknow::ActiveProductFidelityProfile::applyTo(p);
        p.chorusNoise *= chorusNoiseAmplitudeScale;
        // The Rack's numerical defaults: polynomial tanh, cubic early effect, one RK4 step.
        p.vcfTanhMode = youknow::VcfTanhMode::PolyZoned;
        p.vcfFastEarlyMode = youknow::VcfFastEarlyMode::Cubic;
        p.vcfSolverMode = youknow::VcfSolverMode::Rk4Single;
    }
};
}
