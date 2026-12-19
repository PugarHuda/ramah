# Ramah: Desain MVP

*Fireworks Ultra-fast Buildathon. Solo, track Indie, Nexus Auto (open + closed weights), coding agent Claude Code via Nexus. Ditulis 18 Des 2026.*

## 1. Intent dan alasannya

**Masalah.** Fakta-fakta berikut sudah dicek pada 18 Des 2026. Sumbernya ada di `docs/research/2026-12-18-templates-and-facts.md`.
- Menurut WebAIM Million 2026, **95.9%** homepage punya kegagalan WCAG 2 yang terdeteksi, dengan rata-rata 56.1 error per halaman.
- European Accessibility Act berlaku sejak **28 Juni 2025**. Mikroenterprise penyedia jasa dikecualikan, jadi kita tidak boleh mengklaim semua bisnis kecil wajib mematuhinya.
- Di Amerika Serikat ada **5,114** gugatan aksesibilitas digital pada 2025 (UsableNet), dan bisnis kecil sering jadi sasarannya.

Alat yang sudah ada hanya membuat **laporan** (axe, Lighthouse, WAVE). Pemilik website kecil tetap harus mencari developer untuk memperbaikinya. Overlay widget seperti accessiBe memang "memperbaiki", tapi hanya di permukaan. Pada April 2025, FTC memerintahkan accessiBe membayar **$1 juta** karena klaim kepatuhan WCAG yang menyesatkan.

**Ramah** menutup celah itu. Ramah memindai halaman, menulis perbaikan ke **kode sumber**, lalu **membuktikan** setiap perbaikan dengan memindai ulang. Perbaikan yang tidak terbukti dibuang atau diberi tanda "perlu dicek manusia".

**Pengguna:**
- Freelancer dan agensi kecil yang merawat website klien.
- Pemilik usaha kecil yang punya website statis.

**Cara Ramah dinilai di track Indie:**

| Kriteria | Bobot | Yang menjawabnya |
|---|---|---|
| User value | 40% | Masalah hukum yang nyata, dan hasilnya berupa perbaikan, bukan daftar error |
| Technical | 30% | Loop verifikasi, penjaga perbaikan curang, agent paralel |
| Demo | 25% | Dashboard visual dengan angka yang turun di depan mata |
| Docs | 5% | JUDGE.md dan replay tanpa API key |

## 2. Goals, non-goals, anti-goals

### Goals
1. **Mode URL.** `ramah <url>` memindai satu halaman dengan axe-core lewat Playwright, menulis perbaikan secara paralel, memverifikasi tiap perbaikan, lalu menampilkan dashboard lokal dengan angka sebelum dan sesudah, pratinjau halaman yang sudah diperbaiki, dan daftar patch.
2. **Mode repo.** `ramah --repo <path-atau-github-url>` bekerja untuk **situs HTML statis**. Ramah menyajikan folder itu secara lokal, memindai setiap file `.html`, mengedit file sumbernya, memverifikasi dengan menyajikan dan memindai ulang, lalu membuka **PR sungguhan** lewat `gh`.
3. **Verifikasi per perbaikan.** Sebuah perbaikan hanya diterima kalau:
   - pelanggaran untuk aturan dan node itu hilang,
   - tidak ada pelanggaran baru di halaman,
   - lolos penjaga anti-curang (§5.4).
   Kalau gagal, agent mendapat umpan balik dan boleh mencoba lagi maksimal 2 kali. Setelah itu perbaikan ditandai "needs human".
4. **Struk model Nexus.** Setiap perbaikan menampilkan model yang benar-benar melayaninya, diambil dari field `model` di respons `accounts/fireworks/routers/auto`.
5. **Replay tanpa key.** Setiap run menyimpan `run.json`. Halaman statis online memutar ulang run itu, jadi juri bisa melihat hasilnya tanpa API key.
6. **Angka terukur.** Test set berisi sekitar 5 halaman. Untuk tiap halaman dicatat: jumlah node bermasalah sebelum dan sesudah, persentase yang otomatis diperbaiki, persentase yang ditolak verifier, persentase yang "needs human", dan waktu per halaman. Hasilnya masuk ke README.

### Non-goals (MVP)
- Sertifikasi atau klaim "WCAG compliant".
- Kriteria yang hanya bisa diuji manual: alur screen reader, keyboard trap kompleks, kualitas bahasa.
- Memetakan perbaikan ke source React, JSX, atau framework lain. Ini bonus kalau waktunya sisa.
- Pemindaian live yang di-host. Pemindaian live hanya berjalan lokal.
- Crawling multi-halaman di mode URL, karena satu run memindai satu halaman. Mode repo sudah memindai semua file HTML.
- Halaman yang butuh login.

### Anti-goals (Ramah gagal kalau ini terjadi, walaupun secara teknis jalan)
- **Membungkam axe tanpa menolong manusia.** Contohnya `aria-hidden` pada konten, menghapus elemen, `alt=""` pada gambar yang bermakna, atau `role="presentation"` sebagai akal-akalan. Inilah alasan penjaga anti-curang ada.
- **Terlihat seperti overlay.** Perbaikan harus masuk ke source atau patch, tidak boleh berupa script yang disuntikkan saat runtime.
- **Angka palsu atau dibesar-besarkan.** Hasil terukur dan perkiraan harus dipisah. Fabrikasi berarti diskualifikasi.
- **Video dengan suara AI.** Ini juga berarti diskualifikasi.

## 3. Constraints

- **Deadline: Senin 21 Des 04:59 UTC (11:59 WIB).** Targetnya submit sekitar pukul 08:00 WIB supaya ada buffer.
- Dikerjakan sendiri, dengan sisa waktu kira-kira 2,5 hari.
- **Repo baru dan publik**, dengan commit pertama tidak lebih awal dari tanggal mulai kerja. Penggunaan AI (Claude Code via Nexus) wajib diungkapkan di baris pertama README.
- **Seluruh coding dilakukan lewat `nexus claude --model auto`**, supaya usage tercatat. Belum ada kode yang ditulis sebelum Nexus aktif.
- Mesin dev Windows 11. Jalankan Nexus lewat Git Bash, dengan Node 22+.
- Panggilan LLM di dalam produk lewat Fireworks API, yang kompatibel dengan OpenAI. Detailnya:
  - Base URL: `https://api.fireworks.ai/inference/v1`.
  - Model default: `accounts/fireworks/routers/auto`.
  - API key dibaca dari env `FIREWORKS_API_KEY`.
  - **Jangan bergantung pada tool calling.** Sejak 17 Des ada bug args kosong di `deepseek-v4p1-flash-1017`. Agent mengembalikan JSON polos, lalu kita parse dan validasi.
- Untuk submission dibutuhkan:
  - deskripsi maksimal 180 karakter,
  - video dengan suara manusia yang menyebut "My favorite feature about Fireworks Nexus is…",
  - 2 screenshot Nexus (Usage, lalu Savings) yang sudah di-redact,
  - salinan rilis yang diberi tag git.

## 4. Approaches yang dipertimbangkan

| # | Pendekatan | Kelebihan | Kekurangan |
|---|---|---|---|
| 1 | Hanya CLI dengan laporan HTML | Paling cepat dibuat | Demo terminal lemah. Pemilik usaha tidak memakai CLI, sehingga merugikan di bobot 40% dan 25% |
| 2 | Web app penuh di Vercel dengan pemindaian live | Demo terbaik | Butuh Chromium di serverless (Browserless atau Fly) dan OAuth GitHub. Terlalu berisiko untuk solo 2,5 hari |
| **3** | **Core + CLI + dashboard lokal + replay statis online** | Demo visual, satu codebase, tanpa server Chromium | Pemindaian live hanya lokal. Ditutup dengan replay dan video |

**Dipilih: 3 (oleh user).** Untuk sumber input, user memilih **hybrid**: URL untuk audit dan pratinjau, repo HTML statis untuk PR sungguhan.

## 5. Desain

### 5.1 Stack (keputusan saya)
- TypeScript di Node 22, dengan **dependensi seminimal mungkin**:
  - `playwright` (Chromium),
  - `axe-core`,
  - `openai` SDK yang diarahkan ke base URL Fireworks.
- Dashboard berupa satu file HTML dengan JS vanilla, tanpa framework. Disajikan oleh `node:http` milik CLI, dan progres dialirkan lewat Server-Sent Events.
- Halaman replay memakai file HTML yang **sama** dengan dashboard. Bedanya hanya sumber datanya: `run.json`, bukan SSE. Halaman ini di-host di GitHub Pages.
- PR dibuat lewat CLI `gh`, yang sudah dipakai user, sehingga tidak perlu OAuth.

### 5.2 Alur mode URL
1. **Scan.** Playwright membuka URL, menyuntikkan axe-core, lalu menjalankan `axe.run()`. Hasilnya disimpan sebagai *baseline*: daftar pelanggaran per aturan dan per node, lengkap dengan `target` selector, `html`, `failureSummary`, `impact`, dan `helpUrl`.
2. **Kelompokkan.** Pelanggaran dipecah menjadi job per node. Supaya biaya tetap wajar, node dengan aturan yang sama dan HTML yang identik dikelompokkan jadi satu job.
3. **Fix, secara paralel** dengan concurrency sekitar 4–6 (angka pastinya diserahkan ke builder).
   - Agent menerima:
     - aturan dan deskripsinya,
     - `outerHTML` node,
     - potongan konteks sekitar node (parent plus teks di dekatnya),
     - `failureSummary`.
   - Agent mengembalikan JSON:
     ```json
     { "replacement_html": "...", "explanation": "...", "confidence": "high|low", "needs_human_reason": null }
     ```
4. **Verifikasi per perbaikan**, masing-masing di browser context terpisah yang berjalan paralel. Urutannya:
   - Muat halaman.
   - Ganti `outerHTML` node dengan `replacement_html`.
   - Jalankan axe penuh.
   - Cek tiga syarat di Goal 3.
   - Kalau gagal, alasannya dikirim kembali ke agent untuk dicoba lagi.
5. **Gabungkan.** Semua perbaikan yang diterima diterapkan bersama, lalu dipindai sekali lagi untuk mendapat angka *after* yang final.
   - Kalau penggabungan memunculkan pelanggaran baru, cari perbaikan penyebabnya secara bisect dan keluarkan.
   - Hasil: `page.content()` untuk pratinjau, plus daftar patch berisi potongan HTML sebelum dan sesudah.
6. **Laporan.** Pelanggaran yang tidak bisa diperbaiki otomatis masuk daftar "needs human", lengkap dengan alasannya.

### 5.3 Alur mode repo (khusus HTML statis)
1. Clone repo (atau pakai path lokal), lalu sajikan foldernya dengan server statis `node:http` di port lokal.
2. Pindai setiap file `.html` seperti di mode URL.
3. Untuk tiap pelanggaran, agent menerima **isi file sumber** di sekitar node dan mengembalikan edit **search/replace**. Ketentuannya:
   - `search` harus muncul tepat sekali di file.
   - Edit diterapkan ke salinan kerja.
   - Verifikasi dilakukan dengan menyajikan ulang dan memindai halaman itu.
4. **Kontras di mode repo (keputusan saya).** Edit boleh menyentuh file `.html` dan juga `.css`. Urutannya:
   - Perbaikan selain kontras diverifikasi paralel per halaman, seperti di mode URL.
   - Setelah itu, perbaikan `color-contrast` dikerjakan di **fase serial terpisah**. Setiap edit CSS diverifikasi dengan memindai ulang **semua** halaman, karena satu aturan CSS bisa memengaruhi banyak halaman.
   - Kalau selektor CSS penyebab masalah tidak bisa ditemukan, Ramah memakai cadangan berupa `style` inline di elemen HTML, diberi label "inline fallback".
5. Semua edit yang lolos di-commit ke branch lokal `ramah/fixes-<tanggal>`, dan Ramah menulis `ramah.patch`.
   - **PR hanya dibuat dengan flag `--pr`.** Syaratnya user punya hak push ke repo itu, dan `gh` yang mengeceknya. Kalau tidak punya hak push, Ramah keluar dengan pesan yang jelas: "fork dulu, atau pakai ramah.patch". Ramah tidak pernah mem-fork repo secara otomatis atau membuka PR ke repo orang lain (keputusan saya).
   - Body PR memuat tabel sebelum/sesudah, daftar perubahan per aturan, daftar "needs human", dan model yang dipakai.
   - Repo demo: fork template milik user sendiri.

### 5.4 Penjaga anti-curang (deterministik)
Sebuah perbaikan **ditolak** kalau:
- elemen target hilang, atau jumlah elemen interaktif di halaman berkurang;
- teks yang terlihat atau accessible name dari konten bermakna berubah, kecuali aturannya memang menuntut perubahan itu;
- ada `aria-hidden="true"` baru pada elemen yang berisi teks atau bisa difokus;
- `alt=""` diberikan pada gambar yang bukan dekoratif. Contoh bukan dekoratif: gambar di dalam link atau tombol, atau gambar tanpa teks pengganti di sekitarnya. Kasus seperti ini wajib ditandai "needs human";
- ada `role="presentation"` atau `role="none"` baru pada elemen yang punya konten.

Penolakan beserta alasannya **ditampilkan di dashboard**. Ini momen teknis paling kuat untuk video.

### 5.5 Kasus yang butuh penilaian manusia
- **`image-alt`.** Agent menulis alt dari konteks: nama file, caption, dan teks di sekitar gambar. Model vision opsional kalau router menyediakannya, dan keputusannya diserahkan ke builder. Hasil selalu diberi label "review suggested".
- **`color-contrast`.** Ramah mengusulkan warna terdekat yang lolos 4.5:1 (atau 3:1 untuk teks besar), dihitung **secara deterministik**, bukan oleh LLM. Patch selalu diberi label "brand color changed: review".

### 5.6 Dashboard (lokal dan replay memakai tampilan yang sama)
```
┌ Ramah ─ https://demo-site.example ─────────────── [run.json] ┐
│  Violating nodes   48 ──► 7     fixed 41 (6 to review)       │
│  critical 9→0  serious 21→3  moderate 18→4   needs human 7   │
│  rejected attempts 4 (all shown below)                       │
├──────────────────────────────────────────────────────────────┤
│ ● image-alt      img.hero        ✓ fixed   kimi-k3     1.8s  │
│ ● label          #email          ✓ fixed   glm-5p3     0.9s  │
│ ● button-name    .nav-toggle     ✗ rejected: aria-hidden on  │
│                                    focusable → retry ✓       │
│ ● color-contrast .btn-primary    ⚠ review: brand color       │
├──────────────────────────────────────────────────────────────┤
│  [ Before ]  [ After ]  [ Diff ]        ← side-by-side iframe │
└──────────────────────────────────────────────────────────────┘
```
Setiap baris bisa dibuka untuk melihat potongan HTML sebelum dan sesudah, penjelasan agent, dan percobaan yang ditolak.

**Definisi angka (keputusan saya).** Definisi ini berlaku sama di dashboard, `run.json`, README, dan body PR. Semua angka dihitung per **node**, bukan per job.

- **before**: jumlah node yang melanggar di scan baseline.
- **after**: jumlah node yang melanggar di **scan gabungan final**, bukan hasil penjumlahan per perbaikan. Selalu berlaku `before = fixed + remaining`.
- **fixed**: node yang melanggar di baseline dan sudah bersih di scan final.
  - Subhitungan **to review**: perbaikan `image-alt` dan `color-contrast`. Keduanya tetap masuk ke fixed, tapi labelnya selalu terlihat.
- **needs human**: node yang masih tersisa. Masing-masing disertai alasan, misalnya "semua percobaan ditolak" atau "agent menyatakan butuh manusia".
- **rejected attempts**: jumlah *percobaan* yang ditolak verifier atau penjaga. Angka ini ditampilkan terpisah sebagai bukti bahwa loop verifikasi bekerja, dan **tidak** termasuk dalam persamaan di atas.
- **new violations**: node yang tidak ada di baseline tapi muncul di scan final. Targetnya 0. Kalau angkanya lebih dari 0, tetap ditampilkan.

### 5.7 Situs demo dan test set
- **Situs demo utama:** template HTML open-source yang realistis (landing page bisnis kecil), dengan lisensi yang mengizinkan modifikasi dan redistribusi, misalnya CC BY atau MIT. Template ini di-fork ke akun user. **Jangan** membuat situs yang sengaja dirusak sendiri, karena juri akan menganggapnya rekayasa.
- **Test set:** sekitar 5 halaman, terdiri dari 2–3 template open-source plus 2 situs publik nyata yang hanya dipindai di mode URL tanpa membuka PR.
- Builder yang memilih halamannya. Syaratnya: tiap halaman punya minimal 10 pelanggaran dan memuat campuran aturan.

### 5.8 Dokumen dan submission
- **README.** Baris pertama: track Indie, Nexus Auto (open + closed), tanggal mulai, dan pengungkapan penggunaan AI. Isinya mencakup masalah, GIF, quickstart, tabel hasil terukur, Limits, dan arsitektur dalam satu diagram teks.
- **JUDGE.md, "Judge in 2 minutes":**
  1. Buka link replay.
  2. Lihat PR contoh di fork.
  3. Opsional, untuk menjalankan sendiri dengan key: `git clone` → `npm i` → `npx playwright install chromium` → `npm start -- <url>`.
  - **Ramah tidak diterbitkan ke npm (keputusan saya)**, supaya tidak menambah pekerjaan rilis.
- **Limits** (ditulis jujur):
  - axe-core hanya menangkap sebagian masalah WCAG, sekitar 30–57%.
  - Mode repo hanya untuk HTML statis.
  - Alt text dan kontras butuh review manusia.
  - Pemindaian dilakukan pada satu viewport.
- **Deskripsi ≤180 karakter (draf):** "Ramah fixes website accessibility, not just reports it: axe-core finds WCAG violations, parallel Nexus agents patch the source, every fix re-verified. For small sites facing EAA/ADA."

### 5.9 Naskah video (±2–3 menit, suara user sendiri)
1. **Masalah (20 detik):** EAA, gugatan ADA, dan 95% situs gagal. Laporan saja tidak cukup buat pemilik usaha kecil.
2. **Build (30 detik):** arsitektur, Claude Code via Nexus Auto untuk coding, dan router `auto` di dalam produk, lengkap dengan struk model.
3. **Demo live (90 detik):**
   - Jalankan `ramah` pada situs demo. Angka awalnya 48.
   - Agent mulai bekerja secara paralel.
   - Satu perbaikan curang ditolak, lalu diperbaiki di percobaan berikutnya.
   - Angka turun ke 7.
   - Tampilkan perbandingan sebelum/sesudah dan daftar "needs human".
   - Jalankan mode repo sampai PR terbuka di GitHub.
4. **Penutup (20 detik):** "My favorite feature about Fireworks Nexus is…" ditambah contoh nyata dari build (misalnya: router memilih model cepat untuk label sederhana dan model kuat untuk kontras atau struktur).

### 5.10 Urutan kerja dan apa yang dipotong kalau terlambat
- **18–19 Des (WIB):**
  - Core scan, fix, verify, dan penjaga anti-curang untuk mode URL.
  - CLI yang menulis `run.json`.
- **19–20 Des:**
  - Dashboard dengan SSE dan replay.
  - Mode repo dan PR.
  - Pengukuran test set.
- **20 Des malam sampai 21 Des pagi:**
  - README, JUDGE.md, video, screenshot Nexus.
  - Tag rilis, lalu submit.
- **Kalau terlambat, potong dari belakang:** JSX (sudah di luar scope), lalu GitHub Pages replay (diganti `run.json` plus perintah `ramah replay`), lalu mode repo. **Jangan dipotong:** loop verifikasi, penjaga anti-curang, dashboard, dan video.

## 6. Yang diserahkan ke builder
- Isi prompt agent, angka concurrency, dan jumlah percobaan ulang (default 2).
- Cara pengelompokan node, dan algoritma pencarian warna kontras terdekat.
- Gaya visual dashboard, selama tetap terbaca di video 1080p.
- Pilihan template dan isi test set, dengan syarat di §5.7.
- Apakah memakai model vision untuk `image-alt`.
- Struktur folder dan nama file.
