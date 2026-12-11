# Bot vào lệnh Binance — hướng dẫn

Bot này chạy **trên máy của bạn** (Mac/Windows, hoặc VPS châu Á). Máy chủ GitHub đặt ở Mỹ bị Binance Futures chặn nên không chạy ở đó được.
Bot đọc phiếu lệnh do bot tín hiệu trên GitHub tạo ra rồi vào lệnh, đặt SL và TP1 ngay trên sàn (Algo Order), dời SL về entry khi chốt 50%, dời trailing theo bot, đóng lệnh khi bot đóng.

## Cài lần đầu (5 phút)
1. Cài **Node.js 18+** từ https://nodejs.org
2. Tải cả repo: trang GitHub `chucuong060165-ops/signal-desk` → nút **Code → Download ZIP** → giải nén.
3. Vào thư mục `executor`, copy `.env.example` thành `.env`, mở bằng Notepad/TextEdit và điền `TG_TOKEN`, `TG_CHAT` (giống bot tín hiệu). Để `MODE=paper` trước.
4. Bấm đúp `chay-tren-Mac.command` (Mac) hoặc `chay-tren-Windows.bat` (Windows). Telegram sẽ báo "Bot vào lệnh khởi động".
5. Gõ **/bat** trong Telegram để bật. Bot vào lệnh giấy theo giá thật — chạy vài ngày để xem.

## Lên testnet rồi tiền thật
- **Testnet:** tạo API key ở trang Binance Futures Testnet, điền vào `.env`, đặt `MODE=testnet`, chạy lại.
- **Tiền thật:** tạo API key Binance (chỉ bật **Enable Futures**, **không** bật rút tiền, nên giới hạn IP của máy bạn), đặt `MODE=live`.
- Tài khoản phải ở chế độ **One-way** (không phải Hedge). Bot tự chuyển sang ký quỹ **Chéo (Cross)** và đặt đòn bẩy.

## Điều khiển
- Telegram: **/bat** bật · **/tat** tắt vào lệnh mới · **/dongtat** đóng hết + tắt · **/trangthai** xem tình trạng.
- Web Signal Desk mở trên cùng máy: công tắc **Bot trade trên sàn** và nút **Đóng tất cả**.

## An toàn có sẵn
- Mặc định chế độ giấy và trạng thái TẮT.
- Mỗi lệnh chạm SL chỉ mất `RISK_U` (lệnh VÀO ½ mất một nửa). Sàn yêu cầu giá trị lệnh tối thiểu (BTC/ETH ~100U): bot chỉ nâng lên mức tối thiểu khi rủi ro không quá 1,5 × RISK_U, quá thì bỏ.
- Không vào lệnh bị ⛔ BỎ, phiếu cũ hơn 20 phút, giá đã chạy quá 0,3R.
- Tối đa `MAX_POS` lệnh, 1 lệnh mỗi coin. Lỗ trong ngày chạm `DAILY_LOSS_U` → tự tắt.
- SL luôn nằm trên sàn (kể cả khi máy tắt). Đặt SL thất bại → đóng lệnh ngay. SL bị huỷ → tự đặt lại.
- Báo lỗi qua Telegram; báo nếu bot GitHub ngừng cập nhật.

Không ai bảo đảm lợi nhuận. Hãy chạy giấy và testnet đủ lâu trước khi dùng tiền thật.
