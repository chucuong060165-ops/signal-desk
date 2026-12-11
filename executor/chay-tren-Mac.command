#!/bin/bash
# Bấm đúp để chạy bot vào lệnh trên Mac (cần cài Node.js 18+ từ nodejs.org)
cd "$(dirname "$0")"
[ -f .env ] || cp .env.example .env
echo "Bot vào lệnh đang chạy. Đóng cửa sổ này để dừng."
while true; do node ../bot/executor.mjs; echo "Bot dừng — tự khởi động lại sau 10 giây"; sleep 10; done
