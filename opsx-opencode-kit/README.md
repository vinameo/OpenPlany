# Bộ Kit Điều Phối: Claude Code (Sonnet High / Opus) + OpenCode Go + OpenSpec

Bộ tài liệu và cấu hình mẫu này thiết lập dây chuyền tự động hoàn thiện các `changes` trong **OpenSpec** cho dự án Open-source với chi phí tối ưu nhất (**Claude Pro $20 + OpenCode Go $10**):

- **Orchestrator & Giải đáp Spec (95%):** `Claude Code` chạy **Sonnet High** — giữ context siêu mỏng, điều phối vòng lặp, chạy cổng kiểm tra local (`typecheck/lint/test`) và trả lời các câu hỏi làm rõ Spec từ Worker.
- **Principal Architect Subagent (5% ca khó):** Subagent `architect` chạy **Claude Opus** (chỉ đọc) — chỉ được Sonnet triệu tập khi gặp xung đột kiến trúc liên module hoặc kẹt review ở vòng thứ 3.
- **Worker chủ lực (75% việc):** `opencode-go/deepseek-v4.1-flash-1017` (Hạn mức $100/tháng trên gói Go $10, ~43,300 req / 5 giờ).
- **Worker bậc cao / Giải cứu (25% việc khó):** `opencode-go/glm-5.3` (Hạn mức $200/tháng trên gói Go $10, ~2,640 req / 5 giờ).
- **Reviewer độc lập (100% change, cấm sửa file):** `opencode-go/kimi-k3.1-pro` (Hạn mức $60/tháng, khác họ model để triệt tiêu điểm mù; dự phòng: `opencode-go/step-5`).

---

## Cấu trúc thư mục trong file ZIP

```text
opsx-opencode-kit/
├── README.md                                  # Hướng dẫn nhanh cho bạn (file này)
├── SETUP_FOR_CLAUDE.md                        # Playbook chỉ dẫn chi tiết để giao cho Claude trên VS Code tự cài đặt
├── ARCHITECTURE_SPEC.md                       # Đặc tả kiến trúc, giao thức hỏi-đáp, caching & bảo vệ quota
└── templates/                                 # Bộ file mẫu chuẩn OpenCode v2 + Claude Code
    ├── opencode.jsonc                         # Cấu hình quyền sandbox headless (chống auto-reject & chặn lệnh nguy hiểm)
    ├── AGENTS.md                              # Quy tắc chung cho các agent trong repository
    ├── scripts/
    │   └── opsx-helper.mjs                    # Script Node.js không phụ thuộc (parse JSON session, cắt gọn output, ghi log tiến độ)
    ├── .opencode/
    │   └── agents/
    │       ├── worker-fast.md                 # Thợ chính tốc độ cao (DeepSeek V4.1 Flash)
    │       ├── worker-pro.md                  # Thợ bậc cao xử lý ca khó (GLM-5.3)
    │       └── reviewer.md                    # Giám sát viên độc lập Read-Only (Kimi K3.1 Pro)
    └── .claude/
        ├── agents/
        │   └── architect.md                   # Subagent tham vấn kiến trúc chạy Opus (Read-Only)
        └── commands/
            ├── opsx-autopilot.md              # Lệnh /opsx-autopilot chạy vòng lặp OpenSpec tự động
            └── opsx-status.md                 # Lệnh /opsx-status kiểm tra nhanh tiến độ & thống kê token
```

---

## Bước 1: Chuẩn bị 1 lần trên Web & Terminal (Bạn tự thao tác trong 2 phút)

1. **Mở khóa Region Global trên OpenCode Console:**
   - Truy cập `https://opencode.ai/console` -> `Settings` -> `Privacy`.
   - Tại mục **Regions**, chọn **`Global`** (bắt buộc để mở khóa `DeepSeek V4.1 Flash`).
   - Tại trang quản lý gói **Go**, **TẮT** mục `Extra Usage` / `Use balance` nếu muốn khóa cứng chi phí ở mức $10/tháng.
2. **Cài đặt và đăng nhập OpenCode CLI v2:**
   ```bash
   npm install -g @opencode/cli@latest
   opencode
   # Trong giao diện OpenCode TUI: gõ /connect -> chọn OpenCode -> đăng nhập tài khoản Go, sau đó bấm Ctrl+C thoát ra.
   ```
   > **Lưu ý quan trọng:** Tuyệt đối **không** chạy `npx @opencode/console setup` đè vào cấu hình biến môi trường của Claude Code. Hãy để Claude Code trên VS Code dùng tài khoản Anthropic Pro gốc, còn OpenCode chạy độc lập qua lệnh `opencode run`.
3. **(Tùy chọn) Khóa chạy nền nếu tài khoản có bật Claude Duet:**
   - Nếu từng mở `claude.ai/duet`, hãy vào cài đặt bật **Pause all scheduled tasks** (tắt *Morning Brief* và *Background Check-ins*) để không bị trừ ngầm hạn mức tuần của gói Claude Pro $20.

---

## Bước 2: Đưa bộ Kit này cho Claude trên VS Code tự cài đặt vào dự án

1. Giải nén file ZIP này thành thư mục `opsx-opencode-kit` (có thể đặt tạm ngay trong thư mục dự án hoặc ngoài Desktop/Downloads).
2. Mở dự án Open-source của bạn trên **VS Code**, bật **Claude Code** (chọn model **Sonnet**, mức suy luận **High**).
3. Copy câu lệnh dưới đây gửi cho Claude:

```text
Hãy đọc kỹ toàn bộ hướng dẫn trong file @opsx-opencode-kit/SETUP_FOR_CLAUDE.md và @opsx-opencode-kit/ARCHITECTURE_SPEC.md, sau đó khảo sát repository hiện tại của tôi để cài đặt, điều chỉnh lệnh build/lint/test, đối chiếu tên model thực tế từ `opencode models opencode-go`, và kiểm tra vận hành toàn bộ pipeline theo đúng đặc tả.
```

*(Sau khi Claude cài đặt và kiểm tra xong, bạn có thể xóa thư mục tạm `opsx-opencode-kit/` đi).*

---

## Bước 3: Vận hành hàng ngày & Giám sát tiến độ ("Buồng lái")

1. **Chạy điều phối theo từng chặng 3–5 Change (Bảo vệ Prompt Cache 5 phút của Claude):**
   - Trong Claude Code (đang để `Sonnet High`), gõ:
     - `/opsx-autopilot` (tự động chạy tối đa 3–5 change đang chờ trong `openspec list`)
     - Hoặc `/opsx-autopilot <ten-change-cu-the>` (chạy chỉ định 1 change)
   - Sau mỗi đợt 3–5 change hoàn tất và được commit, gõ `/clear` để làm sạch cửa sổ chat rồi chạy lại `/opsx-autopilot` cho đợt kế tiếp.
2. **Mở giao diện giám sát trực tiếp (Tốn 0 token của Claude):**
   - **Xem tiến trình tóm tắt từng giây:** Mở terminal phụ chạy:
     ```bash
     node scripts/opsx-helper.mjs watch
     ```
   - **Xem trực tiếp Worker sửa code & chạy test trên trình duyệt:**
     ```bash
     opencode pair
     ```
     *(Hoặc chạy `opencode pair --remote` để lấy mã QR xem trực tiếp trên điện thoại khi ra ngoài).*
   - **Xem tiến độ OpenSpec & Thống kê hạn mức Go:**
     ```bash
     openspec view
     opencode stats --days 1 --models
     ```
