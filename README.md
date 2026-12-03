# Signal Desk

Bot tín hiệu BTC/ETH (H1/H4, supply/demand + nến từ chối), trang web duyệt ticket và thông báo Telegram.

- `index.html`: trang web (GitHub Pages).
- `bot/signal.mjs`: bot quét sau mỗi nến H1, gửi Telegram, lưu vào `signals.json`.
- `.github/workflows/signal.yml`: lịch chạy tự động của GitHub Actions.

## Cài đặt (làm 1 lần)
1. **Settings → Pages**: Source = *Deploy from a branch*, Branch = `main`, thư mục `/ (root)`, Save.
2. **Settings → Secrets and variables → Actions → New repository secret**:
   - `TG_TOKEN`: token bot Telegram (lấy từ @BotFather)
   - `TG_CHAT`: chat ID của bạn (lấy từ @userinfobot)
3. (Không bắt buộc) tab **Variables**: `CAPITAL` (vốn, mặc định 20), `RISK_PCT` (mặc định 2), `MARGIN` (ký quỹ mỗi lệnh, mặc định 3).
4. **Actions → Signal bot → Run workflow** để chạy thử lần đầu.

Tín hiệu chỉ mang tính tham khảo.
