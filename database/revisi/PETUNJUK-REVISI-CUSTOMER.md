# Petunjuk penerapan revisi akun customer

## Urutan SQL Supabase

1. Buka Supabase Dashboard → SQL Editor.
2. Jalankan isi `REVISI-1_status-menunggu-teknisi.sql` terlebih dahulu. Pastikan sukses sebelum lanjut.
3. Jalankan isi `REVISI-akun-customer.sql`.
4. Jangan jalankan ulang skema awal `LANGKAH-1_skema.sql` pada database yang sudah berisi data.

File pertama dipisah karena PostgreSQL mengharuskan nilai enum baru di-commit sebelum dapat dipakai oleh fungsi/tabel pada perintah berikutnya.

## Pengaturan Supabase Auth

1. Buka Authentication → URL Configuration.
2. Atur Site URL ke `https://adrianlaptop.vercel.app`.
3. Tambahkan Redirect URLs: `https://adrianlaptop.vercel.app/auth/callback` dan (untuk lokal) `http://localhost:3000/auth/callback`.
4. Jika ingin memakai konfirmasi email, pastikan SMTP/email provider Supabase aktif. Jika konfirmasi email dinonaktifkan, customer dapat langsung login setelah daftar.

## Environment Vercel

Tambahkan environment variable:

`NEXT_PUBLIC_SITE_URL=https://adrianlaptop.vercel.app`

Pertahankan environment variable Supabase yang sudah digunakan aplikasi. Jangan pernah menaruh `SUPABASE_SERVICE_ROLE_KEY` di variabel `NEXT_PUBLIC_`.

## Alur penggunaan

1. Customer datang dan memberikan nama serta nomor telepon yang aktif.
2. Customer Service membuat tiket seperti biasa. Nomor telepon wajib dicatat.
3. Jika teknisi belum ditentukan, sistem otomatis memberi status `Menunggu Teknisi`.
4. Customer membuka `/register`, mendaftar dengan nama, nomor telepon yang sama, email, dan password.
5. Customer login melalui `/customer/login`.
6. Pada dashboard, customer mengisi nomor tiket dan nomor telepon yang sama persis secara angka (format boleh berbeda tanda baca) untuk menghubungkan tiket.
7. Setelah berhasil, tiket tampil di dashboard. Customer dapat membuka detail untuk melihat status dan pembaruan dari Customer Service.
8. Petugas harus memilih jenis catatan `Komunikasi pelanggan` untuk pesan yang memang ingin ditampilkan ke customer. Catatan internal/tindakan dan catatan teknisi tidak ditampilkan melalui portal customer.

## Keamanan

- Akun customer tidak dibuat sebagai `profiles` dan tidak mendapatkan role karyawan.
- Customer tidak dapat mengubah status tiket.
- Customer tidak memiliki akses SELECT langsung ke tabel tiket operasional. Portal menggunakan RPC yang hanya mengembalikan kolom yang aman untuk customer.
- Pengaitan tiket memerlukan nomor tiket dan nomor telepon yang dicatat CS.
- Riwayat yang tampil pada portal dibatasi pada perubahan status dan komunikasi pelanggan.

## Catatan pengujian

Setelah SQL dan deployment:

1. Daftarkan akun customer percobaan.
2. Buat tiket dari akun karyawan dengan nomor telepon percobaan, tanpa memilih penanggung jawab.
3. Pastikan status menjadi `Menunggu Teknisi`.
4. Login customer dan hubungkan tiket memakai nomor tiket + nomor telepon.
5. Pastikan tiket muncul dan detail menampilkan riwayat status.
6. Tambahkan pembaruan melalui CS dengan jenis `Komunikasi pelanggan`; pastikan muncul di portal.
7. Pastikan catatan teknisi/internal tidak muncul di portal.
8. Uji akun customer lain untuk memastikan tidak dapat melihat tiket tersebut.
