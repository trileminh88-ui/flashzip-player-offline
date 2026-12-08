# FlashZip Player (offline)

Chạy game Flash (file `.zip` tải từ FlashMuseum) **offline** bằng [Ruffle](https://ruffle.rs). Có thư viện game (lưu / đổi tên / xóa), dán link FlashMuseum để tải game, và bảng **Nhật ký lỗi** để gỡ lỗi.

## Cài trên Mac (file .dmg)
1. Vào tab **Releases** (hoặc **Actions → run mới nhất → Artifacts**) tải file `FlashZip-Player-<phiên bản>-arm64.dmg` (Mac chip M1/M2/M3/M4) hoặc `-x64.dmg` (Mac Intel).
2. Mở file dmg, kéo **FlashZip Player** vào **Applications**.
3. Lần đầu mở: bấm chuột phải vào app → **Open** → **Open**. Nếu Mac vẫn chặn, mở Terminal và chạy:
   ```
   xattr -cr "/Applications/FlashZip Player.app"
   ```
   (App chưa ký bằng tài khoản Apple Developer nên Mac sẽ cảnh báo.)
4. Game được lưu ở `Documents/FlashZip Library`. Nhật ký lỗi: menu **Thư viện → Mở thư mục nhật ký lỗi**.

Hướng dẫn chi tiết cho người không rành kỹ thuật: [HUONG-DAN-SU-DUNG.html](HUONG-DAN-SU-DUNG.html) (cũng có trong menu app).

## Chạy không cần dmg
Cần Node.js 18+: `node server.js` rồi mở http://127.0.0.1:8787 (hoặc `Chay-Mac.command` / `Chay-Windows.bat`). Chạy bằng Electron: `npm install && npm start`.

## Build dmg
GitHub Actions (`.github/workflows/build-dmg.yml`) build tự động khi push lên `main`, khi bấm **Run workflow**, và đính kèm vào Release khi đẩy tag `v*` (ví dụ `git tag v1.1.0 && git push --tags`). Chạy local trên Mac: `npm install && npm run dist` → thư mục `dist/`.

## Lưu ý
- Repo **không chứa game**; chỉ chứa trình chạy. Game thuộc quyền nhà phát hành gốc, chỉ dùng cá nhân.
- Ruffle (MIT/Apache-2.0) được đóng gói trong `public/ruffle/`, kèm file giấy phép.
- Chưa kiểm chứng trên máy Mac thật; nếu app không mở, dùng nút **Nhật ký lỗi** hoặc chạy bản `node server.js`.
