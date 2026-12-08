// light_sensor.h
// Sensor cahaya LDR (ADC1) dengan kalibrasi ADC -> lux (interpolasi linear) dan LED bantu.
#pragma once

#include <Arduino.h>

void lightSensorInit();

/** Rata-rata 16 pembacaan ADC mentah (0-4095). */
float lightSensorReadAdc();

/** Estimasi lux dari ADC memakai tabel kalibrasi LUX_CAL_* di config.h. */
float lightSensorReadLux();

/** Konversi ADC -> lux (dipakai bersama pembacaan ADC mentah). */
float lightSensorAdcToLux(float adc);

void lightSensorSetHelperLed(bool on);

/** Nyalakan LED bantu bila lux < LUX_THRESHOLD. Mengembalikan true bila menyala. */
bool lightSensorApplyHelper(float lux);
