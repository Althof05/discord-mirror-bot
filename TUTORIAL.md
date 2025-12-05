📘 TUTORIAL — Discord Mirror Bot

Bot Discord yang dirancang untuk menyalin (mirror) pesan antar-channel secara otomatis menggunakan webhook. Bot ini stabil, scalable, dan mendukung berbagai fitur lanjutan seperti pemetaan role, pemetaan channel, disguise mode, multi-token, dan sistem antrian persisten.

🚀 1. Persiapan Awal
Kebutuhan Sistem

Node.js minimal versi 16.11.0

Koneksi internet stabil

Akun Discord dengan hak akses admin untuk membuat bot & webhook

2. Membuat Bot Discord

Buka: https://discord.com/developers/applications

Klik New Application

Masukkan nama bot → Create

Masuk menu Bot

Klik Reset Token untuk mendapatkan token (simpen ke .env, jangan pernah publish!)

Aktifkan hal berikut:

MESSAGE CONTENT INTENT

SERVER MEMBERS INTENT (untuk pemetaan role)

Tambahkan bot ke server menggunakan menu OAuth2 → URL Generator
Checklist:

bot

Izin minimal:

Read Messages / View Channels

Read Message History

Add Reactions

Send Messages

Manage Webhooks (jika perlu)

🧪 3. Mengambil Data yang Dibutuhkan
A. ID Channel

Buka Discord

Settings → Advanced → aktifkan Developer Mode

Klik kanan channel → Copy ID

B. ID Server (Guild)

Klik kanan ikon server → Copy ID

C. Webhook URL

Masuk Channel → Settings

Integrations → Webhooks

Create Webhook → Copy URL

🛠️ 4. Instalasi Bot
A. Clone Repository
git clone https://github.com/Althof05/discord-mirror-bot.git
cd discord-mirror-bot

B. Install Dependencies
npm install

C. Siapkan File .env

Salin template:

cp .env.example .env


Isi .env sesuai kebutuhan (lihat penjelasan di bawah).

⚙️ 5. Penjelasan Konfigurasi .env

⚠️ Jangan pernah upload file .env).
File ini berisi token dan data rahasia.

Berikut penjelasan variabel-variabel penting:

Token Bot

DISCORD_TOKEN_1 → token bot utama

DISCORD_TOKEN_2 → opsional, untuk load balancing

Blokir User Tertentu

BLOCKED_USERS=ID1,ID2,ID3

Jika diisi, pesan dari user tersebut tidak akan di-mirror.

Izin Mirror Pesan Bot

ALLOW_BOT_MESSAGES=true/false

Jika true, pesan bot lain ikut di-mirror.

Pemetaan Role (Opsional)

ENABLE_ROLE_MAPPING=true

ROLE_MAPPING=id_guild_sumber:id_guild_target

Bot akan mencocokkan role berdasarkan nama.

Pemetaan Channel (Opsional)

MIRROR_TARGET_CATEGORY_ID=id_kategori_target

Bot akan mencari channel dengan nama sama di kategori target.

Konfigurasi Mirror Channel

Format:

ID_CHANNEL_SUMBER=URL_WEBHOOK|DISGUISE_MODE|TOKEN_INDEX


Contoh:

Mirror dasar:

123456789012345678=https://webhook.url|false|0


Mirror dengan penyamaran pembuat:

987654321012345678=https://webhook.url|true|0

▶️ 6. Menjalankan Bot
Mode Development
npm run dev

Mode Production
npm start

Menggunakan PM2 (Direkomendasikan untuk server/VPS)

Install PM2:

npm install -g pm2


Jalankan bot:

pm2 start ecosystem.config.js


Perintah umum PM2:

pm2 logs discord-mirror-bot
pm2 restart discord-mirror-bot
pm2 stop discord-mirror-bot
pm2 monit

📂 7. Struktur Data

Bot menyimpan data di folder data/:

File	Fungsi
pending_queue.json	Pesan yang menunggu diproses
failed_messages.json	Pesan gagal setelah beberapa kali retry
message_map.json	Pemetaan ID pesan sumber → target
permanent_failures.log	Log pesan gagal permanen

Folder ini jangan dihapus kalau ingin bot tetap melanjutkan mirror setelah restart.

🩺 8. Troubleshooting
Bot tidak jalan

Token salah → cek .env

Intents belum aktif di Developer Portal

Permission bot kurang

Pesan tidak di-mirror

Cek konfigurasi channel di .env

Webhook salah / expired

Rate limit (cari log “429”)

Delay tinggi

Gunakan dua token (DISCORD_TOKEN_2)

Pindahkan ke VPS yang lebih cepat

Kurangi channel per token

Role/channel mention tidak bekerja

Aktifkan fitur:

ENABLE_ROLE_MAPPING=true
MIRROR_TARGET_CATEGORY_ID=id_kategori


Pastikan nama role sama persis

📈 9. Tips Performa

Untuk server besar / traffic tinggi:

Gunakan beberapa token bot

Jalankan di PM2 dengan auto-restart

Monitor queue di logs

Minimalkan disguise mode (lebih cepat)

📄 10. Lisensi

Proyek ini menggunakan MIT License.

🤝 11. Kontribusi

Kontribusi sangat diterima:

Fork repository

Buat branch baru

Commit perubahan

Buat Pull Request

❤️ 12. Dukungan

Jika mengalami kendala:

Buka issue di GitHub

Sertakan logs atau langkah untuk mereproduksi masalah