// indicator.h
// LED indikator jarak: menyala tetap = jarak ideal (20-60 cm), berkedip = di luar rentang.
#pragma once

#include <Arduino.h>

void indicatorInit();

/**
 * Perbarui LED sesuai jarak terakhir (cm, -1 bila tidak ada gema). Non-blocking, panggil tiap loop().
 * Mengembalikan true bila jarak ideal.
 */
bool indicatorUpdate(float distanceCm);
