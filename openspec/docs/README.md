# OpenPlany — Tài Liệu Lộ Trình & Đặc Tả Tính Năng Chi Tiết (3 Tháng)

Thư mục này lưu trữ bộ tài liệu định hướng sản phẩm (**Product Owner Roadmap**) và phân rã nghiệp vụ (**Business Analyst Detailed Feature Specification**) cho giai đoạn 3 tháng theo triết lý **AI-Agent-First & Giao diện Quan sát ("UI để xem")**, dùng làm tài liệu tham chiếu đầu vào khi khởi tạo các bản đề xuất OpenSpec (`openspec-propose`).

## Danh mục tài liệu

1. **Lộ trình Chiến lược 3 Tháng (Góc nhìn Product Owner — 9 Cụm tính năng lớn):**
   - Bản Markdown (không hình ảnh): [`roadmap-3-months-ai-agent-first.md`](roadmap-3-months-ai-agent-first.md)
   - Bản PDF (11 trang A4 kèm hình ảnh minh hoạ UI): [`roadmap-3-months-ai-agent-first.pdf`](roadmap-3-months-ai-agent-first.pdf)

2. **Đặc tả Tính năng Chi tiết 3 Tháng (Góc nhìn Senior BA — 27 Tính năng nhỏ `F1.1` → `F9.3`):**
   - Bản Markdown (không hình ảnh): [`dac-ta-tinh-nang-chi-tiet-3-thang.md`](dac-ta-tinh-nang-chi-tiet-3-thang.md)
   - Bản PDF (29 trang A4 kèm 27 Wireframe giao diện/luồng nghiệp vụ): [`dac-ta-tinh-nang-chi-tiet-3-thang.pdf`](dac-ta-tinh-nang-chi-tiet-3-thang.pdf)

---

## Cây Phân Rã Nhanh: 9 Cụm Lớn → 27 Đặc Tả Tính Năng Chi Tiết

| Giai đoạn | Cụm tính năng lớn | Các mục Đặc tả tính năng chi tiết (`F1.1` → `F9.3`) |
| :--- | :--- | :--- |
| **Tháng 1**<br>*(v0.1 Dogfooding)* | **E1. Định danh Agent & PAT** | • **`F1.1`** Quản lý Tài khoản AI Agent (`is_bot`) & Gán Vai trò Dự án<br>• **`F1.2`** Cấp phát, Băm Một Chiều & Thu hồi Personal Access Token (`op_pat_`)<br>• **`F1.3`** Bộ Bảo vệ Xác thực Kép (Cookie + Bearer Guard), Rate-Limit & Theo dõi Kết nối Sống |
| **Tháng 1**<br>*(v0.1 Dogfooding)* | **E2. Vòng đời Công việc & `Project Home`** | • **`F2.1`** API Truy vấn Danh sách Công việc Đa Bộ lọc & Khung Danh sách Chỉ đọc (`List View`)<br>• **`F2.2`** Bảng Trạng Thái Kanban Chỉ Đọc & Cơ chế Tự động Đồng bộ Nền (`Auto-Sync Board`)<br>• **`F2.3`** API Đọc/Cập nhật Chi tiết Công việc (`GET` & `PATCH /:number`) & Trang Đọc Đặc tả Markdown |
| **Tháng 1**<br>*(Go-Live v0.1)* | **E3. `@repo/mcp` v1 & Báo cáo Agent** | • **`F3.1`** Nhật ký Thay đổi Thuộc tính Bất biến (`@AppendOnly` Work Item Activity Log)<br>• **`F3.2`** Báo cáo Tiến độ Markdown của Agent & Kênh Phản hồi Ngắn (Work Item Comments)<br>• **`F3.3`** Khởi tạo Gói `@repo/mcp` v1 (Stdio MCP Server & 6 Công cụ Tác nghiệp Cốt lõi) |
| **Tháng 2**<br>*(v0.2 Control Tower)* | **E4. Cha–Con, Phụ thuộc Chặn & Nhãn** | • **`F4.1`** Hệ thống Nhãn Phân loại Cấp Dự án (`Project Labels`) & Bộ lọc Đa Nhãn<br>• **`F4.2`** Quan hệ Công việc Cha–Con 1 Cấp (`parentId`) & Thanh Tiến độ Tổng hợp<br>• **`F4.3`** Quan hệ Phụ thuộc Chặn (`blocks`/`blocked_by`) & Công cụ MCP Lọc Việc Đủ Điều Kiện |
| **Tháng 2**<br>*(v0.2 Control Tower)* | **E5. Hộp thư Duyệt & Luồng Trực tiếp** | • **`F5.1`** Trạng thái Yêu cầu Chú ý (`Attention Protocol`) & Hộp thư Triage Toàn Workspace<br>• **`F5.2`** Luồng Phản hồi Quyết định & Mở khoá Nhanh 1 Chạm (`Inline Attention Resolution`)<br>• **`F5.3`** Bảng Nhịp đập Đội ngũ Agent (`Agent Roster Pulse`) & Luồng Sự kiện Toàn Workspace |
| **Tháng 2**<br>*(Go-Live v0.2)* | **E6. Bảng điều khiển OpenSpec 9 Bước** | • **`F6.1`** Thực thể Đồng bộ OpenSpec Change & Giao diện Liên kết Change ↔ Công việc<br>• **`F6.2`** Bảng Điều khiển Tiến trình 9 Bước OpenSpec & Chứng thực Cổng Kiểm định (`GATE PASS`)<br>• **`F6.3`** Trình Đọc Hồ Sơ Đặc Tả & Báo Cáo Kiểm Định OpenSpec 5 Tabs Trên Web UI |
| **Tháng 3**<br>*(v1.0 Production)* | **E7. Cột mốc & Dự báo Tiến độ Tự động** | • **`F7.1`** Quản lý Cột mốc Dự án (`Project Milestones`) & Trục Thời gian Lộ trình Chỉ đọc<br>• **`F7.2`** Động cơ Thống kê Thông lượng Thực tế & Dự báo Ngày Hoàn thành (`Velocity Forecast`)<br>• **`F7.3`** Biểu đồ Burn-up Kiểm soát Phình Phạm vi & Rada Điểm mặt Công việc Gây Trễ |
| **Tháng 3**<br>*(v1.0 Production)* | **E8. Kho Tài liệu Spec Chỉ đọc (Wiki)** | • **`F8.1`** Cây Trang Tài liệu Markdown (`Project Docs Tree`) & Bộ Công cụ MCP Biên soạn Wiki<br>• **`F8.2`** Bộ Phân tích Tham chiếu Tự động & Liên kết Sống Hai chiều (`Doc ↔ Work Item Backlinks`)<br>• **`F8.3`** Lịch sử Phiên bản Tài liệu Bất biến (`Doc Revisions`) & Giao diện So sánh Thay đổi (`Diff View`) |
| **Tháng 3**<br>*(Go-Live v1.0)* | **E9. Tìm kiếm `⌘K`, KPI Agent & Self-Host** | • **`F9.1`** Tìm kiếm Toàn cục `⌘K` Hỗ trợ Tiếng Việt Không Dấu (`PostgreSQL FTS + unaccent`)<br>• **`F9.2`** Bảng Thống kê Hiệu suất Đội ngũ AI Agent & Chỉ số Chất lượng Bàn giao (`Agent Insights`)<br>• **`F9.3`** Đóng gói Container cho Web App, Production Docker Compose & Kịch bản Sao lưu Tự động |
