# SPEC Bab 4: SIBI Translation (S-GCN, edge-cloud)

## CARA KERJA (hemat token)
- Kerjakan HANYA fase yang diminta, lalu berhenti. Baca bagian UMUM + fase itu saja.
- Cari dengan grep dulu; baca hanya file/bagian terkait. Lewati node_modules, dist, .pio, dataset, model.
- Edit sebagian, jangan tulis ulang file utuh. Jangan cetak isi file atau log panjang.
- Selama kerja jalankan tes terkait saja. Di akhir fase sekali: `pytest -q`, `npx tsc -b`, `npx vite build`.
- JANGAN compile atau flash firmware (jangan jalankan `pio`). Cukup edit kodenya; saya compile sendiri.
- Error yang sama gagal diperbaiki 3 kali: berhenti, laporkan.
- Tanya hanya bila ada konflik yang tak bisa diputuskan dari kode.
- Laporan maks 10 baris: file diubah, migrasi, perlu flash ulang?, yang belum selesai. Catat juga di PROGRESS.md.

## UMUM

### Konteks
- backend/ (FastAPI, SQLAlchemy, Alembic, Pydantic); frontend/ (React 19, TS, Tailwind, Vite); iot/ (ESP32, PlatformIO, Arduino C++); results/ (skrip, data mentah).
- API: POST /predict (21 landmark x,y,z → predicted_class, confidence, top_k, inference_ms, translation_id, server_memory_mb); GET /predict/latest?max_age_s=; POST/GET/DELETE /iot/telemetry; GET/DELETE /logs; POST /sessions/start, /end; GET /health.
- DB: sessions, model_registry, translations, feedback, iot_telemetry. Migrasi hanya 0001. Railway memakai create_all (kolom baru TIDAK otomatis): tiap perubahan skema wajib migrasi + catatan menjalankan di Railway.
- Firmware: polling /predict/latest; getar 150 ms (conf >= 0,70), 600 ms (< 0,70), 3x100 ms jeda 100 ms (error); LED indikator GPIO26, LED bantu GPIO25; HC-SR04; LDR GPIO34; tanpa speaker. Serial CSV: t0,t1,t2,t3,http,jarak_cm,lux,id,label,conf_pct,rssi.
- Frontend: Translator, CloudMonitoringView.tsx, IoTTestingView.tsx; services/api.ts (VITE_API_BASE_URL); hooks useCamera, useMediaPipeHands.
- Angka UI & ekspor: format Indonesia, 2 desimal untuk ms dan %.
- 24 huruf: A-Y tanpa J (Z juga tidak). Landmark nyata: backend/tests/sample_landmarks.json.

### Aturan keras
1. DILARANG simulasi, karangan, atau nilai default untuk hasil uji. Tak ada data → "belum ada data".
2. Tiap hasil tertelusur ke baris mentah DB dan bisa diekspor CSV.
3. Data lama jangan dihapus, tandai saja.
4. Saat pengukuran tolak telemetri berumur > 3 detik.
5. pytest untuk logika statistik dan endpoint baru.

## FASE 0-A: Struktur & akses lab
Hapus dulu kode simulasi (FASE 0 butir A) sebelum memecah file.
1. react-router-dom. Publik: "/" (Translator, tanpa tautan ke lab). Lab: /lab, /lab/{output,jarak,cahaya,kalibrasi,latensi,perbandingan-jalur,benchmark,payload,keandalan,panduan,ambang,data}. Monitoring Cloud → /lab/benchmark; Log & Uji IoT → /lab/data.
2. Toggle "Pengguna"/"Peneliti" di Header semua halaman (warna, teks, ikon beda), via ModeProvider + useMode (jangan cek token per halaman).
   - Pengguna (default tiap aplikasi dibuka): hanya Translator, tanpa menu, metrik teknis, hapus, ekspor; /lab/* redirect "/".
   - Peneliti: sidebar lab, HUD (FPS, latensi, RAM, buffer), badge ESP32, semua fitur; badge tetap "MODE PENELITI".
   - Masuk Peneliti: dialog token → GET /lab/verify (X-Lab-Token); pindah hanya bila 200. Salah: "Token tidak valid". LAB_TOKEN kosong: "Mode peneliti belum diaktifkan di server".
   - Kembali ke Pengguna: konfirmasi lalu tutup sesi eksperimen aktif (data tetap), hapus token, ke "/".
   - Mode & token hanya di sessionStorage. Mode cuma tampilan; keamanan ada di backend.
3. LabLayout (sidebar, judul, badge ESP32, pemilih sesi, ekspor CSV). Komponen bersama: pilih sesi, status ESP32, progres "n dari target", ekspor, banner "data belum lengkap". Jangan salin gaya antar halaman.
4. Pecah IoTTestingView.tsx (>1000 baris) dan CloudMonitoringView.tsx: satu file per halaman di frontend/src/pages/lab/; hapus kode mati.
5. VITE_LAB_MODE != "true": /lab/* 404 dan kode lab tak dimuat (React.lazy). Bukan keamanan.
6. Backend:
   - env LAB_TOKEN, header X-Lab-Token untuk: /experiments/* (POST, PATCH, DELETE), /diag/*, DELETE /logs, DELETE /iot/telemetry. Salah/tanpa: 401; LAB_TOKEN kosong: 403. GET ringkasan boleh ikut dilindungi.
   - env DEVICE_TOKEN, header X-Device-Token untuk POST /iot/telemetry dan POST /iot/reliability-events. Firmware baca dari iot/include/config.h, kirim di tiap POST.
   - Publik: /predict, /predict/latest, /health, /sessions/*.
   - Tambah .env.example; tak ada token di kode/repo.
7. Halaman publik tak pernah membuat baris eksperimen/run_id; tiap baris eksperimen wajib run_id dari lab.
8. Tes: rute publik tak memuat modul lab; 401/403; DEVICE_TOKEN benar diterima; /predict publik; /lab/verify 200 hanya token benar; default Pengguna; token salah tak berpindah; kembali menghapus token; /lab/* redirect.
9. Laporkan: DELETE /logs dan DELETE /iot/telemetry sebelumnya terbuka tanpa autentikasi, kini ditutup.

## FASE 0: Fondasi
A. IoTTestingView.tsx: hapus karangan di handleRunIoTTestSuite & handleTestSingleLetter (wifiMs, actMs, Math.random, sensorScenarios, "Suara X (000N.mp3)") serta semua "speaker/DFPlayer/mp3" di UI, tipe, ekspor. "ESP32: STANDBY / SIMULATOR" → "ESP32: OFFLINE".
B. iot_telemetry.is_simulated (default false); true untuk device_id berawalan "ESP32-SIBI-S" (id 46-74). Filter "sembunyikan data simulasi" aktif default.
C. Migrasi 0002 (satu file); perbarui models.py, schemas.py, routes:
   - iot_telemetry: is_simulated; adc_raw int; rssi_dbm int; t0_ms,t1_ms,t2_ms,t3_ms double; route varchar(16) cloud|lokal; run_id uuid null.
   - translations (nullable): inference_ms float (disimpan /predict), req_bytes int, resp_bytes int (middleware ringan).
   - experiment_runs: id uuid, kind (output,jarak,cahaya,latensi,keandalan,payload,panduan,ambang), label, subject, notes, started_at, ended_at.
   - experiment_samples: id, run_id FK, seq, payload JSONB, created_at.
   - benchmark_runs: id, route, n, mean_e2e_ms, p50_ms, p95_ms, mean_infer_ms, p5_infer_ms, p95_infer_ms, source (script|esp32|browser), raw_csv_path, created_at.
   - reliability_events: id, run_id, scenario (S1,S2,S3), seq, outcome (ok,timeout,http_error,json_error,wifi_down), http_code, rssi_dbm, error_pattern_played bool, ready_after_ms, created_at.
   - panduan_samples: id, run_id, condition (tanpa,layar,iot,ambang), letter, rep, lux_ref, distance_sensor_cm, distance_ref_cm, lux_level, detected, predicted, confidence, translation_id, created_at. Unik parsial: (run_id,condition,letter,rep) bila condition != 'ambang'; (run_id,distance_ref_cm,lux_level,letter,rep) bila 'ambang'.
   - POST /experiments/runs.
D. Tes: migrasi naik/turun, field baru opsional, baris lama terbaca.

## FASE 1: IoT (Tabel 4.8-4.10)
1. 4.8 "Uji Output" (24 huruf, ESP32 nyata): pilih huruf urut → webcam kirim prediksi → ESP32 polling lalu POST telemetri (translation_id, predicted_letter, confidence, vibration_pattern, run_id). PATCH /experiments/runs/{id}/target {letter, translation_id}. Sesuai bila pola DILAPORKAN = harapan (Pendek >= 0,70; Panjang < 0,70). Tanpa laporan 5 dtk: "Tidak ada laporan perangkat". Kolom: No, Huruf Uji, Prediksi, Confidence %, Pola Getar, Sesuai?; "x dari 24"; ulangi per huruf (simpan semua, tandai yang dipakai); CSV. Mulai nonaktif bila ESP32 offline.
2. 4.9 Jarak: input aktual 15,25,35,50,75 cm; "Ambil 3 pembacaan" → POST /experiments/runs/{id}/sample, 3x berjarak >= 1 dtk dari heartbeat yang lebih baru dari klik. Hitung rerata, galat cm & %, status rentang 20-60 cm, LED indikator versi LAPORAN ESP32, galat rata-rata + min-max. -1 = tak ada gema (bukan 0).
3. 4.10 Cahaya + kalibrasi:
   - Firmware (main.cpp, api_client.cpp): heartbeat berisi adc_raw (rata-rata 16) dan helper_led_status.
   - "Kalibrasi LDR": input lux ponsel di 5 kondisi (±28,120,150,250,460), "Ambil ADC"; hasil calAdc[]/calLux[] urut ADC naik; tampilkan #define LUX_CAL_ADC_LIST, LUX_CAL_LUX_LIST untuk config.h. Tolak bila tidak monoton.
   - Tabel (terang, redup, gelap): Kondisi, Lux Terbaca, Ambang <150, LED Bantu (dari ESP32), Sesuai? (terhadap lux PONSEL), selisih lux. Catatan: "lux dari LDR hanya perkiraan".
4. Tes: Sesuai di 0,70/0,699/0,701; galat; data basi; -1; monoton; interpolasi.

## FASE 2: Jaringan & cloud (Tabel 4.11-4.16)
1. 4.12 Latensi (ESP32 nyata, cloud & lokal). t0 awal polling, t1 GET dikirim, t2 respons, t3 aktuator (samakan komentar main.cpp). T_koneksi=t1-t0; T_jaringan=(t2-t1)-T_infer; T_infer=inference_ms; T_aktuasi=t3-t2; T_total=t3-t0.
   - Firmware kirim saat aktuasi: t0..t3, rssi, route (ROUTE_LABEL di config.h), translation_id; waktu pakai micros()/1000.0 tanpa delay(); hanya nilai mentah.
   - GET /experiments/latency-summary?route=&run_id=&drop_first=5: join translation_id; per komponen n, rerata, p50, p95, kontribusi % thd rerata T_total (total 100). Tolak baris tak lengkap/T_jaringan negatif, laporkan jumlahnya.
   - UI: kolom Cloud & Lokal; panel "Cara mengukur" (24x5, 5 warm-up dibuang, laptop & WiFi sama, cloud lalu lokal); CSV.
2. 4.11: results/benchmark_jalur.py POST ke /experiments/benchmark-runs. E2E "lokal" hanya dari telemetri ESP32, kalau kosong "menunggu ESP32". GET /experiments/path-comparison: Jalur, E2E rerata, Inferensi "p5 hingga p95" (dibulatkan), Biaya, Syarat Perangkat, selisih, lebih rendah/setara/lebih tinggi vs cloud. Tab dengan catatan cakupan hitungan tiap jalur.
3. 4.13-4.14 (runCloudBenchmark): tunggal 120 request berurutan (24x5) setelah 5 warm-up, landmark nyata; konkurensi 1/10/50 = 30/100/150 request; throughput=total/durasi, p50, p95, error rate (non-200 atau timeout 15 dtk). Memori idle dari GET /diag/memory sebelum benchmark (hapus rumus rss-12,5). Simpan ke benchmark_runs, label "diukur dari browser".
4. 4.15 Payload: POST /diag/echo (<= 2 MB → {received_bytes}, tak disimpan), GET /diag/ping. Throughput unggah: 1 MB x3, rerata Mbps. 24x5: frame 720p → JPEG 0,80 (canvas.toBlob) + landmark frame sama → /predict (req_bytes, resp_bytes). Tabel baris Request JSON, Respons JSON, Foto JPEG; kolom n, rerata, min, maks (byte), rasio thd JSON, estimasi kirim ms (byte x 8 / throughput). Foto tak disimpan. Teks statis privasi: koordinat tidak disimpan (sesuai models.py).
5. 4.16 Keandalan: S1 normal, S2 WiFi lemah, S3 cloud mati; 50 request per skenario.
   - Firmware: mode uji → POST /iot/reliability-events; S3 buffer maks 60, kirim saat pulih; pola error tetap main.
   - GET /experiments/reliability-summary: request, sukses, success rate + Wilson 95%, timeout, galat lain, pola sesuai x/n, siap kembali x/n.
   - env MAINTENANCE_MODE=true → /predict/latest 503.
   - Halaman: panduan per skenario (S2: RSSI hidup, target ±-82 dBm), tabel, CSV.
6. Tes: persentil, kontribusi 100%, tolak baris tak lengkap, throughput/error rate, rasio & estimasi payload, Wilson 50/50, 44/50, 0/50.

## FASE 3: Panduan (Tabel 4.17-4.19)
1. "Eksperimen Panduan": 1 subjek; kondisi tanpa/layar/iot; 24 huruf x 5 = 120 foto per kondisi; urutan acak seed tetap (di experiment_runs.notes). Latar, webcam, model sama; redup <150 lx; jarak bebas.
   - Huruf target + "Ambil foto": 1 frame, MediaPipe SEKALI tanpa cascade (jangan tiru eval_panduan.py). Ada tangan → /predict; tidak → detected=false, tanpa /predict, dihitung salah.
   - Jarak & lux dari telemetri segar; offline → null + peringatan.
   - Layar: tampilkan jarak & lux (LED mati). IoT: kedua LED aktif (tanpa kanal perintah: operator manual, catat di notes). Tanpa: tak ada petunjuk.
   - Progres n/120, CSV, hapus satu sampel (konfirmasi; tandai saja). Validasi kondisi, huruf, rep 1-5, duplikat.
2. 4.17-4.18 GET /experiments/panduan/summary:
   - Per kondisi: n, terdeteksi, detection rate %, benar e2e, akurasi e2e %, masing-masing Wilson 95% (z=1,96).
   - McNemar eksak 2 sisi, IoT vs tanpa dan IoT vs layar, pasangan (letter,rep); utama detection, pendukung e2e: n, b (IoT berhasil, lawan gagal), c, (b-c)/n poin %, p = min(1, 2 x ekor binomial kecil) ("p < 0,001"), signifikan bila < 0,05.
   - IoT vs layar: unggul/setara/di bawah; setara bila |selisih| <= 100/n poin.
   - n tak sama/pasangan tak lengkap: error jelas, tanpa hitung. UI: banner, tanpa angka sebelum 120 per kondisi; CSV.
3. 4.19 Ambang (kedua LED mati): jarak 15,25,35,50,75 cm x cahaya ±460,250,120,28 lx; 10 huruf (seed tetap); n foto per sel = [ISI SESUAI SKRIPSI]; condition='ambang'; foto seperti butir 1. Heatmap 5x4 "x/n (%)", Wilson di tooltip. GET /experiments/ambang/grid: x, n, %, CI per sel + rerata dalam rentang (20-60 cm, >=150 lx) vs luar. Tanpa kesimpulan di kode.
4. Tes: Wilson 10/10 (bawah 72,2%); McNemar b=25 c=2, b=13 c=2 (p=0,0074), b=c, b+c=0; duplikat; agregasi sel.

## PENUTUP (setelah Fase 3)
Jangan bangun Tabel 4.1-4.7, 4.20, biaya komponen. Laporan akhir: file diubah, migrasi 0002 + cara di Railway (alembic upgrade head atau SQL setara), firmware yang perlu di-flash, uji yang masih butuh ESP32/foto.
