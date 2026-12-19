# Riset: template demo, test set, dan cek fakta (18 Des 2026)

## A. Hasil pemindaian template

**Cara memindai.** Saya menyuntikkan axe-core 4.10.2 ke halaman demo resmi tiap template di Chrome, dengan viewport 1280×800. Angka di tabel adalah jumlah node yang melanggar, **khusus aturan WCAG A/AA**. Setting yang dipakai:
`runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}`

**Kenapa hanya aturan WCAG.** Dengan ruleset default, axe juga menghitung aturan *best-practice* seperti `region`, `landmark-*`, `heading-order`, `empty-heading`, dan `page-has-heading-one`. Aturan-aturan ini bukan kegagalan WCAG, dan memperbaikinya butuh perombakan struktur seluruh halaman. Karena itu Ramah hanya memakai tag WCAG. Ini juga sama dengan metodologi WebAIM Million. Rencana Task 1 sudah saya ubah mengikuti ini.

### HTML5 UP (lisensi CC BY 3.0, boleh diubah dan diredistribusi asal mencantumkan kredit "Design by HTML5 UP")

| Template | Node WCAG | Rincian aturan | Catatan |
|---|---|---|---|
| **Massively** ⭐ demo | 36 | color-contrast 19, link-name 15, html-has-lang 1, meta-viewport 1 | Link ikon sosial dengan label tersembunyi (`<a class="icon fa-twitter"><span class="label">Twitter</span>`), jadi perbaikannya jelas dan benar. Kontras rendah ada di **form kontak**. Ada `user-scalable=no` yang memblokir zoom untuk pengguna low-vision. |
| Editorial | 34 | color-contrast 18, link-name 14, lang 1, viewport 1 | Mirip Massively |
| Story | 32 | link-name 27, color-contrast 2, image-alt 1, lang 1, viewport 1 | Banyak link galeri berisi `<img alt="">`. Ini kasus alt yang sulit, dan bagus untuk menunjukkan "needs human" secara jujur |
| Strata | 29 | color-contrast 22, link-name 5, lang 1, viewport 1 | |
| Twenty | 27 | color-contrast 16, link-name 9, lang 1, viewport 1 | Tidak ada form |
| Paradigm Shift | 22 | link-name 17, image-alt 3, lang 1, viewport 1 | Galeri, dan ada `<img src="">` |

Template HTML5 UP tersedia sebagai zip, tidak ada repo resminya. Jadi "fork" di sini berarti repo baru milik user yang berisi file template dan kredit atribusi. Ini diizinkan oleh CC BY 3.0.

### Start Bootstrap (lisensi MIT, ada repo GitHub resmi)
Template ini cenderung bersih. Angka di bawah dihitung dengan aturan WCAG saja:

| Template | Node WCAG |
|---|---|
| Resume | 16 (color-contrast 12, link-name 4) |
| Stylish Portfolio | 13 (color-contrast 7, link-name 5, frame-title 1) |
| Freelancer | 11 (color-contrast 7, link-name 4) |
| Agency, Grayscale, Landing Page | 7–8 |
| Small Business, Modern Business, Shop Homepage, Heroic Features, The Big Picture | 0 |

Satu template yang sudah hampir bersih layak masuk test set sebagai pembanding jujur, supaya terlihat bahwa Ramah tidak "mengarang" masalah.

### Rekomendasi
- **Demo utama dan target PR: HTML5 UP *Massively*.** Alasannya:
  - Ceritanya mudah dipahami: pelanggan tidak bisa membaca form kontak, screen reader hanya menyebut "link" untuk ikon sosial, dan zoom dikunci.
  - Ada 4 jenis aturan.
  - Perbaikan link-name gampang dicek kebenarannya.
- **Test set (5 halaman):**
  1. Massively
  2. Editorial
  3. Story (kasus alt yang sulit)
  4. Start Bootstrap Resume (MIT)
  5. Satu situs publik nyata

  Opsional: tambah Paradigm Shift.
- **Situs publik nyata:** di README, tampilkan tanpa nama, misalnya "Real site A: EU small retailer". Hindari terkesan mempermalukan bisnis kecil tertentu. Mode URL hanya memindai, tanpa PR.

## B. Cek fakta untuk README

| Klaim | Status | Angka yang dipakai | Sumber |
|---|---|---|---|
| Situs gagal WCAG | ✅ | **95.9%** homepage punya kegagalan WCAG 2 yang terdeteksi (laporan 2026, data Feb 2026), naik dari 94.8% di 2025. Rata-rata **56.1** error per halaman. Kegagalan teratas: kontras rendah 83.9%, alt hilang 53.1%, label form hilang 51%, link kosong 46.3%, tombol kosong 30.6%, bahasa dokumen hilang 13.5% | https://webaim.org/projects/million/ |
| FTC vs accessiBe | ✅ | Order final disetujui FTC pada **April 2025** (diusulkan Januari 2025). **$1 juta**. accessiBe dilarang mengklaim tool otomatisnya bisa membuat situs mana pun patuh WCAG | https://www.ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million |
| Cakupan axe-core | ✅ (dengan catatan) | Studi Deque (2021): pengujian otomatis mereka menemukan **57.38%** dari total *jumlah* issue. Ini riset vendor, dan kalau dihitung per kriteria WCAG angkanya jauh lebih rendah. Tulis di README sebagai: "Deque reports ~57% of issues by volume; far fewer WCAG criteria are automatable". Angka "30%" lama tidak saya pakai karena sumbernya tidak spesifik | https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/ |
| Gugatan ADA | ✅ | UsableNet: **5,114** gugatan aksesibilitas digital di AS sepanjang 2025 (website, aplikasi, video; pengadilan federal dan beberapa negara bagian). 1,427 di antaranya menyasar perusahaan yang sudah pernah digugat | https://info.usablenet.com/2025-year-end-report-on-web-accessibility-lawsuits |
| EAA | ✅ | Berlaku sejak **28 Juni 2025** untuk layanan e-commerce, termasuk bisnis di luar UE yang menjual ke UE | https://www.hsfkramer.com/th/insights/2025-06/accessibility-directive-final-countdown-before-application-on-28-june-2025 |
| ⚠️ Pengecualian EAA | **Penting untuk framing** | **Mikroenterprise penyedia jasa dikecualikan dari EAA**, yaitu yang punya kurang dari 10 karyawan dan omzet atau neraca ≤ €2 juta. Jadi jangan klaim "semua bisnis kecil di UE wajib EAA". Framing yang benar: (a) agensi dan freelancer yang menangani klien UKM di atas skala mikro, serta e-commerce yang menjual ke UE; (b) di AS, gugatan ADA tidak membedakan ukuran bisnis, dan bisnis kecil sering jadi target | https://www.ccpc.ie/business/enforcement/accessibility/european-accessibility-act-guidelines-for-microenterprises/ |

## C. Dampak ke spek dan rencana
1. Task 1 `scanPage` memakai `runOnly` dengan tag WCAG A/AA. Ini sudah ditambahkan ke rencana.
2. Spek §1 dan README memakai angka-angka di atas, plus framing yang menyebut pengecualian mikroenterprise.
3. Task 9: test set dan demo mengikuti rekomendasi di bagian A.
4. Task 10 Step 2: fakta sudah dicek di sini. Cukup cek ulang tautannya sebelum rilis.
