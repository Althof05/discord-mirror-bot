# 🔄 Discord Mirror Bot

Bot Discord untuk menyalin (mirror) pesan dari satu channel ke channel lain menggunakan webhook.  
Cocok untuk:

- Mirror channel premium ke server komunitas
- Mirror channel informasi ke beberapa server sekaligus
- Setup monitoring/log channel lintas server

---

## ✅ 1. Yang Dibutuhkan

Sebelum mulai, pastikan:

- Node.js **minimal versi 16.11.0**
- Akun Discord dengan akses admin di server
- Bisa akses **Discord Developer Portal** dan bikin Webhook

---

## 🔧 2. Setup Bot Discord

1. Buka: https://discord.com/developers/applications  
2. Klik **New Application** → isi nama → Create
3. Masuk menu **Bot** di kiri
4. Klik **Reset Token** → simpan token bot (nanti dimasukkan ke `.env`)
5. Aktifkan:
   - **MESSAGE CONTENT INTENT**
   - **SERVER MEMBERS INTENT** (kalau mau pakai pemetaan role)
6. Tambahkan bot ke server:
   - Buka menu **OAuth2 → URL Generator**
   - Centang `bot`
   - Pilih permission minimal:
     - Read Messages / View Channels
     - Read Message History
     - Send Messages
     - Add Reactions

---

## 📥 3. Download & Install Project

Kalau pakai git:

```bash
git clone https://github.com/Althof05/discord-mirror-bot.git
cd discord-mirror-bot

⚙️ 4. Siapkan Konfigurasi .env

Di dalam project sudah ada file contoh: .env.example.
Kita pakai itu sebagai template.

Salin template menjadi .env:

cp .env.example .env


Buka file .env (pakai VS Code / text editor).

Isi nilai-nilai penting:

Token bot:

DISCORD_TOKEN_1 → isi dengan token bot utama kamu

DISCORD_TOKEN_2 → boleh dikosongkan kalau belum pakai multi-token

Block user (opsional):

BLOCKED_USERS → isi daftar user ID yang pesannya tidak mau di-mirror (dipisah koma)

Mirror pesan bot lain:

ALLOW_BOT_MESSAGES → true atau false

Pemetaan role (opsional):

ENABLE_ROLE_MAPPING → true kalau mau aktif

ROLE_MAPPING → isi id_guild_sumber:id_guild_target

Pemetaan channel berdasarkan kategori (opsional):

MIRROR_TARGET_CATEGORY_ID → isi ID kategori di server target

Konfigurasi channel yang di-mirror:

Format umum satu baris:

ID_CHANNEL_SUMBER=URL_WEBHOOK|MODE_PENYAMARAN|INDEX_TOKEN


Keterangan:

ID_CHANNEL_SUMBER → ID channel di server sumber

URL_WEBHOOK → webhook channel target

MODE_PENYAMARAN:

true → pakai nama & avatar pengirim asli

false → pakai nama webhook

INDEX_TOKEN:

0 → pakai DISCORD_TOKEN_1

1 → pakai DISCORD_TOKEN_2

Contoh (konsep, jangan di-copy mentah):

Mirror channel A ke channel B dengan disguise mode ON dan pakai token pertama
123456789012345678=https://webhook.target/xxx|true|0

⚠️ PENTING:

Jangan pernah upload file .env ke GitHub.

.env hanya untuk di server / komputer kamu sendiri.

▶️ 5. Menjalankan Bot
Mode Development (cek dulu jalan atau tidak)
npm run dev


Kalau berhasil:

Bot akan online di Discord

Kalau ada pesan di channel sumber yang sudah kamu atur di .env, harusnya langsung di-mirror ke channel target

Kalau ada error, lihat log di terminal.

Mode Production (tanpa PM2)
npm start


Ini menjalankan bot seperti biasa. Tapi kalau terminal ditutup, bot mati.

Mode Production Pakai PM2 (Direkomendasikan)

Install PM2 (sekali saja):

npm install -g pm2


Jalankan bot pakai PM2:

pm2 start ecosystem.config.js


Beberapa perintah penting PM2:

pm2 logs discord-mirror-bot    # lihat log
pm2 restart discord-mirror-bot # restart bot
pm2 stop discord-mirror-bot    # stop bot
pm2 monit                      # monitoring


PM2 akan:

Menjaga bot tetap jalan di background

Auto-restart kalau crash

Bisa auto-start saat server reboot (kalau di-setup)

🧪 6. Checklist Setelah Setup

Kalau bot sudah jalan tapi mirror belum muncul, cek ini:

✅ Token benar di .env

✅ Bot sudah join server sumber dan server target (kalau perlu)

✅ Webhook valid dan aktif

✅ ID channel sumber benar

✅ Format konfigurasi channel di .env benar (ID=WEBHOOK|MODE|INDEX)

✅ Izin bot cukup untuk baca pesan di channel sumber

🩺 7. Troubleshooting Singkat

Q: Bot online tapi gak mirror pesan?
✅ Cek:

Apakah channel sumber sudah dimasukkan ke .env

Apakah webhook benar dan tidak dihapus

Apakah pesan yang dikirim bukan dari user yang masuk BLOCKED_USERS

Q: Pesan delay / lambat?
✅ Saran:

Kurangi jumlah channel per bot

Tambahkan DISCORD_TOKEN_2 dan bagi beban

Jalankan di VPS / server yang lebih stabil

Q: Bot mati tiba-tiba?
✅ Cek:

Jalankan via PM2 untuk auto-restart

Lihat log error di terminal atau pm2 logs

📂 8. Struktur Proyek (Singkat)
miror.js              # File utama bot
ecosystem.config.js   # Config untuk PM2
.env.example          # Template konfigurasi environment
data/                 # Data antrian & mapping pesan
README.md             # Dokumen utama (file ini)
TUTORIAL.md           # Tutorial lebih panjang dan detail

🤝 Kontribusi

Kalau mau improve:

Fork repo

Buat branch baru

Lakukan perubahan

Buat Pull Request

📄 Lisensi

Proyek ini dirilis di bawah MIT License.