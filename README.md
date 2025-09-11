## Health & Debug

- **Kiểm tra liveness:**
	```sh
	curl http://localhost:3000/healthz
	```
- **Kiểm tra health + Redis:**
	```sh
	curl http://localhost:3000/health
	```
- **Test Redis độc lập:**
	```sh
	node scripts/check-redis.mjs
	```

- **Nhắc cấu hình:**
	- ORCH_TOKEN: Token xác thực webhook relay (đặt trong .env và GitHub Actions Secret)
	- GITHUB_WEBHOOK_SECRET hoặc GH_WEBHOOK_SECRET: Secret dùng xác thực HMAC webhook GitHub
	- REDIS_URL: Khi dùng Upstash phải là `rediss://default:<TOKEN>@<HOST>.upstash.io:6379`

- **Cấu hình Webhook GitHub:**
	- Payload URL: `https://<domain>/api/v1/github/events`
	- Secret: trùng với GITHUB_WEBHOOK_SECRET hoặc GH_WEBHOOK_SECRET
	- Chọn các sự kiện cần thiết (issues, pull_request, check_suite, ...)

## Quick E2E Test (MOCK_MODE)

1. Tạo Issue mới trên repo GitHub: "Đăng nhập Google".
2. Quan sát comment kế hoạch (Planner).
3. Gán label 'plan:approved' vào Issue.
4. Quan sát PR kiến trúc được mở tự động.
5. Merge PR kiến trúc.
6. Quan sát PR code stub + comment QA + CI.
7. Khi cả QA (`ai-qa-review`) và CI (`ci-tests`/`check_runs`) xanh → Orchestrator tự động merge.

## Cách chạy nhanh

```powershell
npm run dev:prep
npm run dev
cloudflared tunnel --url http://localhost:3000
```
## Cloudflare Tunnel (Dev)

- **Cài đặt (Windows):**
	```powershell
	winget install Cloudflare.cloudflared
	```
- **Đăng nhập:**
	```powershell
	cloudflared login
	```
- **Chạy tunnel trỏ đến localhost:3000:**
	```powershell
	cloudflared tunnel --url http://localhost:3000
	```
- **Sao chép URL được in ra (https://<random>.trycloudflare.com) và thiết lập vào GitHub Actions Secret:**
	- `ORCH_URL = https://<random>.trycloudflare.com/api/v1/github/events`
	- `ORCH_TOKEN = secret123`

## TODO: Cập nhật file .env

- [ ] Mở file `.env`.
- [ ] Cập nhật `REDIS_URL` bằng URL `rediss://:PASSWORD@HOST:PORT` lấy từ Upstash.
- [ ] Kiểm tra các biến:
	```
	PORT=3000
	ORCH_TOKEN=secret123
	GITHUB_TOKEN=<PAT có quyền repo>
	DATABASE_URL="file:./dev.db"
	GEMINI_API_KEY=
	OPENAI_API_KEY=
	MOCK_MODE=true
	```
- [ ] Lưu file `.env`.
