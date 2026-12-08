# Modul IoT SIBI (ESP32)

ESP32 **tidak menjalankan inferensi**. Laptop (aplikasi web) mengekstraksi 21 landmark dan mengirimnya ke
backend (`POST /predict`). ESP32 mengambil hasilnya lewat polling dan menggetarkan motor. Sensor jarak dan
cahaya dikirim balik ke web.

```
Web (laptop+webcam) --POST /predict--> Backend (Railway/lokal) <--GET /predict/latest-- ESP32 --> motor getar
HC-SR04 + LDR --> ESP32 --> LED indikator/bantu
ESP32 --POST /iot/telemetry (tiap 3 dtk + tiap aktuasi)--> Backend --> tab "Log & Uji Modul IoT" + panel
"Panduan Modul ESP32" di tab Translator
```

## Pin (sesuai Panduan Merakit Modul IoT SIBI)

| Komponen | Pin ESP32 | Catatan |
|---|---|---|
| HC-SR04 VCC / GND | VIN (5V) / GND | |
| HC-SR04 TRIG | GPIO5 | |
| HC-SR04 ECHO | GPIO18 | **wajib** pembagi tegangan 1K/2K (ECHO 5V) |
| LDR + 10K (titik tengah) | GPIO34 | ADC1; LDR ke 3V3, 10K ke GND |
| LED bantu + 220 Ω | GPIO25 | menyala otomatis bila lux < 150 |
| LED indikator + 220 Ω | GPIO26 | tetap = jarak 20–60 cm, berkedip = di luar rentang |
| Motor getar IN | GPIO23 | VCC ke 5V; elco 470 µF di rel 5V |

Tidak ada speaker/DFPlayer (tidak ada di Tabel 4.17). Pin diatur di `include/config.h`.

## Pola getar

| Pola | Kondisi | Getar |
|---|---|---|
| 1 | confidence ≥ 70% | 1× 150 ms |
| 2 | confidence < 70% | 1× 600 ms (ulangi gestur) |
| 3 | WiFi putus / HTTP bukan 200 / JSON rusak | 3× 100 ms, jeda 100 ms (sekali per gangguan) |

Hasil yang sudah ada saat ESP32 boot tidak memicu getar, dan server mengabaikan hasil yang lebih tua dari
`RESULT_MAX_AGE_S` detik.

## Cara memakai

1. `cp include/config.example.h include/config.h` (file `config.h` tidak masuk git), lalu isi:
   - `WIFI_SSID`, `WIFI_PASSWORD` (hanya 2,4 GHz)
   - `API_BASE_URL`: URL Railway (`https://...`) atau `http://<IP-LAN-LAPTOP>:8000`
   - `MOTOR_HIGH_AKTIF` sesuai modul motor, dan tabel kalibrasi `LUX_CAL_*` hasil ukur Anda
2. Mode lokal: jalankan backend dengan `uvicorn app.main:app --host 0.0.0.0 --port 8000` dan izinkan port 8000
   di firewall Windows.
3. Build dan upload: `pio run -t upload` (atau PlatformIO IDE). Tahan tombol BOOT bila muncul "Connecting...".
4. Serial Monitor 115200. Kolom CSV tiap polling:
   `t0,t1,t2,t3,http,jarak_cm,lux,id,label,conf_pct,rssi`
   - `t2-t1` = waktu jaringan, `t3-t2` = pengolahan hingga aktuasi, `t3-t0` = total siklus.
   - Salin ke spreadsheet untuk Tabel 4.13, 4.14, 4.19, 4.20, dan RSSI untuk Tabel 4.23.
5. Buka web, tab Translator: panel "Panduan Modul ESP32" menampilkan ONLINE dan jarak/lux nyata.

## Catatan

- HTTPS memakai `setInsecure()` (tanpa verifikasi sertifikat): cukup untuk purwarupa, sebutkan di skripsi.
- Nilai lux dari LDR hanya perkiraan; kalibrasi dengan aplikasi lux meter dan tulis sebagai keterbatasan.
- `/predict/latest` bersifat global (bukan per sesi). Gunakan satu pengguna web saat uji agar tidak tercampur.
