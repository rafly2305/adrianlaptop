# Petunjuk Revisi Klaim Garansi Customer — Adrian Laptop Store

## Kebijakan alur yang diterapkan

1. Customer login ke portal customer dan membuka **Garansi Saya**.
2. Laptop hanya muncul setelah transaksi pembelian berhasil dihubungkan ke akun customer.
3. Jika transaksi lama belum terhubung, customer mengirim nomor invoice, nama pembeli, dan nomor telepon. Permintaan masuk ke antrean verifikasi Customer Service.
4. Customer Service memeriksa nota dan identitas pembeli. Penghubungan akun tidak dilakukan otomatis.
5. Untuk klaim garansi, customer mengirim pengajuan secara online dan mendapat nomor klaim.
6. Customer wajib membawa laptop dan bukti pembelian langsung ke toko. Sebelum unit diserahkan, status klaim tetap **Menunggu Unit Diserahkan**.
7. Customer Service memverifikasi nota, identitas, kecocokan unit dengan transaksi, kondisi fisik, dan kelengkapan yang diserahkan.
8. Hanya jika unit sudah diterima dan semua verifikasi wajib selesai, klaim masuk antrean teknisi.
9. Teknisi mencatat diagnosis, penyebab kerusakan, dan keputusan apakah kerusakan termasuk cakupan garansi.
10. Jika tidak ditanggung, customer menerima estimasi biaya dan harus menyetujui sebelum servis berbayar dimulai.
11. Teknisi memperbarui proses perbaikan dan hasil pengujian. Customer Service menginformasikan perkembangan melalui riwayat di dashboard customer.
12. Status selesai digunakan setelah laptop siap dan sudah diserahkan kembali kepada customer.

## Urutan penerapan SQL

Pastikan database sudah menggunakan skema Adrian Laptop Store yang berjalan, termasuk tabel POS, `warranties`, `service_tickets`, dan `customer_accounts`.

Jika revisi akun customer sebelumnya belum diterapkan, jalankan terlebih dahulu:

1. `REVISI-1_status-menunggu-teknisi.sql` (jalankan sendiri).
2. `REVISI-akun-customer.sql`.

Kemudian jalankan revisi garansi ini:

3. `REVISI-3A_status-klaim-garansi.sql` **sendiri dalam satu eksekusi**. Tunggu sampai berhasil.
4. `REVISI-3B_alur-klaim-garansi.sql` setelah 3A berhasil.

Jangan jalankan `LANGKAH-1_skema.sql` ulang pada database yang sudah berisi data produksi.

## Perubahan aplikasi

- Portal customer: halaman `/customer/warranty`.
- Customer dapat mengirim permintaan penghubungan invoice.
- CS: antrean verifikasi tersedia pada `/service/purchase-links`.
- Customer dapat mengajukan klaim dari laptop yang masa garansinya aktif. Satu laptop tidak dapat memiliki dua klaim aktif sekaligus.
- User Management memiliki peran tambahan `Teknisi`, terpisah dari `Customer Service`. CS melakukan verifikasi administrasi dan penerimaan unit; teknisi melakukan diagnosis dan memperbarui proses teknis.
- Tiket klaim dimulai dengan status `menunggu_unit_diserahkan`.
- Detail tiket klaim memiliki formulir pemeriksaan awal CS, diagnosis teknisi, dan perkembangan perbaikan.
- Klaim garansi tidak dapat diubah statusnya melalui fungsi tiket umum. Alurnya memakai RPC khusus agar tahap penerimaan unit dan verifikasi tidak terlewati.
- Customer dapat melihat hasil diagnosis yang telah dipublikasikan dan menyetujui/menolak penawaran servis berbayar.

## Catatan konfigurasi dan batasan

- Garansi toko mengikuti konfigurasi standar 1 bulan yang sudah digunakan pada POS.
- Foto kerusakan belum diunggah ke Storage pada revisi ini. Kondisi fisik dicatat melalui checklist dan catatan CS; bucket Storage dan kebijakan akses file perlu disiapkan terpisah jika ingin upload foto.
- Identitas resmi diperiksa langsung oleh CS sesuai prosedur toko. Sistem tidak menyimpan foto KTP.
- Revisi ini menambahkan role `technician` agar tugas teknisi terpisah dari Customer Service. Buat akun teknisi melalui User Management dan pilih peran Teknisi. Jika belum ada teknisi, CS dapat menyimpan penerimaan unit tanpa penanggung jawab; status tetap Menunggu Teknisi.
- Ketentuan pengecualian garansi (cairan, benturan, modifikasi, dan lain-lain) harus mengikuti keputusan resmi pemilik toko. Diagnosis teknisi dicatat sebagai dasar keputusan, bukan disimpulkan otomatis dari checklist CS.

## Pengujian wajib sebelum deployment

1. Customer tanpa pembelian terhubung tidak melihat unit orang lain.
2. Permintaan invoice masuk antrean CS dan belum otomatis menampilkan garansi.
3. CS menolak invoice yang tidak cocok; customer tidak melihat unit terkait.
4. CS menyetujui invoice setelah mencocokkan nota dan identitas; laptop muncul pada Garansi Saya.
5. Garansi aktif dapat diajukan klaim.
6. Garansi berakhir tidak dapat diajukan klaim garansi.
7. Setelah klaim online, status tetap Menunggu Unit Diserahkan.
8. CS tidak dapat meneruskan klaim ke teknisi jika unit belum diterima.
9. CS tidak dapat meneruskan klaim jika nota, identitas, atau unit belum cocok.
10. Setelah semua verifikasi lengkap dan unit diterima, tiket masuk Menunggu Teknisi.
11. Diagnosis ditanggung garansi dapat dilanjutkan ke perbaikan.
12. Diagnosis tidak ditanggung memerlukan persetujuan customer sebelum servis berbayar.
13. Customer menolak penawaran; servis berbayar tidak berjalan.
14. Teknisi mencatat pengujian dan status Siap Diambil.
15. Klaim baru menjadi Selesai setelah laptop diserahkan kembali.
16. Akun customer lain tidak dapat melihat tiket, garansi, atau riwayat customer lain.
