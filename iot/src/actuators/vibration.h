// vibration.h
// Motor getar haptik (non-blocking) untuk umpan balik ke pengisyarat.
//   Pola 1 (yakin, confidence >= 70%) : 1x getar 150 ms
//   Pola 2 (ragu,  confidence <  70%) : 1x getar 600 ms (ulangi gestur)
//   Pola 3 (error layanan/WiFi)       : 3x getar 100 ms, jeda 100 ms
#pragma once

#include <Arduino.h>

void vibrationInit();

void vibrationPulseShort();     // 150 ms
void vibrationPulseLong();      // 600 ms
void vibrationPatternError();   // 3 x (100 ms on, 100 ms off)

/** Memilih pola 1 atau 2 berdasarkan confidence (skala 0-1). */
void vibrationFeedbackByConfidence(float confidence);

/** Panggil di setiap loop() agar pola berjalan tanpa delay(). */
void vibrationUpdate();

bool vibrationIsBusy();
