// api_client.h
// Klien HTTP/HTTPS ke backend FastAPI (Railway atau laptop lokal).
#pragma once

#include <Arduino.h>

struct PredictionRecord {
    bool success;               // HTTP 200 dan JSON valid
    bool hasResult;             // ada hasil prediksi segar (translation_id tidak null)
    int httpCode;               // kode HTTP; <0 = gagal jaringan/WiFi/JSON
    int translationId;
    char predictedClass;
    float confidence;           // skala 0-1
    double tSendMs;             // micros()/1000.0 sebelum GET dikirim (t1)
    double tRecvMs;             // micros()/1000.0 setelah respons diterima (t2)
};

struct ReliabilityEventRec {
    int seq;
    const char* outcome;        // ok | timeout | http_error | json_error | wifi_down
    int httpCode;
    int rssiDbm;
    bool errorPatternPlayed;
    int readyAfterMs;
};

void apiClientInitWiFi();
bool apiClientEnsureWiFi();

/** GET /predict/latest?max_age_s=... (kunci JSON: predicted_class/label, confidence). */
PredictionRecord apiClientGetLatestPrediction();

/**
 * POST /iot/telemetry. translationId <= 0 berarti heartbeat sensor saja.
 * letter ' ' berarti tidak ada hasil terkait. distanceCm < 0 dikirim sebagai null.
 */
bool apiClientPostTelemetry(
    int translationId,
    float distanceCm,
    float lux,
    bool helperLedOn,
    char letter,
    float confidence,
    const char* vibrationPattern,
    unsigned long wifiLatencyMs,
    float actuationLatencyMs,
    int adcRaw = -1,
    double t0Ms = -1.0,
    double t1Ms = -1.0,
    double t2Ms = -1.0,
    double t3Ms = -1.0
);

bool apiClientPostReliabilityBatch(const char* scenario, const ReliabilityEventRec* events, int count);
