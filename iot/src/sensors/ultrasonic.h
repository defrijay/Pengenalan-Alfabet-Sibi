// ultrasonic.h
// Sensor HC-SR04 untuk panduan jarak tangan ke kamera.
#pragma once

#include <Arduino.h>

void ultrasonicInit();

/** Jarak dalam cm, atau -1.0 bila tidak ada gema (timeout 30 ms). */
float ultrasonicReadDistanceCm();

/** true bila jarak di rentang ideal (DISTANCE_MIN_CM - DISTANCE_MAX_CM). */
bool ultrasonicIsIdeal(float distanceCm);
