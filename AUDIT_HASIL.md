# AUDIT_HASIL.md — Audit Kode Bab 4 terhadap PROMPT_ASLI.md

## Ringkasan Status (Setelah Langkah 2 & 3 — Verifikasi Akhir)
- **ADA:** 55 butir (9 temuan SALAH/SEBAGIAN sudah diperbaiki & terverifikasi)
- **BELUM (perlu jawaban pengguna):** 1 butir (`n` foto per sel Tabel 4.19 karakterisasi ambang)
- **SALAH:** 0 butir
- **SEBAGIAN:** 0 butir

---

## Catatan Perbaikan (Langkah 2)
1. **Hapus `Math.random()` di `frontend/src/App.tsx`:** diganti pengukuran FPS kamera nyata (`requestAnimationFrame`), RTT & RAM nyata dari `/predict`, dan buffer deterministik.
2. **Soft-delete `panduan_samples` (Pengecualian #4):** tambah kolom `is_deleted` di `models.py` & `0002_bab4_experiments_schema.py` + indeks unik parsial `AND is_deleted = false`; `DELETE /experiments/panduan/samples/{id}` hanya menandai `is_deleted=True` dan dikecualikan dari daftar & hitungan.
3. **Hapus fallback memori `128.0`:** `_get_server_memory_mb()` di `backend/app/api/routes/inference.py` mengembalikan `None` bila `psutil` tidak tersedia.
4. **Tutup sesi eksperimen saat keluar Mode Peneliti:** tambah `PATCH /experiments/runs/{run_id}/end` dan dipanggil dari `Header.tsx` setelah konfirmasi.
5. **RSSI hidup untuk S2 (Tabel 4.16):** `IoTDashboardResponse` (`latest_rssi_dbm`) → `useIoTSensors.ts` (`rssiDbm`) → ditampilkan langsung di `ReliabilityPage.tsx`.
6. **Persistensi DB Tabel 4.15 (Payload):** `POST /experiments/runs/{id}/payload-sample` & `GET /experiments/runs/{id}/payload-summary` (hanya menyimpan ukuran byte, tidak pernah menyimpan foto) terhubung ke `PayloadPage.tsx`.
7. **Persistensi DB Tabel 4.14 (Konkurensi):** `CloudBenchmarkPage.tsx` menyimpan tier `cloud-c1`, `cloud-c10`, `cloud-c50` ke `POST /experiments/benchmark-runs` (`source='browser'`, `raw_csv_path='diukur dari browser'`).
8. **Docstring bersih:** teks `speaker` / `DFPlayer Mini` dihapus dari docstring `models.py` & `inference.py`.
9. **Tes tambahan:** `test_soft_delete_panduan_and_end_run_and_payload_db` ditambahkan di `backend/tests/test_fase3_panduan.py`.

---

## Yang Masih Perlu Jawaban Pengguna
- **Tabel 4.19 (`ThresholdGridPage.tsx`):** jumlah `n` foto per sel karakterisasi ambang di naskah skripsi (saat ini memakai 10 huruf pilihan × 1 ulangan = 10 foto/sel, sesuai tes Wilson `10/10` → batas bawah `72,2%`).

## Verifikasi (Langkah 3)
- `pytest -q tests`: **30 passed** (termasuk uji migrasi Alembic `0001 -> 0002 -> 0001` di database SQLite sementara, bukan Railway).
- `npx tsc -b` & `npx vite build`: **OK** (`LabRouter` terpisah sebagai lazy chunk `84.50 kB`).
