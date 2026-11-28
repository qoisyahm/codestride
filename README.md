# CodeStride: Strava buat ngoding

Klik **Record**, ngoding, klik **Stop**. CodeStride langsung bikin kartu recap ala Strava yang siap dipasang di story Instagram/TikTok. Jalan di VS Code, Antigravity, Cursor, Windsurf, dan editor turunan VS Code lainnya.

## Isi kartu

| Di Strava | Di CodeStride |
|---|---|
| Distance | **Lines of Code**: jumlah baris baru yang ditulis selama recording |
| Pace | **Pace**: baris per jam |
| Time | **Time**: waktu dari klik Record sampai Stop (dikurangi waktu Pause) |
| — | **Errors**: error unik yang muncul selama recording, plus berapa yang berhasil di-fix |
| Rute peta | **Chart** aktivitas (jumlah edit per menit sepanjang sesi) |
| — | **Languages**: 1 donut chart per bahasa, lengkap dengan persentase waktunya |
| Logo Strava | Logo **CODESTRIDE** |

Background bisa **Hitam**, **Putih**, atau **Transparan** (buat ditempel di atas foto story; teksnya bisa dipilih putih atau hitam).
Ukuran: **Story 9:16**, **Feed 4:5**, atau **Sticker** (dipotong pas sama kontennya).
Tiap bagian bisa dinyalain/dimatiin sendiri.

## Cara pakai

1. Klik **⏺ Record** di status bar (kiri bawah), atau tekan `Ctrl+Alt+R` (`Cmd+Alt+R` di Mac).
2. Ngoding seperti biasa. Status bar nunjukin timer, jumlah baris, dan error secara live, plus tombol ⏸ Pause dan ⏹ Stop.
3. Klik **⏹ Stop** (atau `Ctrl+Alt+R` lagi), panel recap langsung kebuka.
4. Atur tampilannya, lalu:
   - **Send to phone (QR)**: scan QR-nya pakai HP yang konek ke Wi-Fi yang sama. Gambarnya kebuka di browser HP, terus tinggal *Simpan* atau *Bagikan* ke Story. Link-nya cuma aktif 10 menit dan cuma bisa dibuka di jaringan lokal.
   - **Copy image** / **Save PNG** (1080 px).

Recording lama bisa dibuka lagi lewat dropdown **Recording** di panel atau command **CodeStride: Show Recap Card**.

> Kenapa nggak langsung posting ke Instagram dari laptop? Instagram/TikTok cuma ngizinin posting Story dari aplikasi HP-nya, jadi CodeStride ngirim gambarnya ke HP kamu dulu.

## Detail perhitungan

- **Lines of Code**: baris yang ditambah (termasuk hasil paste). Baris yang dihapus dicatat terpisah.
- **Time**: wall-clock dari Record sampai Stop, dikurangi Pause. Kalau editor ditutup waktu lagi recording, waktu selama editor tertutup nggak ikut dihitung.
- **Errors**: error yang sudah ada sebelum Record nggak dihitung. Error baru cuma dihitung kalau muncul di file yang kamu edit dan bertahan ≥ 3 detik, jadi garis merah yang kedip pas lagi ngetik nggak ikut. Error yang hilang setelah kamu edit dihitung sebagai *fixed*.
- **Languages**: dihitung dari waktu aktif di tiap bahasa (berdasarkan file yang lagi dibuka).

## Pengaturan

| Setting | Default | Fungsi |
|---|---|---|
| `codestride.displayName` | `""` | Nama/@handle (muncul kalau opsi *Date & project* dinyalain) |
| `codestride.errorMinPersistSeconds` | `3` | Minimal umur error biar dihitung |
| `codestride.idleThresholdMinutes` | `5` | Khusus breakdown bahasa: waktu di sebuah bahasa berhenti dihitung kalau idle segini |
| `codestride.ignoredLanguages` | log, git-commit, … | Bahasa yang nggak di-track |
| `codestride.showStatusBar` | `true` | Tampilkan tombol dan counter di status bar |

## Install

### Dari Marketplace (paling gampang)

- **VS Code**: buka panel **Extensions** (`Ctrl+Shift+X`), cari **CodeStride**, klik **Install**. Atau buka langsung [halaman Marketplace-nya](https://marketplace.visualstudio.com/items?itemName=qoisyahm.codestride).
- Lewat terminal: `code --install-extension qoisyahm.codestride`

### Install manual dari file .vsix

Buat Cursor, Windsurf, Antigravity, atau kalau nggak bisa akses Marketplace.

#### 1. Download file extension

Download [`codestride.vsix`](https://github.com/qoisyahm/codestride/raw/main/codestride.vsix) dari repo ini.

> Kalau browser nyimpen filenya jadi `codestride.vsix.zip`, hapus `.zip` di belakangnya. **Jangan di-extract.**

#### 2. Pasang di editor

**Lewat menu (VS Code, Cursor, Windsurf, Antigravity):**

1. Buka panel **Extensions** (`Ctrl+Shift+X`, Mac: `Cmd+Shift+X`).
2. Klik menu `⋯` di pojok kanan atas panel → **Install from VSIX…**
3. Pilih file `codestride.vsix`.
4. Kalau diminta, klik **Reload**. Tombol **⏺ Record** bakal muncul di status bar kiri bawah.

**Lewat terminal:**

```bash
code --install-extension codestride.vsix      # VS Code
cursor --install-extension codestride.vsix    # Cursor
```

**Dari source (buat development):**

```bash
git clone https://github.com/qoisyahm/codestride.git
cd codestride
code .
```

Lalu tekan `F5` untuk buka jendela Extension Development Host.

Extension ini nggak punya dependency dan nggak perlu build step. QR encoder-nya di-vendor ke `src/vendor/qrcode` (lisensi MIT, Kazuhiko Arase).

### Uninstall

Panel Extensions → cari **CodeStride** → **Uninstall**.

### Bikin ulang file .vsix

```bash
npx @vscode/vsce package -o codestride.vsix
```

## Privasi

Semua data cuma disimpan lokal di storage VS Code. Isi kode kamu nggak pernah disimpan, yang dicatat cuma angka-angkanya. Fitur *Send to phone* cuma nyalain server sementara di jaringan lokal, pakai link acak, dan otomatis mati setelah 10 menit.
