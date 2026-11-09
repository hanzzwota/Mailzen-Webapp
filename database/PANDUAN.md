# MailZen — Panduan Konfigurasi & Deploy

## Struktur file (folder `public/`)
| File | Fungsi |
|---|---|
| `login.html` | Login, daftar, overlay verifikasi OTP email, lupa/atur ulang kata sandi |
| `app.html` | SPA user: dashboard, stor, riwayat (+detail), saldo & penarikan, profil (`#/dashboard`, `#/setor`, `#/riwayat`, `#/saldo`, `#/profil`) |
| `admin.html` | Panel admin terpisah (overview, setoran, penarikan, user, pengaturan) |
| `supabase-config.js` | URL + publishable key Supabase, request handler terpusat, toast, helper |
| `user-api.js` | State & aksi user (RPC `submit_emails`, `request_withdrawal`, profil, realtime, polling 15 dtk) |
| `admin-api.js` | Logic admin (pola admin-api.js TACHI: dedupe, refresh tanpa tumpukan, optimistic toggle, bulk) |
| `assets/js/app.js`, `admin-ui.js`, `login.js` | Rendering & interaksi tiap halaman |
| `assets/css/*` | CSS asli MailZen (Obsidian Dark), di-scope per view |
| `vercel.json` | Rewrite `/` → `/login.html` + header keamanan |
| `database/schema.sql` | Tabel, index, constraint, RLS, fungsi RPC, trigger, realtime, storage policy |

Tidak ada Edge Function yang dibutuhkan: semua operasi istimewa (approve, refund, koreksi saldo,
hapus akun) berjalan sebagai fungsi `SECURITY DEFINER` di database yang selalu memanggil
`assert_admin()` terlebih dahulu. Service role key **tidak pernah** dipakai di frontend.

## 1. Menyiapkan Supabase (bila memakai project Supabase sendiri)
1. Buat project, buka SQL Editor, jalankan seluruh `database/schema.sql`. Jika project sudah memakai schema lama, jalankan berurutan `database/20261109_fix_admin_add_gmail_stock_rpc.sql`, `database/20261109_fix_gmail_generation_and_password_setting.sql`, lalu `database/20261109_release_generated_gmail.sql` untuk memulihkan RPC stok/generate Gmail, penyimpanan Password Wajib, dan pengembalian Gmail yang dihapus user.
2. Storage → buat bucket **privat** `avatars` (limit 2 MB). Policy-nya sudah ada di schema.
3. Authentication → Providers → Email: aktifkan, biarkan "Confirm email" menyala.
4. Authentication → URL Configuration: isi Site URL (domain Vercel) dan tambahkan Redirect URL
   `https://DOMAIN-KAMU/login.html` dan `https://DOMAIN-KAMU/login.html?mode=recovery`.
5. Ganti `SUPABASE_URL` dan `SUPABASE_ANON_KEY` di `public/supabase-config.js`.

Pada project Lovable ini, database sudah terpasang dan `supabase-config.js` sudah terisi.

## 2. Kode OTP 6 digit di email
Form MailZen menerima tepat **6 digit**; kode dibuat dan diperiksa oleh Cloud Auth, bukan frontend.
Panjang kode di layanan harus diatur oleh pemilik project: **More → Users → Auth settings → Email → Email OTP length = 6**.
Tidak ada alat agent untuk mengubah panjang kode yang dihosting.

Pada pemeriksaan terakhir belum ada domain pengirim khusus. Email autentikasi bawaan tetap
dapat mengirim link konfirmasi, tetapi pengiriman kode enam digit belum terverifikasi.
Untuk email khusus MailZen melalui API Lovable, siapkan domain milik sendiri di **More → Emails**,
lalu minta penyesuaian email konfirmasi agar menampilkan kode. Jangan memakai gmail.com sebagai
domain pengirim milik project. Jangan membuat generator OTP sendiri atau menyimpan API key di HTML.

Pengiriman email khusus Lovable perlu aplikasi server yang dipublikasikan; folder statis Vercel
tetap merupakan frontend dan tidak dapat menjalankan pengirim email server tersebut sendiri.

## 3. Membuat admin pertama
1. Daftar akun biasa lewat `login.html` dan verifikasi emailnya.
2. Jalankan SQL berikut (SQL Editor / database tool), ganti email:
```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'admin@domainkamu.com'
on conflict do nothing;
```
3. Login ulang → otomatis diarahkan ke `admin.html`.
Role hanya bisa diubah lewat database; tabel `user_roles` tidak punya policy tulis untuk user.

## 4. Deploy ke Vercel
1. Upload isi folder `public/` (berisi `vercel.json`) sebagai project baru — Framework Preset: **Other**,
   Build Command kosong, Output Directory `.` (atau root folder tersebut).
2. Tambahkan domain Vercel ke Redirect URLs auth (langkah 1.4).
3. Buka `https://DOMAIN/` → diarahkan ke `login.html`.

## 5. Aturan bisnis yang dijalankan database
- Reward = harga di `system_settings` saat pengajuan (disimpan sebagai snapshot `rate`).
- Approve hanya untuk status `pending` (row lock `FOR UPDATE` + unique index ledger → tidak bisa dobel).
- Penarikan: saldo langsung direservasi; tolak = refund otomatis sekali (unique index `withdraw_refund`).
- Satu user hanya boleh punya satu penarikan pending; email tidak bisa diajukan dua kali (kecuali ditolak).
- Limit harian dihitung per tanggal WIB; limit per pengajuan dari `batch_limit`.
- Semua perubahan saldo masuk `transactions`; semua tindakan admin masuk `admin_audit_logs`.
- Hapus akun ditolak bila user masih punya penarikan pending; riwayat keuangan disimpan (user_id → NULL).
- Reset password oleh admin = mengirim link pemulihan resmi ke email user (admin tidak pernah melihat password).

## 6. Gmail stock, Generate Gmail, dan Password Wajib
Admin mengisi stok resmi melalui menu Stok Gmail dengan satu alamat Gmail per baris. User mengambil
Gmail melalui Generate Gmail dan hanya Gmail berstatus generated milik user yang dapat disetor melalui
JALUR PW. RPC `submit_emails` memeriksa kecocokan Gmail di backend; Gmail yang tidak sama otomatis ditolak.
Password Wajib dikonfigurasi admin pada System Settings dan otomatis disinkronkan ke app user; kolom stok hanya berisi alamat Gmail.

## 7. Status pengujian pembaruan final (8 November 2026)
- Navigasi asli dashboard tersedia pada kelima tampilan; diuji pada desktop 1280 px dan ponsel 390 px.
- Upload foto, pembacaan ulang sesudah refresh, dan hapus foto berhasil.
- Panel admin menerima akun yang diberikan peran admin dari database.
- Tombol reset password diterima layanan dan memberikan feedback sukses; penerimaan email dan
  penggunaan link untuk mengganti password belum diuji.
- Dua akun QA sementara dihapus lewat detail user pada panel admin dan diperiksa ulang setelah refresh.
  Akun utama tidak dihapus; tidak ada akun demo yang tertinggal.
- Kata sandi lama yang salah ditolak. Perubahan password sukses belum diuji agar kata sandi akun utama
  tidak diubah saat emailnya masih belum terkonfirmasi.
- Akun admin yang diminta sudah didaftarkan dan diberikan peran admin. **Email belum terverifikasi**;
  pemilik harus menggunakan email konfirmasi sebelum login password normal dapat diverifikasi.
- Form OTP frontend dikunci tepat 6 digit dan diverifikasi oleh Supabase Auth; panjang OTP layanan
  tetap harus disetel ke 6 pada Auth settings project Mailzen.
- Pengujian saldo, setor, refund, role user, dan sinkronisasi settings pada versi sebelumnya telah
  dilakukan; pengujian tersebut tidak diulang seluruhnya pada pembaruan navigasi ini.
- Skill UI/UX Pro Max tidak tersedia pada upload atau skill aktif saat pembaruan; desain asli
  Obsidian tetap dipertahankan tanpa mengklaim menjalankan skill tersebut.
