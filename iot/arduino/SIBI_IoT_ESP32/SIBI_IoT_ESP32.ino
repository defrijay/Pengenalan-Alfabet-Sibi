// SIBI_IoT_ESP32.ino
// Firmware tunggal siap-upload lewat Arduino IDE (Board: ESP32 Dev Module, 115200 baud).
// TANPA library tambahan (hanya WiFi.h, WiFiClientSecure.h, HTTPClient.h bawaan ESP32).
//
// Fitur:
// 1. Sensor HC-SR04 (jarak) + LED indikator jarak (20-60 cm) -> JALAN KAPAN SAJA (USB / WiFi)
// 2. Sensor LDR (cahaya lux) + LED bantu (< 150 lx)          -> JALAN KAPAN SAJA (USB / WiFi)
// 3. Motor getar (GPIO 23, aktif HIGH):
//    - TANPA WiFi (USB Web Serial): langsung merespons VIB:SHORT (150ms) / VIB:LONG (600ms) dari web
//    - DENGAN WiFi (hotspot): otomatis polling /predict/latest ke Railway & getar tiap huruf baru

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// ==========================================
// 1. Konfigurasi WiFi & Cloud Railway
// ==========================================
const char* WIFI_SSID     = "WiFi_SIBI_IoT";
const char* WIFI_PASSWORD = "sibi12345";
const char* API_BASE_URL  = "https://pengenalan-alfabet-sibi-production.up.railway.app";

// ==========================================
// 2. Pin Hardware (sesuai rangkaian Anda)
// ==========================================
const int PIN_LED_BANTU = 25;   // LED bantu pencahayaan
const int PIN_LED_IND   = 26;   // LED indikator jarak
const int PIN_LDR       = 34;   // LDR (titik tengah LDR + 10K)
const int PIN_TRIG      = 5;    // TRIG HC-SR04
const int PIN_ECHO      = 18;   // ECHO HC-SR04 (lewat pembagi 1K/2K)
const int PIN_MOTOR     = 23;   // IN modul motor getar

const int MOTOR_ON  = HIGH;
const int MOTOR_OFF = LOW;

// ==========================================
// 3. Ambang & Kalibrasi
// ==========================================
const float DIST_MIN_CM       = 20.0f;
const float DIST_MAX_CM       = 60.0f;
const float LUX_THRESHOLD     = 50.0f;   // LED bantu menyala saat gelap sekali (< 50 lx)
const float LUX_OFF_THRESHOLD = 90.0f;   // Histeresis: baru mati saat benar-benar terang (> 90 lx)
const float CONF_THRESHOLD    = 0.70f;

const int   LUX_CAL_N       = 5;
const float LUX_CAL_ADC[5]  = { 300.0f, 900.0f, 1600.0f, 2500.0f, 3500.0f };
const float LUX_CAL_LUX[5]  = {  28.0f, 120.0f,  250.0f,  350.0f,  460.0f };

// ==========================================
// 4. State Runtime
// ==========================================
enum LedMode { LED_AUTO = 0, LED_FORCE_ON = 1, LED_FORCE_OFF = 2 };

float distanceCm    = -1.0f;
float luxEst        = 0.0f;
int   lastAdcRaw    = 0;
bool  helperLedOn   = false;
bool  distOutOfRng  = false;
LedMode ledMode     = LED_AUTO;

// Filter median 3 sampel + debounce 3 siklus (~600ms) agar LED indikator jarak tidak kedip-kedip
float distHist[3]      = { -1.0f, -1.0f, -1.0f };
int   distHistIdx      = 0;
bool  lastRawOutOfRng  = false;
int   distStableCount  = 0;

unsigned long lastSensorMs    = 0;
unsigned long lastSerialLogMs = 0;
unsigned long lastPollMs      = 0;
unsigned long lastHeartbeatMs = 0;
unsigned long lastWifiRetryMs = 0;

int  lastTranslationId = -1;
bool baselineSet       = false;
String serialRxBuf     = "";

// ==========================================
// 5. Fungsi Motor Getar
// ==========================================
void vibrateMs(int ms) {
  digitalWrite(PIN_MOTOR, MOTOR_ON);
  delay(ms);
  digitalWrite(PIN_MOTOR, MOTOR_OFF);
}

void vibrateShort() {
  vibrateMs(150);
}

void vibrateLong() {
  vibrateMs(600);
}

void vibrateError() {
  for (int i = 0; i < 3; i++) {
    vibrateMs(80);
    if (i < 2) delay(80);
  }
}

void vibrateByConfidence(float conf) {
  if (conf >= CONF_THRESHOLD) {
    vibrateShort();
  } else {
    vibrateLong();
  }
}

// ==========================================
// 6. Fungsi Sensor HC-SR04 & LDR
// ==========================================
float measureDistanceCm() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000);
  if (dur == 0) return -1.0f;
  return (dur * 0.0343f) / 2.0f;
}

float adcToLux(int adc) {
  float x = (float)adc;
  if (x <= LUX_CAL_ADC[0]) {
    float ratio = x / LUX_CAL_ADC[0];
    return max(0.0f, ratio * LUX_CAL_LUX[0]);
  }
  for (int i = 0; i < LUX_CAL_N - 1; i++) {
    if (x <= LUX_CAL_ADC[i + 1]) {
      float t = (x - LUX_CAL_ADC[i]) / (LUX_CAL_ADC[i + 1] - LUX_CAL_ADC[i]);
      return LUX_CAL_LUX[i] + t * (LUX_CAL_LUX[i + 1] - LUX_CAL_LUX[i]);
    }
  }
  return LUX_CAL_LUX[LUX_CAL_N - 1];
}

float median3(float a, float b, float c) {
  if (a > b) { float t = a; a = b; b = t; }
  if (b > c) { float t = b; b = c; c = t; }
  if (a > b) { float t = a; a = b; b = t; }
  return b;
}

void updateSensors() {
  float rawDist = measureDistanceCm();
  distHist[distHistIdx] = rawDist;
  distHistIdx = (distHistIdx + 1) % 3;

  // Abaikan glitch 1x (-1) dengan mengambil median 3 bacaan terakhir
  float valid[3];
  int validCount = 0;
  for (int i = 0; i < 3; i++) {
    if (distHist[i] >= 0.0f) valid[validCount++] = distHist[i];
  }
  if (validCount == 3) {
    distanceCm = median3(valid[0], valid[1], valid[2]);
  } else if (validCount == 2) {
    distanceCm = (valid[0] + valid[1]) * 0.5f;
  } else if (validCount == 1) {
    distanceCm = valid[0];
  } else {
    distanceCm = -1.0f;
  }

  long adcSum = 0;
  for (int i = 0; i < 10; i++) {
    adcSum += analogRead(PIN_LDR);
  }
  lastAdcRaw = (int)(adcSum / 10);
  luxEst = adcToLux(lastAdcRaw);

  // LED bantu: dukung mode AUTO (dengan histeresis 50 / 90 lx) atau manual ON/OFF dari web
  if (ledMode == LED_FORCE_ON) {
    helperLedOn = true;
  } else if (ledMode == LED_FORCE_OFF) {
    helperLedOn = false;
  } else {
    if (!helperLedOn && luxEst < LUX_THRESHOLD) {
      helperLedOn = true;
    } else if (helperLedOn && luxEst > LUX_OFF_THRESHOLD) {
      helperLedOn = false;
    }
  }
  digitalWrite(PIN_LED_BANTU, helperLedOn ? HIGH : LOW);

  // LED indikator jarak dengan debounce 3 siklus (~600ms) agar tidak nyala-mati terus
  bool rawOut = (distanceCm >= 0.0f && (distanceCm < DIST_MIN_CM || distanceCm > DIST_MAX_CM));
  if (rawOut == lastRawOutOfRng) {
    if (distStableCount < 3) distStableCount++;
  } else {
    lastRawOutOfRng = rawOut;
    distStableCount = 1;
  }
  if (distStableCount >= 3) {
    distOutOfRng = rawOut;
  }
  digitalWrite(PIN_LED_IND, distOutOfRng ? HIGH : LOW);
}

void printSensorToUsb() {
  const char* statusJarak = "Tidak ada";
  if (distanceCm >= 0.0f) {
    if (distanceCm < DIST_MIN_CM) statusJarak = "Dekat";
    else if (distanceCm > DIST_MAX_CM) statusJarak = "Jauh";
    else statusJarak = "Ideal";
  }

  // Format ini dibaca otomatis oleh Web Serial di aplikasi web SIBI
  Serial.printf("[Sensor] Jarak: %.1f cm (%s) | Lux: %.0f | LED bantu: %s\n",
                distanceCm, statusJarak, luxEst, helperLedOn ? "ON" : "OFF");
}

// ==========================================
// 7. Perintah Masuk dari USB Web Serial
// ==========================================
void handleUsbSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;

    if (c == '\n') {
      serialRxBuf.trim();
      if (serialRxBuf.equalsIgnoreCase("VIB:SHORT")) {
        vibrateShort();
        Serial.println("[USB-Aktuasi] Getar Pendek (150ms)");
      } else if (serialRxBuf.equalsIgnoreCase("VIB:LONG")) {
        vibrateLong();
        Serial.println("[USB-Aktuasi] Getar Panjang (600ms)");
      } else if (serialRxBuf.equalsIgnoreCase("VIB:ERR")) {
        vibrateError();
        Serial.println("[USB-Aktuasi] Getar Error");
      } else if (serialRxBuf.equalsIgnoreCase("LED:AUTO")) {
        ledMode = LED_AUTO;
        Serial.println("[USB-LED] Mode AUTO (histeresis 50/90 lx)");
      } else if (serialRxBuf.equalsIgnoreCase("LED:ON")) {
        ledMode = LED_FORCE_ON;
        helperLedOn = true;
        digitalWrite(PIN_LED_BANTU, HIGH);
        Serial.println("[USB-LED] Manual ON");
      } else if (serialRxBuf.equalsIgnoreCase("LED:OFF")) {
        ledMode = LED_FORCE_OFF;
        helperLedOn = false;
        digitalWrite(PIN_LED_BANTU, LOW);
        Serial.println("[USB-LED] Manual OFF");
      } else if (serialRxBuf.equalsIgnoreCase("p")) {
        vibrateMs(500);
        Serial.println("[Tes] Motor getar 500ms");
      }
      serialRxBuf = "";
    } else if (serialRxBuf.length() < 48) {
      serialRxBuf += c;
    }
  }
}

// ==========================================
// 8. Helper JSON Ringan (tanpa ArduinoJson)
// ==========================================
bool extractJsonInt(const String& body, const char* key, int& outVal) {
  String pattern = String("\"") + key + "\":";
  int idx = body.indexOf(pattern);
  if (idx < 0) return false;
  idx += pattern.length();
  while (idx < (int)body.length() && (body[idx] == ' ' || body[idx] == '\t')) idx++;
  if (idx >= (int)body.length() || body.substring(idx, idx + 4) == "null") return false;
  outVal = body.substring(idx).toInt();
  return true;
}

bool extractJsonFloat(const String& body, const char* key, float& outVal) {
  String pattern = String("\"") + key + "\":";
  int idx = body.indexOf(pattern);
  if (idx < 0) return false;
  idx += pattern.length();
  while (idx < (int)body.length() && (body[idx] == ' ' || body[idx] == '\t')) idx++;
  if (idx >= (int)body.length() || body.substring(idx, idx + 4) == "null") return false;
  outVal = body.substring(idx).toFloat();
  return true;
}

char extractJsonChar(const String& body, const char* key) {
  String pattern = String("\"") + key + "\":";
  int idx = body.indexOf(pattern);
  if (idx < 0) return ' ';
  idx += pattern.length();
  int q1 = body.indexOf('"', idx);
  if (q1 < 0 || q1 + 1 >= (int)body.length()) return ' ';
  return body[q1 + 1];
}

// ==========================================
// 9. Jalur WiFi Cloud (Opsional & Non-Blocking)
// ==========================================
void postTelemetryToCloud(int transId, char letter, float conf, const char* pattern) {
  if (WiFi.status() != WL_CONNECTED) return;

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  String url = String(API_BASE_URL) + "/iot/telemetry";
  http.setTimeout(3000);
  if (!http.begin(client, url)) return;

  http.addHeader("Content-Type", "application/json");
  String payload = "{";
  payload += "\"distance_cm\":" + String(distanceCm, 1) + ",";
  payload += "\"lux\":" + String(luxEst, 1) + ",";
  payload += "\"helper_led_status\":\"" + String(helperLedOn ? "Menyala" : "Mati") + "\",";
  payload += "\"rssi_dbm\":" + String(WiFi.RSSI()) + ",";
  payload += "\"adc_raw\":" + String(lastAdcRaw) + ",";
  payload += "\"route\":\"cloud\"";
  if (transId > 0) {
    payload += ",\"translation_id\":" + String(transId);
    payload += ",\"predicted_class\":\"" + String(letter) + "\"";
    payload += ",\"confidence\":" + String(conf, 4);
    payload += ",\"vibration_pattern\":\"" + String(pattern) + "\"";
  }
  payload += "}";

  http.POST(payload);
  http.end();
}

void pollCloudAndActuate() {
  if (WiFi.status() != WL_CONNECTED) return;

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  String url = String(API_BASE_URL) + "/predict/latest?max_age_s=8";
  http.setTimeout(3000);
  if (!http.begin(client, url)) return;

  int code = http.GET();
  if (code == HTTP_CODE_OK) {
    String body = http.getString();
    int tid = -1;
    if (extractJsonInt(body, "translation_id", tid)) {
      if (!baselineSet) {
        lastTranslationId = tid;
        baselineSet = true;
      } else if (tid != lastTranslationId) {
        lastTranslationId = tid;
        float conf = 0.0f;
        extractJsonFloat(body, "confidence", conf);
        if (conf > 1.0f) conf /= 100.0f;
        char letter = extractJsonChar(body, "predicted_class");
        if (letter == ' ') letter = extractJsonChar(body, "label");

        vibrateByConfidence(conf);
        const char* pat = (conf >= CONF_THRESHOLD) ? "Pendek" : "Panjang";
        Serial.printf("[WiFi-Aktuasi] '%c' conf=%.1f%% -> getar %s\n", letter, conf * 100.0f, pat);
        postTelemetryToCloud(tid, letter, conf, pat);
        lastHeartbeatMs = millis();
      }
    } else if (!baselineSet) {
      baselineSet = true;
    }
  }
  http.end();
}

// ==========================================
// 10. Setup & Loop Utama
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(200);

  pinMode(PIN_LED_BANTU, OUTPUT);
  pinMode(PIN_LED_IND, OUTPUT);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_MOTOR, OUTPUT);

  digitalWrite(PIN_LED_BANTU, LOW);
  digitalWrite(PIN_LED_IND, LOW);
  digitalWrite(PIN_TRIG, LOW);
  digitalWrite(PIN_MOTOR, MOTOR_OFF);

  // Getar singkat 120ms saat menyala sebagai tanda motor & ESP32 siap
  vibrateMs(120);

  // Mulai koneksi WiFi secara NON-BLOCKING (sensor & USB langsung jalan walau tanpa WiFi)
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.println("[Ready] SIBI IoT ESP32 aktif (mode USB + WiFi otomatis).");
}

void loop() {
  unsigned long now = millis();

  // 1. Selalu dengarkan perintah getar dari USB Web Serial (langsung responsif)
  handleUsbSerialCommands();

  // 2. Baca sensor HC-SR04 & LDR + kontrol LED tiap 200ms
  if (now - lastSensorMs >= 200) {
    lastSensorMs = now;
    updateSensors();
  }

  // 3. Kirim data sensor ke USB Web Serial tiap 300ms
  if (now - lastSerialLogMs >= 300) {
    lastSerialLogMs = now;
    printSensorToUsb();
  }

  // 4. Bila WiFi tersambung, polling prediksi & kirim heartbeat otomatis
  if (WiFi.status() == WL_CONNECTED) {
    if (now - lastPollMs >= 1000) {
      lastPollMs = now;
      pollCloudAndActuate();
    }
    if (now - lastHeartbeatMs >= 3000) {
      lastHeartbeatMs = now;
      postTelemetryToCloud(-1, ' ', 0.0f, "");
    }
  } else if (now - lastWifiRetryMs >= 15000) {
    // Coba sambung WiFi di background tiap 15 detik tanpa memblokir USB/sensor
    lastWifiRetryMs = now;
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
}
