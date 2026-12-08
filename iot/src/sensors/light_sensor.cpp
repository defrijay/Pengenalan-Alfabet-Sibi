// light_sensor.cpp
#include "light_sensor.h"
#include "config.h"

static const float CAL_ADC[LUX_CAL_N] = LUX_CAL_ADC_LIST;
static const float CAL_LUX[LUX_CAL_N] = LUX_CAL_LUX_LIST;

void lightSensorInit() {
    pinMode(PIN_LIGHT_SENSOR, INPUT);
    analogSetAttenuation(ADC_11db);
    pinMode(PIN_LED_HELPER, OUTPUT);
    digitalWrite(PIN_LED_HELPER, LOW);
}

float lightSensorReadAdc() {
    long sum = 0;
    for (int i = 0; i < 16; i++) {
        sum += analogRead(PIN_LIGHT_SENSOR);
        delay(2);
    }
    return sum / 16.0f;
}

float lightSensorAdcToLux(float adc) {
    if (adc <= CAL_ADC[0]) return CAL_LUX[0];
    for (int i = 1; i < LUX_CAL_N; i++) {
        if (adc <= CAL_ADC[i]) {
            return CAL_LUX[i - 1] + (adc - CAL_ADC[i - 1]) * (CAL_LUX[i] - CAL_LUX[i - 1]) /
                                        (CAL_ADC[i] - CAL_ADC[i - 1]);
        }
    }
    return CAL_LUX[LUX_CAL_N - 1];
}

float lightSensorReadLux() {
    return lightSensorAdcToLux(lightSensorReadAdc());
}

void lightSensorSetHelperLed(bool on) {
    digitalWrite(PIN_LED_HELPER, on ? HIGH : LOW);
}

bool lightSensorApplyHelper(float lux) {
    bool on = (lux < LUX_THRESHOLD);
    lightSensorSetHelperLed(on);
    return on;
}
