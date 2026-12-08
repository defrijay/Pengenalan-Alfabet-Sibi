// main.cpp
// Firmware ESP32 SIBI Translator (modul IoT pendamping).
// ESP32 TIDAK menjalankan inferensi. Alur:
//   Laptop (web) --POST /predict--> Cloud --GET /predict/latest (polling)--> ESP32 --> motor getar
//   Sensor HC-SR04 + LDR --> ESP32 --> LED indikator/bantu + POST /iot/telemetry --> dashboard web
//
// Log Serial (115200 baud), kolom CSV tiap polling (untuk Tabel 4.13, 4.14, 4.19, 4.20):
//   t0,t1,t2,t3,http,jarak_cm,lux,id,label,conf_pct,rssi
//   t0 awal siklus | t1 GET dikirim | t2 respons diterima | t3 aktuator dipicu (ms, millis())
//   t2-t1 = waktu jaringan | t3-t2 = pengolahan hingga aktuasi | t3-t0 = total siklus

#include <Arduino.h>
#include <WiFi.h>
#include "config.h"
#include "sensors/ultrasonic.h"
#include "sensors/light_sensor.h"
#include "actuators/vibration.h"
#include "actuators/indicator.h"
#include "api_client.h"

static int  lastExecutedTranslationId = -1;
static bool baselineSet = false;   // hasil yang sudah ada saat boot tidak memicu getar
static bool errorLatched = false;  // pola error hanya sekali per episode gangguan

static float distanceCm = -1.0f;
static float luxEst = 0.0f;
static int   lastAdcRaw = 0;
static bool  helperLedOn = false;

static unsigned long lastSensorMs = 0;
static unsigned long lastPollMs = 0;
static unsigned long lastHeartbeatMs = 0;
static unsigned long lastPrintMs = 0;

// Buffer lokal maks 60 event untuk mode uji keandalan (S3 saat cloud mati)
static ReliabilityEventRec relBuf[60];
static int relBufCount = 0;
static int relSeq = 0;

void setup() {
    Serial.begin(115200);
    delay(500);

    Serial.println(F("\n============================================"));
    Serial.println(F("MODUL IOT SIBI TRANSLATOR (ESP32)"));
    Serial.printf("Backend: %s\n", API_BASE_URL);
    Serial.println(F("============================================"));

    ultrasonicInit();
    lightSensorInit();
    indicatorInit();
    vibrationInit();

    // Tes getar singkat saat boot (non-blocking, dituntaskan di sini sekali saja)
    vibrationPulseShort();
    unsigned long t = millis();
    while (millis() - t < 200) vibrationUpdate();

    apiClientInitWiFi();

    Serial.println(F("t0,t1,t2,t3,http,jarak_cm,lux,id,label,conf_pct,rssi"));
    Serial.println(F("[Ready] Modul siap."));
}

static void pollAndActuate() {
    double t0 = micros() / 1000.0;
    PredictionRecord rec = apiClientGetLatestPrediction();

    double t3 = t0;
    int shownId = -1;
    char shownLabel = ' ';
    float shownConf = -1.0f;
    bool playedErr = false;

    if (!rec.success) {
        // Pola 3: error layanan/WiFi (sekali per episode)
        if (!errorLatched) {
            errorLatched = true;
            vibrationPatternError();
            playedErr = true;
            Serial.printf("[Error] Polling gagal (http=%d), getar pola error.\n", rec.httpCode);
        }
        t3 = micros() / 1000.0;
    } else {
        errorLatched = false;

        if (!baselineSet) {
            // Poll pertama sukses: catat hasil yang sudah ada, jangan getar untuk hasil lama
            lastExecutedTranslationId = rec.hasResult ? rec.translationId : -1;
            baselineSet = true;
        } else if (rec.hasResult && rec.translationId != lastExecutedTranslationId) {
            lastExecutedTranslationId = rec.translationId;

            unsigned long tActUs = micros();
            vibrationFeedbackByConfidence(rec.confidence);  // pola 1 atau 2
            float actuationMs = (micros() - tActUs) / 1000.0f;
            t3 = micros() / 1000.0;

            shownId = rec.translationId;
            shownLabel = rec.predictedClass;
            shownConf = rec.confidence * 100.0f;

            const char* pattern = (rec.confidence >= CONFIDENCE_THRESHOLD) ? "Pendek" : "Panjang";
            Serial.printf("[Aktuasi] '%c' conf=%.1f%% id=%d -> getar %s\n",
                          rec.predictedClass, shownConf, rec.translationId, pattern);

            // Laporkan ke dashboard web dengan timestamp mentah t0..t3 (micros/1000.0)
            apiClientPostTelemetry(rec.translationId, distanceCm, luxEst, helperLedOn,
                                   rec.predictedClass, rec.confidence, pattern,
                                   (unsigned long)(rec.tRecvMs - rec.tSendMs), actuationMs,
                                   lastAdcRaw, t0, rec.tSendMs, rec.tRecvMs, t3);
            lastHeartbeatMs = millis();
        }
    }

#if RELIABILITY_TEST_MODE
    if (relSeq < 50 && relBufCount < 60) {
        relSeq++;
        const char* outcome = "ok";
        if (!rec.success) {
            if (rec.httpCode == -100) outcome = "wifi_down";
            else if (rec.httpCode == -2) outcome = "json_error";
            else if (rec.httpCode == -11 || rec.httpCode < 0) outcome = "timeout";
            else outcome = "http_error";
        }
        relBuf[relBufCount++] = {
            relSeq, outcome, rec.httpCode, WiFi.RSSI(), playedErr, (int)(t3 - t0)
        };
    }
    if (relBufCount > 0 && rec.success) {
        if (apiClientPostReliabilityBatch(RELIABILITY_SCENARIO, relBuf, relBufCount)) {
            relBufCount = 0;
        }
    }
#endif

    Serial.printf("%.2f,%.2f,%.2f,%.2f,%d,%.1f,%.0f,%d,%c,%.1f,%d\n",
                  t0, rec.tSendMs, rec.tRecvMs, t3, rec.httpCode, distanceCm, luxEst,
                  shownId, shownLabel, shownConf, WiFi.RSSI());
}

static void handleSerialCommands() {
    static String cmdBuf;
    while (Serial.available() > 0) {
        char c = (char)Serial.read();
        if (c == '\n' || c == '\r') {
            cmdBuf.trim();
            if (cmdBuf == "VIB:SHORT") {
                vibrationPulseShort();
            } else if (cmdBuf == "VIB:LONG") {
                vibrationPulseLong();
            } else if (cmdBuf == "VIB:ERROR") {
                vibrationPatternError();
            }
            cmdBuf = "";
        } else if (cmdBuf.length() < 32) {
            cmdBuf += c;
        }
    }
}

void loop() {
    unsigned long now = millis();

    handleSerialCommands();
    vibrationUpdate();
    indicatorUpdate(distanceCm);  // menyala tetap = ideal, berkedip = di luar rentang

    if (now - lastSensorMs >= SENSOR_INTERVAL_MS) {
        lastSensorMs = now;
        distanceCm = ultrasonicReadDistanceCm();
        float adcAvg = lightSensorReadAdc();
        lastAdcRaw = (int)roundf(adcAvg);
        luxEst = lightSensorAdcToLux(adcAvg);
        helperLedOn = lightSensorApplyHelper(luxEst);
    }

    if (now - lastPrintMs >= 2000) {
        lastPrintMs = now;
        Serial.printf("[Sensor] Jarak: %.1f cm (%s) | Lux: %.0f | LED bantu: %s\n",
                      distanceCm, ultrasonicIsIdeal(distanceCm) ? "Ideal" : "Di luar rentang",
                      luxEst, helperLedOn ? "ON" : "OFF");
    }

    if (now - lastPollMs >= API_POLL_INTERVAL) {
        lastPollMs = now;
        pollAndActuate();
    }

    // Heartbeat sensor: menjaga status ESP32 "Online" dan mengirim jarak/lux/adc_raw nyata ke web
    if (millis() - lastHeartbeatMs >= TELEMETRY_HEARTBEAT_MS) {
        lastHeartbeatMs = millis();
        apiClientPostTelemetry(-1, distanceCm, luxEst, helperLedOn, ' ', 0.0f, "", 0, 0.0f, lastAdcRaw);
    }
}
