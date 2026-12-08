// vibration.cpp
// Pola getar non-blocking: deret durasi bergantian ON, OFF, ON, ... (indeks genap = ON).
#include "vibration.h"
#include "config.h"

static unsigned long patternDur[8];
static uint8_t patternLen = 0;
static uint8_t patternIdx = 0;
static unsigned long stepStartMs = 0;
static bool patternActive = false;

static void motorWrite(bool on) {
    digitalWrite(PIN_VIBRATION_MOTOR, (on == MOTOR_HIGH_AKTIF) ? HIGH : LOW);
}

static void startPattern(const unsigned long* durations, uint8_t n) {
    if (n == 0 || n > 8) return;
    for (uint8_t i = 0; i < n; i++) patternDur[i] = durations[i];
    patternLen = n;
    patternIdx = 0;
    patternActive = true;
    stepStartMs = millis();
    motorWrite(true);
}

void vibrationInit() {
    pinMode(PIN_VIBRATION_MOTOR, OUTPUT);
    patternActive = false;
    motorWrite(false);
}

void vibrationUpdate() {
    if (!patternActive) return;
    if ((unsigned long)(millis() - stepStartMs) < patternDur[patternIdx]) return;

    patternIdx++;
    if (patternIdx >= patternLen) {
        patternActive = false;
        motorWrite(false);
        return;
    }
    stepStartMs = millis();
    motorWrite((patternIdx % 2) == 0);
}

bool vibrationIsBusy() {
    return patternActive;
}

void vibrationPulseShort() {
    const unsigned long p[] = {150};
    startPattern(p, 1);
}

void vibrationPulseLong() {
    const unsigned long p[] = {600};
    startPattern(p, 1);
}

void vibrationPatternError() {
    const unsigned long p[] = {100, 100, 100, 100, 100};
    startPattern(p, 5);
}

void vibrationFeedbackByConfidence(float confidence) {
    if (confidence >= CONFIDENCE_THRESHOLD) {
        vibrationPulseShort();
    } else {
        vibrationPulseLong();
    }
}
