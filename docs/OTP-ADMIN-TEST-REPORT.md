# MailZen OTP & Admin Smoke Test

Tanggal pengujian: 2026-11-09

## Hasil

- Login admin dengan email `hanzzwota@gmail.com`: berhasil.
- Session Supabase dan role admin: berhasil.
- Dashboard admin memuat data real dari database: berhasil.
- Navigasi Setoran Email, Penarikan, Data User, dan System Settings: berhasil.
- Logout: berhasil.
- Membuka `admin.html` setelah logout: ditolak dan diarahkan ke `login.html`.
- Register memakai alamat alias Gmail uji: berhasil mencapai proses OTP.
- Email OTP dikirim dan overlay OTP 6 digit muncul: berhasil.
- Kode dengan panjang 5 digit: ditolak oleh validasi form.
- Token 6 digit palsu: ditolak oleh Supabase Auth dengan pesan token invalid/expired.
- Resend sebelum cooldown selesai: ditolak oleh rate limit Supabase.
- Resend setelah cooldown: berhasil dan cooldown 60 detik dimulai ulang.

## Batas pengujian

Verifikasi positif dengan kode OTP asli tidak diselesaikan karena kode dikirim ke inbox Gmail pemilik alamat uji dan tidak tersedia di lingkungan pengujian. Tidak ada password atau token yang disimpan dalam repository.

## Catatan konfigurasi

Smoke test di atas menggunakan project Supabase yang saat ini dikonfigurasi oleh repository `Mailzen-Webapp`. Project `ryuu` berbeda dan belum memiliki user Auth/RPC yang dibutuhkan repository ini.
