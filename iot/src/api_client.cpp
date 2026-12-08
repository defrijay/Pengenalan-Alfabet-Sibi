// api_client.cpp
// Implementasi klien HTTP/HTTPS ke backend FastAPI.
#include "api_client.h"
#include "config.h"
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

static unsigned long lastReconnectAttemptMs = 0;

// http:// memakai WiFiClient biasa, https:// memakai WiFiClientSecure.
// setInsecure() = tanpa verifikasi sertifikat (cukup untuk purwarupa; sebutkan di skripsi).
static bool beginHttp(HTTPClient& http, WiFiClient& plain, WiFiClientSecure& secure, const String& url) {
    http.setTimeout(HTTP_TIMEOUT_MS);
    if (url.startsWith("https://")) {
        secure.setInsecure();
        return http.begin(secure, url);
    }
    return http.begin(plain, url);
}

void apiClientInitWiFi() {
    Serial.printf("[WiFi] Menghubungkan ke SSID: %s\n", WIFI_SSID);
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

    int attempts = 0;
    while (WiFi.status() != WL_CONNECTED && attempts < 30) {
        delay(500);
        Serial.print(".");
        attempts++;
    }

    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("\n[WiFi] Terhubung. IP ESP32: %s | RSSI: %d dBm\n",
                      WiFi.localIP().toString().c_str(), WiFi.RSSI());
    } else {
        Serial.println(F("\n[WiFi] GAGAL terhubung (cek SSID/password, hanya 2,4 GHz)."));
    }
}

bool apiClientEnsureWiFi() {
    if (WiFi.status() == WL_CONNECTED) return true;
    unsigned long now = millis();
    if (now - lastReconnectAttemptMs >= 5000) {
        lastReconnectAttemptMs = now;
        Serial.println(F("[WiFi] Koneksi terputus, mencoba rekoneksi..."));
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return false;
}

PredictionRecord apiClientGetLatestPrediction() {
    PredictionRecord rec = {false, false, -100, -1, ' ', 0.0f, 0, 0};

    if (!apiClientEnsureWiFi()) {
        rec.tSendMs = rec.tRecvMs = micros() / 1000.0;
        return rec;
    }

    WiFiClient plain;
    WiFiClientSecure secure;
    HTTPClient http;
    String url = String(API_BASE_URL) + "/predict/latest?max_age_s=" + String(RESULT_MAX_AGE_S);

    if (!beginHttp(http, plain, secure, url)) {
        rec.httpCode = -101;
        rec.tSendMs = rec.tRecvMs = micros() / 1000.0;
        return rec;
    }

    rec.tSendMs = micros() / 1000.0;
    int code = http.GET();
    rec.tRecvMs = micros() / 1000.0;
    rec.httpCode = code;

    if (code == HTTP_CODE_OK) {
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, http.getString());
        if (err) {
            rec.httpCode = -2;  // JSON rusak
        } else {
            rec.success = true;
            if (!doc["translation_id"].isNull()) {
                // Backend memakai predicted_class; "label" adalah alias.
                const char* letter = doc["predicted_class"] | (doc["label"] | "");
                if (letter && letter[0] != '\0') {
                    rec.hasResult = true;
                    rec.translationId = doc["translation_id"].as<int>();
                    rec.predictedClass = letter[0];
                    float conf = doc["confidence"] | 0.0f;
                    if (conf > 1.0f) conf /= 100.0f;  // jaga-jaga bila skala 0-100
                    rec.confidence = conf;
                }
            }
        }
    }

    http.end();
    return rec;
}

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
    int adcRaw,
    double t0Ms,
    double t1Ms,
    double t2Ms,
    double t3Ms
) {
    if (WiFi.status() != WL_CONNECTED) return false;

    WiFiClient plain;
    WiFiClientSecure secure;
    HTTPClient http;
    String url = String(API_BASE_URL) + "/iot/telemetry";
    if (!beginHttp(http, plain, secure, url)) return false;
    http.addHeader("Content-Type", "application/json");
#ifdef DEVICE_TOKEN
    if (strlen(DEVICE_TOKEN) > 0) {
        http.addHeader("X-Device-Token", DEVICE_TOKEN);
    }
#endif

    bool distValid = (distanceCm >= 0.0f);
    bool inRange = distValid && distanceCm >= DISTANCE_MIN_CM && distanceCm <= DISTANCE_MAX_CM;
    const char* lightCond = (lux >= 250.0f) ? "Terang" : ((lux >= LUX_THRESHOLD) ? "Redup" : "Gelap");

    JsonDocument doc;
    doc["device_id"] = "esp32-sibi-01";
    if (translationId > 0) doc["translation_id"] = translationId;
    if (distValid) doc["measured_distance_cm"] = distanceCm;
    doc["distance_in_range"] = inRange;
    doc["led_indicator_status"] = inRange ? "Tetap (Ideal)" : "Kedip (Di Luar Rentang)";
    doc["light_condition"] = lightCond;
    doc["measured_lux"] = lux;
    if (adcRaw >= 0) doc["adc_raw"] = adcRaw;
    doc["rssi_dbm"] = WiFi.RSSI();
    doc["lux_threshold"] = LUX_THRESHOLD;
    doc["helper_led_status"] = helperLedOn ? "Menyala" : "Mati";

    if (letter != ' ' && letter != '\0') {
        char buf[2] = {letter, '\0'};
        doc["predicted_letter"] = buf;
        doc["target_letter"] = buf;
        doc["confidence"] = confidence;
        doc["vibration_pattern"] = vibrationPattern;
        doc["is_output_matched"] = true;
        doc["wifi_latency_ms"] = wifiLatencyMs;
        doc["actuation_latency_ms"] = actuationLatencyMs;
    }
    if (t0Ms >= 0.0 && t1Ms >= 0.0 && t2Ms >= 0.0 && t3Ms >= 0.0) {
        doc["t0_ms"] = t0Ms;
        doc["t1_ms"] = t1Ms;
        doc["t2_ms"] = t2Ms;
        doc["t3_ms"] = t3Ms;
#ifdef ROUTE_LABEL
        doc["route"] = ROUTE_LABEL;
#endif
    }

    String body;
    serializeJson(doc, body);
    int code = http.POST(body);
    http.end();
    return (code == HTTP_CODE_OK || code == HTTP_CODE_CREATED);
}

bool apiClientPostReliabilityBatch(const char* scenario, const ReliabilityEventRec* events, int count) {
    if (count <= 0 || WiFi.status() != WL_CONNECTED) return false;
    WiFiClient plain;
    WiFiClientSecure secure;
    HTTPClient http;
    String url = String(API_BASE_URL) + "/iot/reliability-events";
    if (!beginHttp(http, plain, secure, url)) return false;
    http.addHeader("Content-Type", "application/json");
#ifdef DEVICE_TOKEN
    if (strlen(DEVICE_TOKEN) > 0) {
        http.addHeader("X-Device-Token", DEVICE_TOKEN);
    }
#endif
    JsonDocument doc;
    JsonArray arr = doc.to<JsonArray>();
    for (int i = 0; i < count; i++) {
        JsonObject o = arr.add<JsonObject>();
        o["scenario"] = scenario;
        o["seq"] = events[i].seq;
        o["outcome"] = events[i].outcome;
        o["http_code"] = events[i].httpCode;
        o["rssi_dbm"] = events[i].rssiDbm;
        o["error_pattern_played"] = events[i].errorPatternPlayed;
        o["ready_after_ms"] = events[i].readyAfterMs;
    }
    String body;
    serializeJson(doc, body);
    int code = http.POST(body);
    http.end();
    return (code == HTTP_CODE_OK || code == HTTP_CODE_CREATED);
}
