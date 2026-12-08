// config.example.h
// Salin file ini menjadi config.h lalu sesuaikan WiFi, URL backend, dan kalibrasi.
// Pin mengikuti "Panduan Merakit Modul IoT SIBI" (tabel koneksi bagian 3).
#pragma once

// ==========================================
// 1. WiFi & Backend (ESP32 hanya 2,4 GHz)
// ==========================================
#define WIFI_SSID              "ganti_dengan_ssid"
#define WIFI_PASSWORD          "ganti_dengan_password"

// Pilih salah satu (tanpa garis miring di akhir):
//   Cloud Railway : "https://pengenalan-alfabet-sibi-production.up.railway.app"
//   Lokal Laptop  : "http://<IP-LAN-LAPTOP>:8000"  (jalankan uvicorn dengan --host 0.0.0.0)
#define API_BASE_URL           "https://pengenalan-alfabet-sibi-production.up.railway.app"
// Token perangkat (samakan dengan env DEVICE_TOKEN di server; jangan commit token asli)
#define DEVICE_TOKEN           ""
// Jalur uji latensi Tabel 4.12: "cloud" atau "lokal"
#define ROUTE_LABEL            "cloud"
// Mode uji keandalan Tabel 4.16 (S1/S2/S3, buffer maks 60 untuk S3)
#define RELIABILITY_TEST_MODE  false
#define RELIABILITY_SCENARIO   "S1"

#define API_POLL_INTERVAL      1000    // polling GET /predict/latest (ms)
#define HTTP_TIMEOUT_MS        5000    // batas waktu HTTP; lewat dari ini dihitung error
#define RESULT_MAX_AGE_S       8       // hasil lebih tua dari ini diabaikan server (tidak memicu getar)
#define TELEMETRY_HEARTBEAT_MS 3000    // kirim jarak/lux ke dashboard web (status ESP32 Online)
#define SENSOR_INTERVAL_MS     200     // pembacaan HC-SR04 dan LDR

// ==========================================
// 2. Pin (sesuai panduan perakitan)
// ==========================================
#define PIN_ULTRASONIC_TRIG    5
#define PIN_ULTRASONIC_ECHO    18      // WAJIB lewat pembagi tegangan 1K/2K (ECHO = 5V)
#define PIN_LIGHT_SENSOR       34      // ADC1, input-only (LDR + 10K, LDR ke 3V3)
#define PIN_LED_HELPER         25      // LED bantu pencahayaan (+ resistor 220R)
#define PIN_LED_INDICATOR      26      // LED indikator jarak (+ resistor 220R)
#define PIN_VIBRATION_MOTOR    23      // IN modul motor getar

// true bila modul motor aktif saat sinyal HIGH; ubah ke false bila modul aktif LOW
#define MOTOR_HIGH_AKTIF       true

// ==========================================
// 3. Ambang
// ==========================================
#define DISTANCE_MIN_CM        20.0f
#define DISTANCE_MAX_CM        60.0f
#define LUX_THRESHOLD          150.0f  // di bawah ini LED bantu menyala
#define CONFIDENCE_THRESHOLD   0.70f   // >= : getar pendek 150 ms, < : getar panjang 600 ms

// ==========================================
// 4. Kalibrasi ADC -> lux (GANTI dengan hasil kalibrasi bagian 8 panduan)
//    Urutkan dari ADC kecil ke besar. Isi lux dari aplikasi lux meter ponsel.
// ==========================================
#define LUX_CAL_N              5
#define LUX_CAL_ADC_LIST       { 300.0f, 900.0f, 1600.0f, 2500.0f, 3500.0f }
#define LUX_CAL_LUX_LIST       {  28.0f, 120.0f,  250.0f,  350.0f,  460.0f }
