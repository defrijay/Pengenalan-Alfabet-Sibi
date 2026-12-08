// indicator.cpp
#include "indicator.h"
#include "config.h"

void indicatorInit() {
    pinMode(PIN_LED_INDICATOR, OUTPUT);
    digitalWrite(PIN_LED_INDICATOR, LOW);
}

bool indicatorUpdate(float distanceCm) {
    bool ideal = (distanceCm >= DISTANCE_MIN_CM && distanceCm <= DISTANCE_MAX_CM);
    if (ideal) {
        digitalWrite(PIN_LED_INDICATOR, HIGH);
    } else {
        digitalWrite(PIN_LED_INDICATOR, ((millis() / 250) % 2) ? HIGH : LOW);
    }
    return ideal;
}
