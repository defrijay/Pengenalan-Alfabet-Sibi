# PROGRESS.md

## Status: SEMUA FASE SELESAI (FASE 0-A, 0, 1, 2, 3)

### Ringkasan Selesai
- **FASE 0-A:** Routing `react-router-dom` (`/` publik vs `/lab/*` lazy), `ModeProvider`/`useMode` (`sessionStorage`), toggle `Pengguna / Peneliti` + pita `MODE PENELITI`, `LAB_TOKEN` (`X-Lab-Token`), `DEVICE_TOKEN` (`X-Device-Token`), hapus simulasi & speaker/DFPlayer/mp3.
- **FASE 0:** `iot_telemetry.is_simulated` + filter default `hide_simulated=true`, migrasi Alembic `0002_bab4_experiments_schema.py` (naik/turun teruji), middleware `req_bytes`/`resp_bytes`, `POST/GET /experiments/runs`.
- **FASE 1 (RM2 — Tabel 4.8–4.10):** `/lab/output` (24 huruf nyata), `/lab/jarak` (3 pembacaan >=1 dtk, `-1` = tidak ada gema), `/lab/cahaya` (Sesuai? vs lux ponsel), `/lab/kalibrasi` (5 titik monoton -> `#define` `config.h`).
- **FASE 2 (RM3 — Tabel 4.11–4.16):** `/lab/latensi` (`t0..t3` `micros()/1000.0`), `/lab/perbandingan-jalur` (lokal E2E hanya dari ESP32), `/lab/benchmark` (5+120 tunggal, 30/100/150 konkurensi, `/diag/memory` nyata), `/lab/payload` (`/diag/echo`, JPEG 720p vs JSON), `/lab/keandalan` (S1/S2/S3, `MAINTENANCE_MODE=true` -> 503, buffer S3 maks 60, Wilson 95%).
- **FASE 3 (RM4 — Tabel 4.17–4.19):** `/lab/panduan` (3×120 foto, seed=42, MediaPipe 1× tanpa cascade, Wilson 95% + McNemar eksak 2 sisi), `/lab/ambang` (heatmap 5×4, 10 huruf, tanpa kesimpulan teks).

### Langkah Railway & Flash Firmware
1. **Migrasi DB di Railway:** jalankan `alembic upgrade head` di container backend (karena `create_all` tidak menambah kolom baru pada tabel yang sudah ada). Set env `LAB_TOKEN`, `DEVICE_TOKEN`, dan `MAINTENANCE_MODE=false` (ubah `true` saat uji S3).
2. **Flash ulang ESP32 (PlatformIO):** isi `DEVICE_TOKEN` dan `ROUTE_LABEL` (`"cloud"`/`"lokal"`) di `iot/include/config.h`, lalu compile & upload `iot/src/main.cpp`, `api_client.h/.cpp` (sudah mendukung `X-Device-Token`, `adc_raw`, `rssi_dbm`, `t0..t3` `micros()/1000.0`, dan buffer S3 maks 60).
3. **Uji yang masih butuh perangkat nyata/foto untuk menghasilkan angka:** Tabel 4.8–4.10 & Kalibrasi LDR (ESP32), Tabel 4.11–4.12 (ESP32 jalur cloud & lokal), Tabel 4.13–4.15 (benchmark & webcam di browser), Tabel 4.16 (ESP32 S1/S2/S3), Tabel 4.17–4.19 (foto subjek nyata).
