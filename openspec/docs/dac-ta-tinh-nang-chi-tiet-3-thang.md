# Tài Liệu Đặc Tả Tính Năng Chi Tiết (Detailed Feature Specification)
**Dự án:** OpenPlany — Hệ thống Quản lý Dự án Đa Nhóm, Đài Chỉ Huy OpenSpec & Dự Báo Cột Mốc  
**Định hướng thiết kế:** AI-Agent-First & Giao diện Quan sát ("UI để xem" / Read-First Control Tower)  
**Vai trò biên soạn:** Senior Business Analyst (BA nhiều năm kinh nghiệm)  
**Phạm vi tài liệu:** Phân rã chi tiết **9 Cụm tính năng lớn** trong Lộ trình 3 Tháng thành **27 Tính năng chi tiết (`F1.1` → `F9.3`)** độc lập, khép kín đầu-cuối, sẵn sàng chuyển hoá trực tiếp thành các bản đề xuất OpenSpec.

---

## 1. Phương Pháp Phân Tích Nghiệp Vụ & Nguyên Tắc Phân Rã Của BA

Để đảm bảo hệ thống có thể **đưa lên sử dụng thực tế ngay từ cuối Tháng 1** và mở rộng an toàn tới cuối Tháng 3 mà không gãy kiến trúc, toàn bộ 27 tính năng nhỏ được phân tích và cắt lát theo 4 nguyên tắc nghiệp vụ:

1. **Cắt lát dọc khép kín (End-to-End Vertical Slicing):** Không tách theo tầng kỹ thuật rời rạc (kiểu "Tính năng làm DB" rồi "Tính năng làm UI"). Mỗi tính năng nhỏ từ `F1.1` đến `F9.3` đều mang lại một giá trị nghiệp vụ hoàn chỉnh có thể kiểm thử hộp đen (Black-box Test) độc lập.
2. **Bám sát Từ điển Miền nghiệp vụ (`CONTEXT.md`) & Ranh giới Kiến trúc (`AGENTS.md`):** Tôn trọng tuyệt đối mô hình phân quyền động từ bảng `role_permissions`, `ProjectAccessResolver`, cơ chế khoá dòng giao dịch (`lockProjectForActor`), bảng kiểm toán bất biến `@AppendOnly()` và tận dụng các cột/tiện ích đã có sẵn trong DB (`users.is_bot`, `unaccent`).
3. **Tách biệt rõ Luồng Ghi của Agent và Luồng Quan sát của Con người:** Trong mọi đặc tả, BA định nghĩa tách bạch quy tắc kiểm tra dữ liệu đầu vào cho AI Agent (qua REST API / `@repo/mcp`) và quy tắc trình bày trạng thái trực quan trên Web UI ("UI để xem").
4. **Kiểm soát chặt Thứ tự Phụ thuộc (Dependency Chain):** Tính năng đứng sau chỉ sử dụng các thực thể và hợp đồng dữ liệu đã được khoá vững chắc ở tính năng đứng trước.

### Bảng Tổng Hợp Cây Phân Rã Chức Năng (WBS — 9 Cụm Lớn → 27 Tính Năng Nhỏ)

| Giai đoạn | Cụm tính năng lớn | Mã | Tên tính năng nhỏ (Đặc tả chi tiết) | Phụ thuộc tiên quyết |
| :--- | :--- | :--- | :--- | :--- |
| Tháng 1 · Tuần 1–2 | **E1** | **F1.1** | Quản lý Tài khoản AI Agent (is_bot) & Gán Vai trò Dự án | Nền tảng users.is_bot sẵn có |
| Tháng 1 · Tuần 1–2 | **E1** | **F1.2** | Cấp phát, Băm Một Chiều & Thu hồi Personal Access Token (PAT) | Phụ thuộc F1.1 (Cần định danh User/Bot đích) |
| Tháng 1 · Tuần 1–2 | **E1** | **F1.3** | Bộ Bảo vệ Xác thực Kép (Cookie + Bearer Guard), Rate-Limit & Theo dõi Kết nối Sống | Phụ thuộc F1.2 (Bảng PAT & Hash) |
| Tháng 1 · Tuần 2–3 | **E2** | **F2.1** | API Truy vấn Danh sách Công việc Đa Bộ lọc & Khung Danh sách Chỉ đọc (List View) | Nền tảng work_items, states, priorities sẵn có |
| Tháng 1 · Tuần 2–3 | **E2** | **F2.2** | Bảng Trạng Thái Kanban Chỉ Đọc & Cơ chế Tự động Đồng bộ Nền (Live Auto-Sync Board) | Phụ thuộc F2.1 (API Danh sách & Cache TanStack Query) |
| Tháng 1 · Tuần 2–3 | **E2** | **F2.3** | API Đọc/Cập nhật Chi tiết Công việc (GET & PATCH /:number) & Trang Đọc Đặc tả Markdown | Phụ thuộc F2.1 (Danh sách) & F1.1 (Danh sách Người/Bot hợp lệ) |
| Tháng 1 · Tuần 3–4 | **E3** | **F3.1** | Nhật ký Thay đổi Thuộc tính Bất biến (@AppendOnly Work Item Activity Log) | Phụ thuộc F2.3 (Luồng Create & Patch Công việc) |
| Tháng 1 · Tuần 3–4 | **E3** | **F3.2** | Báo cáo Tiến độ Markdown của Agent & Kênh Phản hồi Ngắn (Work Item Comments) | Phụ thuộc F3.1 (Hợp nhất trên cùng dòng thời gian) |
| Tháng 1 · Tuần 3–4 | **E3** | **F3.3** | Khởi tạo Gói @repo/mcp v1 (Stdio MCP Server & 6 Công cụ Tác nghiệp Cốt lõi) | Phụ thuộc F1.3 (PAT), F2.3 (CRUD) & F3.2 (Comment) |
| Tháng 2 · Tuần 5–6 | **E4** | **F4.1** | Hệ thống Nhãn Phân loại Cấp Dự án (Project Labels) & Bộ lọc Đa Nhãn | Phụ thuộc F2.1 & F2.3 (Work Items CRUD) |
| Tháng 2 · Tuần 5–6 | **E4** | **F4.2** | Quan hệ Công việc Cha–Con 1 Cấp (Single-Level Hierarchy) & Thanh Tiến độ Tổng hợp | Phụ thuộc F2.3 (Chi tiết Công việc) |
| Tháng 2 · Tuần 5–6 | **E4** | **F4.3** | Quan hệ Phụ thuộc Chặn (Blocks / Blocked By) & Công cụ MCP Lọc Việc Đủ Điều Kiện | Phụ thuộc F4.2 & F3.3 (@repo/mcp) |
| Tháng 2 · Tuần 6–7 | **E5** | **F5.1** | Trạng thái Yêu cầu Chú ý (Attention Protocol) & Hộp thư Triage Toàn Workspace | Phụ thuộc F3.2 & F3.3 (Comments & MCP) |
| Tháng 2 · Tuần 6–7 | **E5** | **F5.2** | Luồng Phản hồi Quyết định & Mở khoá Nhanh 1 Chạm (Inline Attention Resolution) | Phụ thuộc F5.1 (Attention Inbox) & F3.2 (Comments) |
| Tháng 2 · Tuần 6–7 | **E5** | **F5.3** | Bảng Nhịp đập Đội ngũ Agent (Agent Roster Pulse) & Luồng Sự kiện Toàn Workspace | Phụ thuộc F1.1 (Bot Accounts) & F3.1 (Activity Log) |
| Tháng 2 · Tuần 7–8 | **E6** | **F6.1** | Thực thể Đồng bộ OpenSpec Change & Giao diện Liên kết Change ↔ Công việc | Phụ thuộc F1.3 (PAT) & F4.2 (Công việc Cha) |
| Tháng 2 · Tuần 7–8 | **E6** | **F6.2** | Bảng Điều khiển Tiến trình 9 Bước OpenSpec & Chứng thực Cổng Kiểm định (GATE PASS) | Phụ thuộc F6.1 (OpenSpec Change Entity) |
| Tháng 2 · Tuần 7–8 | **E6** | **F6.3** | Trình Đọc Hồ Sơ Đặc Tả & Báo Cáo Kiểm Định OpenSpec 5 Tabs Trên Web UI | Phụ thuộc F6.1 & F6.2 |
| Tháng 3 · Tuần 9–10 | **E7** | **F7.1** | Quản lý Cột mốc Dự án (Project Milestones) & Trục Thời gian Lộ trình Chỉ đọc | Phụ thuộc F2.3 (Công việc) & Project Timezone sẵn có |
| Tháng 3 · Tuần 9–10 | **E7** | **F7.2** | Động cơ Thống kê Thông lượng Thực tế & Dự báo Ngày Hoàn thành (Velocity Forecast Engine) | Phụ thuộc F7.1 (Milestones) & F3.1 (Activity Log) |
| Tháng 3 · Tuần 9–10 | **E7** | **F7.3** | Biểu đồ Burn-up Kiểm soát Phình Phạm vi & Rada Điểm mặt Công việc Gây Trễ | Phụ thuộc F7.2 (Forecast Engine) & F4.3 (Blockers) |
| Tháng 3 · Tuần 10–11 | **E8** | **F8.1** | Cây Trang Tài liệu Markdown (Project Docs Tree) & Bộ Công cụ MCP Biên soạn Wiki | Phụ thuộc F3.3 (@repo/mcp) & MarkdownPreview sẵn có |
| Tháng 3 · Tuần 10–11 | **E8** | **F8.2** | Bộ Phân tích Tham chiếu Tự động & Liên kết Sống Hai chiều (Doc ↔ Work Item Backlinks) | Phụ thuộc F8.1 (DocPage) & F2.3 (Work Items) |
| Tháng 3 · Tuần 10–11 | **E8** | **F8.3** | Lịch sử Phiên bản Tài liệu Bất biến (Doc Revisions) & Giao diện So sánh Thay đổi (Diff View) | Phụ thuộc F8.1 (DocPage) |
| Tháng 3 · Tuần 11–12 | **E9** | **F9.1** | Tìm kiếm Toàn cục ⌘K Hỗ trợ Tiếng Việt Không Dấu (PostgreSQL FTS + unaccent) | Phụ thuộc F2.1, F6.1, F8.1 & Extension unaccent sẵn có |
| Tháng 3 · Tuần 11–12 | **E9** | **F9.2** | Bảng Thống kê Hiệu suất Đội ngũ AI Agent & Chỉ số Chất lượng Bàn giao (Agent Insights) | Phụ thuộc F3.1 (Activity), F6.2 (Gate Runs) |
| Tháng 3 · Tuần 11–12 | **E9** | **F9.3** | Đóng gói Container cho Web App, Production Docker Compose & Kịch bản Sao lưu Tự động | Hoàn thiện toàn bộ chuỗi tính năng v1.0 |

---

## 2. Nội Dung Đặc Tả Tính Năng Chi Tiết (`F1.1` → `F9.3`)

### Tính năng lớn 1: Định Danh AI Agent & Personal Access Tokens (Bot Accounts + PAT)
* **Thời gian & Cột mốc:** Tháng 1 · Tuần 1–2 · Mục tiêu **v0.1 Dogfooding**
* **Mục tiêu cụm nghiệp vụ:** Thiết lập định danh độc lập cho từng AI Agent và cổng xác thực Bearer Token kế thừa nguyên vẹn mô hình phân quyền RBAC hiện có.

#### [F1.1] Quản lý Tài khoản AI Agent (is_bot) & Gán Vai trò Dự án
* **Mục tiêu tóm tắt:** Tách bạch định danh giữa Người thật và AI Agent ngay từ tầng User & Membership để kiểm soát quyền và truy vết độc lập.
* **Điều kiện tiên quyết / Phụ thuộc:** Nền tảng users.is_bot sẵn có
* **Tác nhân & Phân quyền:** Instance admin, Workspace Admin

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Theo CONTEXT.md, trang Users chỉ liệt kê người thật và loại trừ Bot, trong khi bảng users đã có sẵn cột is_bot. Dưới góc độ BA, bắt buộc phải tách tính năng Quản lý Tài khoản Bot làm bước đầu tiên (F1.1) trước khi làm Token, nhằm đảm bảo mỗi AI Agent (Designer, Coder, Reviewer) có định danh độc lập trên lịch sử công việc và chịu sự chi phối của đúng ma trận ProjectAccessPolicy thay vì dùng chung tài khoản quyền tối cao của chủ dự án.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Chỉ `Instance admin` hoặc `Workspace Admin` (theo quyền cấu hình trong `role_permissions`) được tạo tài khoản Bot với cờ `is_bot = true`, mật khẩu khoá đăng nhập Web (`is_password_autoset = true`, từ chối tại `POST /auth/sign-in`).
  * Bot được thêm vào Workspace với vai trò `Member` hoặc `Guest` (không gán `Workspace Admin` cho Bot để giữ quy tắc *Last Admin* luôn thuộc về con người).
  * Khi thêm Bot vào Dự án, hệ thống áp dụng nguyên vẹn `ProjectAccessPolicy` (ví dụ Bot là `Guest` ở Workspace thì vào Dự án tối đa chỉ nhận quyền `Viewer`).
  * Vô hiệu hoá Bot (`is_active = false`) lập tức chặn mọi truy cập vào toàn bộ Dự án nhưng giữ nguyên tên và huy hiệu `BOT` trên dữ liệu lịch sử cũ.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Mục **AI Agents** trong Cài đặt hiển thị bảng danh sách Bot gồm: Tên hiển thị, mã username, huy hiệu cố định `BOT`, vai trò Workspace, danh sách Dự án tham gia và trạng thái Kích hoạt / Đã vô hiệu hoá.
  * Trong danh sách **Thành viên Dự án**, Bot hiển thị chung cùng người thật kèm nhãn `BOT` để người xem biết rõ Dự án này có những Agent nào được phép đọc/ghi.
  * Trạng thái rỗng (Empty State): Khi chưa có Bot nào, hiển thị hướng dẫn 3 bước tạo đội Agent mẫu (Designer / Coder / Reviewer).
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Tài khoản is_bot=true thử đăng nhập qua màn hình Sign In Web luôn bị từ chối với mã lỗi chuẩn.
  * AC2: Bot chưa được thêm vào Dự án riêng tư OPS khi truy vấn dữ liệu OPS qua ProjectAccessResolver phải nhận 403/404 giống hệt thành viên thường.

---

#### [F1.2] Cấp phát, Băm Một Chiều & Thu hồi Personal Access Token (PAT)
* **Mục tiêu tóm tắt:** Quản lý vòng đời khoá bí mật tiền tố op_pat_ chỉ hiển thị đúng một lần duy nhất khi khởi tạo.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F1.1 (Cần định danh User/Bot đích)
* **Tác nhân & Phân quyền:** Instance admin, Workspace Admin, Chủ tài khoản

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Tách riêng nghiệp vụ lưu trữ và cấp phát PAT (F1.2) khỏi tầng Middleware xác thực (F1.3) giúp kiểm soát chặt chẽ bài toán bảo mật dữ liệu nhạy cảm (mức Risk 9/10). BA cần định nghĩa rõ quy tắc không bao giờ lưu chuỗi token thô xuống PostgreSQL, cơ chế tiền tố nhận diện nhanh để rà soát lộ lọt (secret scanning) và hành vi thu hồi tức thời mà không làm mất dấu vết kiểm toán.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `personal_access_tokens` lưu: `id`, `userId` (trỏ tới User hoặc Bot), `name` (1–100 ký tự), `tokenPrefix` (11 ký tự đầu dạng `op_pat_xxxx`), `tokenHash` (băm SHA-256 của chuỗi bí mật ngẫu nhiên ≥ 32 bytes entropy), `expiresAt`, `revokedAt`, `createdById`.
  * Chuỗi token đầy đủ chỉ trả về đúng 1 lần trong phản hồi `201 Created`; mọi truy vấn `GET` sau đó chỉ trả về `tokenPrefix`.
  * Thao tác tạo hoặc thu hồi Token cho tài khoản quyền cao yêu cầu xác nhận mật khẩu (`Re-authentication` đã có sẵn trong mô-đun `auth`).
  * Thu hồi Token cập nhật `revokedAt = now()` (soft-revoke, không xoá cứng dòng dữ liệu để phục vụ đối soát bảo mật về sau).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Khi vừa tạo xong, mở hộp thoại cảnh báo vàng hiển thị chuỗi `op_pat_...` kèm nút **Sao chép khoá** và nút **Copy đoạn cấu hình mẫu cho `.mcp.json`**; đóng hộp thoại sẽ xoá hoàn toàn chuỗi này khỏi bộ nhớ trình duyệt.
  * Bảng danh sách Token phân biệt trực quan 3 trạng thái: `Hiệu lực` (xanh), `Sắp hết hạn < 7 ngày` (vàng), `Đã hết hạn / Đã thu hồi` (xám mờ).
  * Nút **Thu hồi (Revoke)** có hộp xác nhận cảnh báo rõ tên Agent sẽ bị ngắt kết nối ngay lập tức.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Kiểm tra trực tiếp trong DB không tồn tại bất kỳ cột nào chứa chuỗi plaintext của PAT; chỉ có tokenPrefix và tokenHash.
  * AC2: Tạo Token với hạn dùng quá khứ hoặc tên rỗng/>100 ký tự bị chặn bởi DTO Validation (400).

---

#### [F1.3] Bộ Bảo vệ Xác thực Kép (Cookie + Bearer Guard), Rate-Limit & Theo dõi Kết nối Sống
* **Mục tiêu tóm tắt:** Cho phép cùng một hệ thống REST API phục vụ song song trình duyệt Web và AI Agent với cơ chế chống quá tải độc lập.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F1.2 (Bảng PAT & Hash)
* **Tác nhân & Phân quyền:** AI Agent (PAT), Người dùng Web (Cookie), Hệ thống Guard

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Hiện tại OriginGuard chặn mọi yêu cầu ghi không có header Origin khớp trình duyệt, và architecture.spec.ts kiểm soát metadata bảo mật trên từng route. Tách F1.3 thành một lát cắt kỹ thuật-nghiệp vụ riêng giúp tích hợp Bearer PAT vào hệ thống Guard hiện tại một cách sạch sẽ, bổ sung bảo vệ chống Agent bị lỗi vòng lặp vô hạn (infinite retry loop) và cung cấp thông tin 'lần gọi cuối' để người dùng biết Agent có đang sống hay không.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Khi request có header `Authorization: Bearer op_pat_...`, hệ thống bỏ qua Cookie (không trộn lẫn 2 phương thức trên cùng 1 request để tránh lỗi leo thang đặc quyền) và miễn kiểm tra `OriginGuard` (vì Bearer header không tự đính kèm bởi trình duyệt khi bị CSRF).
  * Từ chối với mã `401 Unauthorized` nếu: token không đúng định dạng, không khớp hash, đã qua `expiresAt`, có `revokedAt != null`, hoặc tài khoản User/Bot chủ quản có `isActive = false` / `maskedAt != null`.
  * Áp dụng bộ giới hạn tần suất (`RateLimiter`) theo từng `tokenId`; khi vượt ngưỡng trả về `429 Too Many Requests` kèm header `Retry-After` rõ ràng để Agent tự biết chờ.
  * Cập nhật `lastUsedAt` theo cơ chế tiết lưu (chỉ ghi DB nếu cách lần ghi trước ≥ 60 giây) để không gây nghẽn ghi I/O trên mỗi lệnh đọc.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Trên bảng **Agents & API Tokens**, cột *Hoạt động gần nhất* hiển thị thời gian tương đối thân thiện (*'Đang hoạt động · dưới 1 phút trước'* với chấm xanh lá, hoặc *'Chưa từng sử dụng'*).
  * Hiển thị cảnh báo màu đỏ bên cạnh Token nếu trong 15 phút gần nhất Token đó liên tục bị chặn do vượt hạn mức `429` (dấu hiệu Agent bị treo vòng lặp).
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Thu hồi PAT đang hoạt động → lệnh gọi API kế tiếp dùng PAT đó bị chặn 401 ngay tức khắc (0 giây trễ cache).
  * AC2: Gửi đồng thời Cookie của User A và Bearer PAT của Bot B → hệ thống chỉ xét Bearer PAT hoặc từ chối rõ ràng, tuyệt đối không dùng quyền của User A.

---

### Tính năng lớn 2: Vòng Đời Công Việc & Giao Diện Bảng/Danh Sách Chỉ Đọc (Project Home)
* **Thời gian & Cột mốc:** Tháng 1 · Tuần 2–3 · Mục tiêu **v0.1 Dogfooding**
* **Mục tiêu cụm nghiệp vụ:** Lấp đầy ProjectHomePage đang rỗng bằng khả năng truy vấn, cập nhật Công việc cho Agent và giao diện quan sát trực tiếp tự đồng bộ cho Con người.

#### [F2.1] API Truy vấn Danh sách Công việc Đa Bộ lọc & Khung Danh sách Chỉ đọc (List View)
* **Mục tiêu tóm tắt:** Cung cấp cái nhìn tổng thể dạng danh sách phân nhóm chặt chẽ cho cả AI Agent bốc việc lẫn Con người rà soát.
* **Điều kiện tiên quyết / Phụ thuộc:** Nền tảng work_items, states, priorities sẵn có
* **Tác nhân & Phân quyền:** AI Agent (Đọc), Mọi Thành viên Dự án (ProjectRead)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Hiện tại ProjectHomePage.tsx đang trả về null. Tách riêng luồng Đọc Danh sách & Lọc (F2.1) làm lát cắt đầu tiên của Tính năng lớn 2 giúp mở khoá ngay khả năng 'nhìn thấy dữ liệu' trên UI với rủi ro thấp nhất (chỉ đọc, không đột biến dữ liệu), đồng thời cung cấp ngay API truy vấn có phân trang giới hạn chuẩn mực cho AI Agent tìm việc cần làm.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Endpoint `GET /api/workspaces/:slug/projects/:identifier/work-items` bảo vệ bởi `@ProjectRead('project.workitems.read')`, loại trừ các dòng có `deletedAt != null`.
  * Bắt buộc giới hạn kích thước trang (`limit` mặc định 50, tối đa 100) và trả kèm tổng số bản ghi `total` để tuân thủ quy tắc *Bounded collection response* trong `AGENTS.md`.
  * Hỗ trợ tham số lọc kết hợp: `stateGroup` (1 hoặc nhiều trong 5 nhóm chuẩn), `stateId`, `priorityId`, `assigneeId` (bao gồm giá trị đặc biệt `unassigned` hoặc lọc riêng `onlyBots=true`) và `q` (tìm theo tiêu đề hoặc số `OPS-12`).
  * Thứ tự sắp xếp mặc định: Ưu tiên từ `Urgent` xuống `None`, sau đó theo `number DESC`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Thay thế hoàn toàn `ProjectHomePage` rỗng bằng khung **Danh sách Công việc** gom theo 5 nhóm `State group` (ẩn mặc định nhóm `Cancelled` dưới nút mở rộng để màn hình thoáng).
  * Mỗi dòng hiển thị cô đọng trên 1 hàng ngang: Mã `OPS-12`, biểu tượng Mức ưu tiên, Tiêu đề, chip Trạng thái, Avatar + tên người/Agent phụ trách (kèm nhãn `BOT`) và ngày cập nhật.
  * Thanh chip lọc nhanh 1 chạm lưu trạng thái ngay trên URL query params (`?stateGroup=active&onlyBots=1`) để bạn dễ đánh dấu trang (bookmark).
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Truyền limit=500 bị DTO chặn trả về lỗi 400.
  * AC2: Dự án chưa có công việc nào hiển thị màn hình Empty State rõ ràng kèm nút Tạo công việc (nếu user có quyền project.workitems.create).

---

#### [F2.2] Bảng Trạng Thái Kanban Chỉ Đọc & Cơ chế Tự động Đồng bộ Nền (Live Auto-Sync Board)
* **Mục tiêu tóm tắt:** Trực quan hoá luồng chảy công việc theo cột trạng thái và tự động phản chiếu thay đổi từ AI Agent mà không cần tải lại trang.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.1 (API Danh sách & Cache TanStack Query)
* **Tác nhân & Phân quyền:** Mọi Thành viên Dự án (Người quan sát trên Web UI)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Dưới góc nhìn BA, lý do các đội phát triển thường chậm trễ hàng tháng khi làm Kanban là do gộp chung 'Hiển thị cột Kanban' với 'Kéo-thả sắp xếp thứ tự thẻ (LexoRank/Fractional indexing + Optimistic rollback)'. Với định hướng AI-Agent-First và UI để xem, tách F2.2 thành Bảng Kanban Chỉ đọc kèm tự động làm mới nền mang lại trọn vẹn giá trị theo dõi luồng công việc trực quan mà loại bỏ 100% độ phức tạp không cần thiết của thao tác kéo-thả.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Thứ tự các cột trên bảng Kanban tuân theo đúng thứ tự cấu hình của `States` hiệu lực trong Dự án (gồm 5 trạng thái mặc định của OpenPlany + trạng thái thêm ở cấp Workspace + trạng thái thêm ở cấp Dự án, xếp theo thứ tự `State group`: Backlog → Planned → Active → Finished → Cancelled).
  * Cơ chế làm mới dữ liệu thông minh trên Client: kích hoạt `refetchInterval: 12000` (12 giây) chỉ khi tab trình duyệt đang hiển thị (`document.visibilityState === 'visible'`) và gọi làm mới ngay khi người dùng quay lại tab.
  * Lưu lựa chọn chế độ xem (`list` hoặc `board`) theo từng người dùng để lần sau mở Dự án giữ đúng khung nhìn ưa thích.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Mỗi cột hiển thị tiêu đề trạng thái, chấm màu đại diện và tổng số thẻ hiện có trong cột; hỗ trợ cuộn ngang mượt mà khi Dự án có nhiều trạng thái tuỳ chỉnh.
  * Khi một thẻ vừa đổi cột sau chu kỳ đồng bộ tự động (ví dụ Agent vừa chuyển `OPS-12` sang `Done`), thẻ đó sáng viền màu vàng nhạt trong 4 giây để thu hút ánh nhìn của người quan sát.
  * Không hiển thị con trỏ kéo (`grab cursor`) trên thẻ để giao tiếp trung thực rằng đây là bảng quan sát; nhấp chuột vào thẻ sẽ mở trang/ngăn xem chi tiết.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Khi tab trình duyệt ẩn đi (background tab), ứng dụng tự ngắt polling định kỳ để không gây tải thừa lên API.
  * AC2: Dự án có thêm trạng thái tuỳ chỉnh 'Code Review' thuộc nhóm Active tự động xuất hiện đúng vị trí giữa Todo và Done.

---

#### [F2.3] API Đọc/Cập nhật Chi tiết Công việc (GET & PATCH /:number) & Trang Đọc Đặc tả Markdown
* **Mục tiêu tóm tắt:** Đóng kín vòng đời xử lý một Công việc: Agent nhận việc & cập nhật kết quả, Con người đọc toàn văn Markdown sạch đẹp.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.1 (Danh sách) & F1.1 (Danh sách Người/Bot hợp lệ)
* **Tác nhân & Phân quyền:** AI Agent (Đọc/Ghi), Thành viên có quyền đọc/sửa Công việc

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Bảng work_items hiện tại mới chỉ có title, description, state_id, priority_id và chưa có cột người phụ trách (assignee_id), cũng chưa có API đọc hay sửa theo số thứ tự công việc (OPS-12). Tách F2.3 để giải quyết bài toán toàn vẹn dữ liệu khi cập nhật đồng thời (khoá dòng dự án, kiểm tra người được gán phải là thành viên hiệu lực của Dự án) và hoàn thiện trang đọc chi tiết bằng đường dẫn trực tiếp (deep-linkable URL).

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Tạo migration bổ sung cột `assignee_id` (nullable UUID, FK tới `users.id` kèm full index chuẩn theo quy tắc DB của `AGENTS.md`).
  * Endpoint `GET .../work-items/:number` và `PATCH .../work-items/:number` nhận số nguyên dương `number` (ví dụ `12` ứng với URL `OPS-12`).
  * Trong giao dịch `PATCH`, bắt buộc gọi `lockProjectForActor` để xác thực: (1) người gọi còn quyền `project.workitems.update`, (2) `stateId` mới thuộc tập trạng thái hiệu lực của Dự án đó, (3) `assigneeId` mới (nếu khác null) phải là người dùng/Bot đang hoạt động và có quyền truy cập vào Dự án đó (kể cả Workspace Admin).
  * Mọi trường không truyền lên trong body `PATCH` giữ nguyên giá trị cũ (partial update); cập nhật `updatedAt` và `updatedById`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Hỗ trợ đường dẫn trực tiếp `/:workspaceSlug/projects/:projectIdentifier/work-items/:workItemNumber` để bạn mở thẳng từ link chia sẻ hoặc mở dạng ngăn bên phải bảng Kanban.
  * Cột chính bên trái ưu tiên diện tích rộng rãi để hiển thị toàn văn Markdown an toàn qua `MarkdownPreview` + `safeUrlTransform` (không nhúng trình gõ Rich-Text nặng nề).
  * Cột thuộc tính bên phải tự động khoá thành chỉ-đọc đối với vai trò `Viewer` / `Commenter`; với `Contributor` và `Project Admin` cho phép bấm chọn đổi nhanh Trạng thái / Mức ưu tiên / Người phụ trách qua `PropertyPicker` đã có sẵn.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Gán assigneeId là một User/Bot không thuộc Dự án riêng tư OPS bị từ chối với mã lỗi nghiệp vụ rõ ràng (422/400).
  * AC2: Đăng ký trường hợp PATCH mới vào bộ kiểm thử adversarialInputs.e2e-spec.ts và đạt 0 lỗi 5xx.

---

### Tính năng lớn 3: Máy Chủ @repo/mcp v1 & Dòng Thời Gian Báo Cáo Của Agent
* **Thời gian & Cột mốc:** Tháng 1 · Tuần 3–4 · Mục tiêu **Go-Live v0.1**
* **Mục tiêu cụm nghiệp vụ:** Ghi vết bất biến mọi hành động, mở kênh báo cáo Markdown trên từng Công việc và phát hành gói @repo/mcp chuẩn cho đội ngũ AI Agent.

#### [F3.1] Nhật ký Thay đổi Thuộc tính Bất biến (@AppendOnly Work Item Activity Log)
* **Mục tiêu tóm tắt:** Ghi hộp đen tự động cho mọi bước chuyển trạng thái, đổi mức ưu tiên và nhận việc của AI Agent lẫn Con người.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.3 (Luồng Create & Patch Công việc)
* **Tác nhân & Phân quyền:** Hệ thống tự động ghi vết, Mọi Thành viên Dự án xem

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Theo quy tắc kiến trúc của dự án, các bảng lịch sử kiểm toán phải mang decorator @AppendOnly() và ghi trong cùng giao dịch dữ liệu. BA tách F3.1 ra trước khi mở cổng MCP để đảm bảo không một hành động tự động nào của AI Agent bị 'mất dấu', đồng thời dữ liệu mốc thời gian chuyển trạng thái chính là nguồn nguyên liệu bắt buộc để tính toán dự báo tốc độ (Forecasting) ở Tháng 3.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `work_item_activities` gắn `@AppendOnly()` (chặn mọi lệnh UPDATE/DELETE ở tầng ORM & DB trigger theo chuẩn sẵn có của repo).
  * Ghi nhận sự kiện trong cùng DB transaction với thao tác tạo/cập nhật Công việc; nếu `PATCH` truyền lên giá trị trùng hệt giá trị hiện tại (no-op) thì không sinh dòng lịch sử rác.
  * Các loại sự kiện chuẩn hoá: `work_item.created`, `state.changed`, `priority.changed`, `assignee.changed`, `title.changed`, `description.updated` (lưu giá trị cũ/mới có cấu trúc JSONB định kiểu chặt trong `@repo/contracts`).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Hiển thị thành các dòng biên niên sử gọn nhẹ một hàng bên dưới phần mô tả Công việc, dịch tự động theo ngôn ngữ giao diện đang chọn (Tiếng Việt / Tiếng Anh).
  * Trường hợp tài khoản người thực hiện về sau bị ẩn danh (`Anonymised account` theo CONTEXT.md), giao diện hiển thị nhãn chuẩn *'Người dùng ẩn danh'* mà không làm gãy dòng lịch sử.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Gọi PATCH 3 lần liên tiếp với cùng stateId không sinh thêm bản ghi thừa trong work_item_activities.
  * AC2: Thử gọi repository.delete hoặc update trên WorkItemActivity lập tức bị chặn bởi cơ chế @AppendOnly.

---

#### [F3.2] Báo cáo Tiến độ Markdown của Agent & Kênh Phản hồi Ngắn (Work Item Comments)
* **Mục tiêu tóm tắt:** Cho phép Agent đính kèm bằng chứng kiểm thử, tóm tắt kỹ thuật và nhận lời chỉ đạo ngắn từ chủ dự án ngay trên từng Công việc.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F3.1 (Hợp nhất trên cùng dòng thời gian)
* **Tác nhân & Phân quyền:** AI Agent, Project Admin, Contributor, Commenter

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Nhật ký thuộc tính (F3.1) chỉ trả lời câu hỏi 'Trạng thái đổi sang gì?', chưa trả lời được 'Agent đã làm gì, kết quả test ra sao, đang vướng lỗi gì?'. Đồng thời hệ thống phân quyền của OpenPlany có riêng vai trò Commenter (được xem và bình luận nhưng không được sửa thuộc tính Công việc). Tách F3.2 giúp kích hoạt đúng giá trị của vai trò Commenter (rất hợp cho Reviewer Agent) và giữ giao diện trao đổi ở mức Markdown tinh gọn nhất.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `work_item_comments` gắn `@AppendOnly()` (không cho phép sửa hay xoá bình luận sau khi gửi để bảo toàn bằng chứng trao đổi giữa các Agent), có trường `idempotencyKey` (UUID) chống nhân đôi bình luận khi mạng chập chờn.
  * Bảo vệ bởi quyền `project.workitems.comment` (mặc định cấp cho `Project Admin`, `Contributor` và `Commenter`; từ chối `Viewer`).
  * Giới hạn chiều dài nội dung bình luận từ 1 đến 20.000 ký tự, có áp dụng `writeLimit` chống spam.
  * Endpoint đọc dòng thời gian trả về danh sách trộn (merged timeline) cả Activity lẫn Comment sắp xếp theo `createdAt ASC` có phân trang theo con trỏ.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Bình luận do tài khoản có `is_bot = true` gửi lên được gắn khung viền đậm và nhãn **BÁO CÁO TỪ AI AGENT** giúp mắt người quét thấy ngay kết quả thực thi.
  * Khung nhập phản hồi của con người dùng lại `MarkdownEditor` gọn nhẹ đã có sẵn trong `apps/web/src/features/markdown`; tự động ẩn khung nhập này nếu người xem chỉ có vai trò `Viewer`.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Agent gửi lại cùng một POST comment kèm idempotencyKey cũ trả về 200 OK với bản ghi cũ, không tạo dòng trùng.
  * AC2: Vai trò Viewer gọi POST comment nhận mã lỗi 403 Forbidden.

---

#### [F3.3] Khởi tạo Gói @repo/mcp v1 (Stdio MCP Server & 6 Công cụ Tác nghiệp Cốt lõi)
* **Mục tiêu tóm tắt:** Đóng gói toàn bộ năng lực của Tháng 1 thành chuẩn Model Context Protocol để đưa hệ thống lên dùng thật ngay lập tức.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F1.3 (PAT), F2.3 (CRUD) & F3.2 (Comment)
* **Tác nhân & Phân quyền:** Claude Code, Antigravity (Neon/Carbon), Cursor / MCP Clients

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
AGENTS.md đã định sẵn vị trí packages/mcp (@repo/mcp — planned) cùng quy tắc bất di bất dịch: packages không bao giờ được import từ apps/*. BA đặt F3.3 ở cuối Tháng 1 vì lúc này toàn bộ API nền tảng (PAT, List/Detail/Patch, Activity/Comment) đã hoàn chỉnh và ổn định; gói MCP chỉ việc đóng vai trò lớp chuyển đổi mỏng, thân thiện với LLM (cho phép Agent truyền tên trạng thái 'In Progress' thay vì bắt Agent phải nhớ chuỗi UUID phức tạp).

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Khởi tạo workspace `packages/mcp` phụ thuộc vào `@repo/contracts: workspace:*` và SDK MCP chính thức; tuyệt đối không chọc trực tiếp vào PostgreSQL hay import code từ `apps/api`.
  * Mọi giao tiếp đi qua HTTP REST API của `@repo/api` kèm header `Authorization: Bearer $OPENPLANY_PAT`, đảm bảo 100% quy tắc bảo mật và ghi vết không thể bị đi vòng.
  * Thiết kế đối số thân thiện với ngữ cảnh LLM (Ergonomic Agent Arguments): Agent chỉ cần truyền `projectIdentifier: 'OPS'`, `workItemNumber: 12`, `stateName: 'In Progress'`; tầng MCP tự phân giải sang UUID tương ứng và trả về thông báo lỗi kèm mã `code` hướng dẫn Agent tự sửa nếu truyền sai tên trạng thái.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Không phát sinh màn hình nhập liệu mới; mọi thao tác của Agent qua 6 công cụ MCP này phản chiếu tức thời lên bảng **Project Home** (F2.2), **Dòng thời gian báo cáo** (F3.2) và bộ đếm **Hoạt động gần nhất của Token** (F1.3).
  * Trong hộp thoại tạo PAT (F1.2), nút *Copy mẫu .mcp.json* sinh sẵn đúng đường dẫn thực thi của gói `@repo/mcp` vừa hoàn thiện.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Kiểm tra kiến trúc xác nhận packages/mcp không có bất kỳ dòng import nào trỏ sang apps/api hoặc apps/web.
  * AC2: Kết nối thật từ Claude Code / Antigravity chạy trọn luồng: list_projects → create_work_item → update_work_item → add_work_item_comment và thấy ngay trên Web UI (Đạt mốc Go-Live v0.1).

---

### Cụm tính năng 4: Cấu Trúc Cha–Con, Quan Hệ Phụ Thuộc (Blockers) & Nhãn Phân Loại
* **Thời gian & Cột mốc:** Tháng 2 · Tuần 5–6 · Mục tiêu **v0.2 Control Tower**
* **Mục tiêu cụm nghiệp vụ:** Mô hình hoá cấu trúc phân rã công việc và ràng buộc thứ tự thực thi để nhiều AI Agent hoạt động song song không giẫm chân nhau.

#### [F4.1] Hệ thống Nhãn Phân loại Cấp Dự án (Project Labels) & Bộ lọc Đa Nhãn
* **Mục tiêu tóm tắt:** Chuẩn hoá thẻ phân loại thành phần kỹ thuật (#api, #web, #contracts, #security) cho cả Agent tự gắn nhãn lẫn người xem lọc nhanh.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.1 & F2.3 (Work Items CRUD)
* **Tác nhân & Phân quyền:** Project Admin (Quản lý danh mục nhãn), Contributor/Bot (Gắn nhãn), Viewer (Lọc xem)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Trong môi trường monorepo nhiều thành phần (contracts, api, web, ui, mcp), nếu không có thực thể Label chuẩn hoá theo danh mục của Dự án mà để Agent tự gõ chuỗi tự do, dữ liệu sẽ nhanh chóng bị phân mảnh ('API', 'api', 'backend-api'). BA tách riêng F4.1 để thiết lập từ điển nhãn có kiểm soát duy nhất không phân biệt hoa thường trước khi bước sang phân cấp Cha–Con.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `project_labels` lưu danh mục nhãn theo từng Dự án: `name` (1–40 ký tự, ràng buộc duy nhất theo chữ thường `equalsLowercase` trong phạm vi 1 Dự án), `color` (mã màu thuộc tập 10 màu ngữ nghĩa chuẩn của `@repo/contracts`).
  * Bảng nối `work_item_labels` giới hạn tối đa 10 nhãn trên một Công việc; xoá một nhãn khỏi danh mục Dự án tự động gỡ liên kết trên các Công việc cũ mà không xoá Công việc.
  * Mở rộng MCP tools `create_work_item`, `update_work_item` và `list_work_items` cho phép truyền mảng tên nhãn (`labelNames: ['api', 'security']`).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Mục **Nhãn (Labels)** trong Cài đặt Dự án cho phép `Project Admin` tạo, đổi màu và xoá nhãn kèm số lượng Công việc đang sử dụng nhãn đó.
  * Trên cả Bảng Kanban và Danh sách, mỗi thẻ hiển thị tối đa 3 chip màu nhãn (nếu nhiều hơn thu gọn thành `+N` để không làm vỡ chiều cao thẻ).
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Tạo nhãn mới 'Security' khi Dự án đã có nhãn 'security' bị từ chối với lỗi trùng tên (409 Conflict).
  * AC2: Lọc danh sách theo nhiều nhãn trả về đúng tập Công việc thoả mãn điều kiện và tôn trọng phân trang.

---

#### [F4.2] Quan hệ Công việc Cha–Con 1 Cấp (Single-Level Hierarchy) & Thanh Tiến độ Tổng hợp
* **Mục tiêu tóm tắt:** Gom nhóm các ticket thực thi nhỏ dưới một Công việc lớn kèm chỉ số phần trăm hoàn thành tự động tính toán.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.3 (Chi tiết Công việc)
* **Tác nhân & Phân quyền:** AI Agent (Tách việc từ Spec), Mọi Thành viên Dự án (Theo dõi tiến độ)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Khi Designer Agent (claude-code) tách một yêu cầu lớn thành 4–6 tickets (T01..T06), người xem cần một thực thể gom nhóm tự nhiên mà không muốn phải học thêm khái niệm phức tạp kiểu 'Epic vs Story vs Task vs Sub-task'. BA đặt quy tắc bất biến: dùng chung một thực thể Work item duy nhất với liên kết parentId tối đa đúng 1 tầng (Cha → Con), giúp giao diện luôn phẳng, dễ hiểu và tính toán phần trăm hoàn thành chính xác tuyệt đối.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bổ sung cột `parent_id` (nullable UUID, FK tự tham chiếu tới `work_items.id` kèm full index).
  * Ba quy tắc toàn vẹn bắt buộc kiểm tra trong giao dịch có khoá: (1) Cha và Con phải thuộc cùng một Dự án; (2) Công việc đang là Con (`parentId != null`) không được làm Cha của bất kỳ việc nào khác; (3) Công việc đang có Con không được phép gán làm Con của việc khác (khoá cứng độ sâu cây = 1).
  * Công thức tính tiến độ Cha: `finishedCount / activeScopeCount`, trong đó mẫu số loại trừ các Công việc con ở nhóm `Cancelled` để không làm méo tiến độ thực tế.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Trên thẻ Kanban và dòng Danh sách, Công việc cha hiển thị thanh tiến độ thu nhỏ kèm chữ số `3/5`; Công việc con hiển thị nhãn đường dẫn mờ `OPS-25 ›` phía trước tiêu đề.
  * Trong trang chi tiết Công việc cha, hiển thị bảng **Công việc con** đầy đủ trạng thái, người phụ trách, cho phép nhấp nhảy thẳng sang từng việc con.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Thử gán OPS-28 (đang là con của OPS-25) làm cha của OPS-29 bị từ chối với mã lỗi WORK_ITEM_MAX_DEPTH_EXCEEDED (422).
  * AC2: Gán parentId thuộc một Dự án khác trong cùng Workspace bị từ chối 422.

---

#### [F4.3] Quan hệ Phụ thuộc Chặn (Blocks / Blocked By) & Công cụ MCP Lọc Việc Đủ Điều Kiện
* **Mục tiêu tóm tắt:** Ngăn chặn triệt để tình trạng Agent bốc nhầm công việc khi đầu vào tiên quyết chưa hoàn thành.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F4.2 & F3.3 (@repo/mcp)
* **Tác nhân & Phân quyền:** AI Agent (Khai báo & Tra cứu việc sẵn sàng), Người xem (Phát hiện điểm nghẽn)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Nếu chỉ ghi chữ 'Phụ thuộc vào T02' trong phần mô tả văn bản Markdown, các Agent chạy tự động rất dễ đọc sót và bắt tay vào code T03 khi T02 còn chưa merge. BA mô hình hoá quan hệ chặn thành bảng dữ liệu có kiểm tra đồ thị không chu trình (DAG) và xuất ra một MCP tool chuyên biệt (list_ready_work_items) để ép ràng buộc thứ tự ngay từ tầng hệ thống.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `work_item_dependencies` lưu cặp `(blocker_id, blocked_id)` trong cùng một Workspace; không cho phép một Công việc tự chặn chính nó.
  * Thuật toán chống chu trình (Cycle Detection): Trước khi chèn cặp `A chặn B`, kiểm tra duyệt đồ thị trong giao dịch khoá đảm bảo `B` chưa trực tiếp hay gián tiếp chặn `A`; nếu vi phạm trả về mã lỗi `DEPENDENCY_CYCLE_DETECTED`.
  * Một Công việc được coi là **Đang bị chặn (isBlocked = true)** khi tồn tại ít nhất một `blocker` chưa chuyển sang nhóm trạng thái `Finished` hoặc `Cancelled`.
  * Bổ sung MCP tool `list_ready_work_items` chỉ trả về các Công việc thuộc nhóm `Planned`/`Backlog`, chưa có ai nhận (hoặc đã gán cho chính Bot gọi) và có `isBlocked = false`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Hiển thị huy hiệu cảnh báo màu đỏ **⛔ Bị chặn bởi OPS-28** ngay trên thẻ Kanban và dòng Danh sách; khi `OPS-28` vừa chuyển sang `Done`, huy hiệu đỏ này tự động biến mất trên giao diện.
  * Trang chi tiết Công việc có mục **Phụ thuộc** liệt kê rõ 2 chiều: *Đang bị chặn bởi* và *Đang chặn các việc*.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Tạo chuỗi OPS-1 chặn OPS-2, OPS-2 chặn OPS-3, sau đó thêm OPS-3 chặn OPS-1 bị từ chối 422 DEPENDENCY_CYCLE_DETECTED.
  * AC2: Ngay khi OPS-28 chuyển sang Done, gọi list_ready_work_items lập tức trả về OPS-29.

---

### Cụm tính năng 5: Hộp Thư Điều Phối 'Cần Bạn Quyết Định' & Luồng Hoạt Động Trực Tiếp
* **Thời gian & Cột mốc:** Tháng 2 · Tuần 6–7 · Mục tiêu **v0.2 Control Tower**
* **Mục tiêu cụm nghiệp vụ:** Xây dựng cơ chế Human-in-the-Loop chuẩn mực để không một AI Agent nào bị treo chờ con người mà chủ dự án không hay biết.

#### [F5.1] Trạng thái Yêu cầu Chú ý (Attention Protocol) & Hộp thư Triage Toàn Workspace
* **Mục tiêu tóm tắt:** Chuẩn hoá tín hiệu 'Xin ý kiến / Báo kẹt / Xin duyệt' từ mọi Dự án gom về ngay đầu trang chủ Workspace.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F3.2 & F3.3 (Comments & MCP)
* **Tác nhân & Phân quyền:** AI Agent (Phát tín hiệu), Workspace Admin / Project Admin (Quan sát điều phối)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Quy tắc vận hành trong AGENTS.md yêu cầu rõ: 'Stuck twice on the same error, or a ticket is unclear: stop and tell the user'. Nếu Agent chỉ đổi trạng thái công việc hoặc viết comment bình thường, thông tin đó sẽ bị chìm nghỉm khi bạn có 5 dự án chạy song song. BA thiết kế riêng thuộc tính AttentionState tách biệt hoàn toàn với State công việc (vì một việc đang In Progress vẫn có thể ở trạng thái Cần xin ý kiến) để gom chính xác mọi điểm nghẽn chờ người thật về một hộp thư duy nhất.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bổ sung nhóm cột chú ý trên `work_items`: `attention_state` (`none` | `needs_decision` | `agent_stuck` | `ready_for_approval`), `attention_summary` (tối đa 500 ký tự), `attention_requested_at`, `attention_requested_by_id`.
  * Cung cấp MCP tool `request_human_attention`: đồng thời cập nhật cờ chú ý trên Công việc, ghi 1 sự kiện vào `WorkItemActivity` và đăng chi tiết câu hỏi vào `WorkItemComment` trong cùng 1 transaction.
  * Endpoint tổng hợp `GET /api/workspaces/:slug/attention-inbox` chỉ trả về các Công việc có `attention_state != 'none'` thuộc những Dự án mà người đang đăng nhập có quyền đọc thông qua `ProjectAccessResolver`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Đặt khối **Hộp thư 'Cần Bạn Quyết Định'** ngay trên đầu trang chủ Workspace (phía trên danh sách Dự án); khi không có việc nào chờ duyệt, thu gọn thành một dải thông báo xanh nhẹ nhàng *'✓ Toàn bộ đội ngũ AI Agent đang vận hành thông suốt'*.
  * Phân màu ngữ nghĩa rõ ràng cho 3 loại tín hiệu: Đỏ (`Agent báo kẹt`), Vàng (`Xin chốt phương án thiết kế`), Xanh lá (`Chờ xác nhận cho phép Merge / Release`) kèm đồng hồ đếm thời gian Agent đã phải chờ.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Thành viên không thuộc Dự án riêng tư SECRET khi mở Hộp thư Workspace tuyệt đối không nhìn thấy yêu cầu xin ý kiến của SECRET.
  * AC2: Gọi request_human_attention với tóm tắt rỗng hoặc >500 ký tự bị chặn bởi DTO Validation.

---

#### [F5.2] Luồng Phản hồi Quyết định & Mở khoá Nhanh 1 Chạm (Inline Attention Resolution)
* **Mục tiêu tóm tắt:** Cho phép chủ dự án chốt phương án ngay tại Hộp thư Triage, tự động lưu bằng chứng quyết định và giải phóng Agent tức thì.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F5.1 (Attention Inbox) & F3.2 (Comments)
* **Tác nhân & Phân quyền:** Workspace Admin, Project Admin, Contributor (Người ra quyết định)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Mặc dù giao diện ưu tiên 'UI để xem', nhưng phân tích trải nghiệm người dùng của BA chỉ ra rằng tại nút giao Quyết định của Con người, nếu người dùng đọc câu hỏi trên Web UI rồi lại phải mở terminal hay chuyển qua 3–4 trang mới gửi được câu trả lời thì luồng điều phối sẽ bị đứt gãy. Tách F5.2 để thiết kế giao dịch nguyên tử 'Trả lời + Gỡ cờ chờ' ngay trên một thẻ duy nhất, biến 10% tương tác ít ỏi của con người thành trải nghiệm đắt giá nhất.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Endpoint `POST .../work-items/:number/resolve-attention` yêu cầu quyền tối thiểu `project.workitems.update` (chỉ người có thẩm quyền trong Dự án mới được chốt quyết định mở khoá cho Agent; `Viewer` và `Commenter` không được gỡ cờ điều phối).
  * Xử lý đồng thời (Concurrency): Khoá bản ghi Công việc trong transaction; nếu hai quản trị viên cùng bấm trả lời một lúc, người thứ hai nhận thông báo rõ ràng rằng yêu cầu đã được giải quyết kèm nội dung quyết định vừa chốt.
  * Tự động định dạng bản ghi `WorkItemComment` với tiền tố cấu trúc rõ ràng để khi AI Agent đọc lại qua `get_work_item` sẽ nhận diện ngay đây là quyết định chính thức của con người.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Cung cấp nút bấm nhanh **'✓ Đồng ý theo đề xuất'** (điền sẵn mẫu xác nhận chuẩn) hoặc gõ ghi chú chỉ đạo ngắn trên cùng một dòng rồi nhấn `Enter`.
  * Sau khi gửi thành công, thẻ trượt mượt khỏi Hộp thư chờ và cập nhật tức thì bộ đếm trên tiêu đề mà không tải lại toàn trang.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Vai trò Viewer hoặc Commenter gọi API resolve-attention bị chặn 403 Forbidden.
  * AC2: Sau khi chốt quyết định, mở trang chi tiết OPS-27 thấy đầy đủ cả dòng Comment quyết định lẫn dòng Activity 'Đã giải quyết yêu cầu xin ý kiến'.

---

#### [F5.3] Bảng Nhịp đập Đội ngũ Agent (Agent Roster Pulse) & Luồng Sự kiện Toàn Workspace
* **Mục tiêu tóm tắt:** Hiển thị bức tranh hoạt động thời gian thực của toàn bộ đội ngũ AI Agent xuyên suốt các Dự án trên một khung nhìn duy nhất.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F1.1 (Bot Accounts) & F3.1 (Activity Log)
* **Tác nhân & Phân quyền:** Mọi Thành viên Workspace (Xem phạm vi các Dự án mình có quyền)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Khi vận hành nhiều Dự án trong cùng một Workspace, người quản lý cần một bảng quan sát trung tâm mà không vi phạm quy tắc bảo mật cốt lõi của CONTEXT.md ('Dự án là riêng tư: Members và Guests chỉ thấy những Dự án họ được thêm vào'). BA thiết kế cơ chế truy vấn luồng sự kiện theo con trỏ tăng dần (cursor-based incremental polling) lọc nghiêm ngặt qua danh sách Dự án được cấp quyền để vừa nhẹ cho PostgreSQL, vừa bảo mật tuyệt đối.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Endpoint `GET /api/workspaces/:slug/live-feed?afterActivityId=...&limit=30` đầu tiên xác định tập `accessibleProjectIds` của người gọi, sau đó chỉ lấy các bản ghi `WorkItemActivity` mới hơn con trỏ `afterActivityId` thuộc tập dự án đó.
  * Tổng hợp trạng thái hiện tại của từng tài khoản `is_bot = true` trong Workspace: suy diễn trạng thái (`Đang thực thi` nếu có Công việc ở nhóm `Active` và có hoạt động trong 30 phút qua; `Chờ quyết định` nếu đang gắn `attentionState != none`; ngược lại là `Đang rảnh`).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Bố trí ngay trên trang chủ Workspace bên cạnh danh sách Dự án: một hàng thẻ **Nhịp đập Đội ngũ Agent** và cột **Luồng hoạt động trực tiếp**.
  * Mỗi dòng sự kiện có liên kết bấm nhảy thẳng tới đúng Công việc hoặc bình luận vừa phát sinh; tự động tạm dừng polling khi cửa sổ trình duyệt thu nhỏ.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Khi không có sự kiện mới phát sinh, gọi live-feed với afterActivityId hiện tại trả về mảng rỗng nhẹ nhàng trong < 15ms.
  * AC2: Người dùng chỉ thuộc Dự án A không bao giờ thấy hoạt động của Bot đang làm bên Dự án riêng tư B.

---

### Cụm tính năng 6: Bảng Điều Khiển OpenSpec & Bằng Chứng Kiểm Định (OpenSpec Control Tower)
* **Thời gian & Cột mốc:** Tháng 2 · Tuần 7–8 · Mục tiêu **Go-Live v0.2**
* **Mục tiêu cụm nghiệp vụ:** Số hoá toàn bộ quy trình 9 bước OpenSpec (Designer → Coder → Gate → Reviewer → Release) lên giao diện quan sát trung tâm.

#### [F6.1] Thực thể Đồng bộ OpenSpec Change & Giao diện Liên kết Change ↔ Công việc
* **Mục tiêu tóm tắt:** Thiết lập cầu nối một chiều an toàn từ nhánh Git / quy trình OpenSpec lên cơ sở dữ liệu của OpenPlany.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F1.3 (PAT) & F4.2 (Công việc Cha)
* **Tác nhân & Phân quyền:** Designer/Coder/Reviewer Agent qua MCP/CLI, Thành viên Dự án xem

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Một nguyên tắc an ninh sống còn khi thiết kế Backend là không bao giờ cho phép container API truy cập ổ đĩa mã nguồn hay chạy lệnh git/python shell trực tiếp. Vì vậy, BA tách F6.1 để định nghĩa giao thức đẩy (Push Sync Contract) hoàn toàn idempotent: các skill của Designer, Coder, Reviewer sau khi chạy gate.py trên máy trạm sẽ gọi MCP tool sync_openspec_change để cập nhật bản ghi trạng thái lên OpenPlany.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `openspec_changes` gắn với Dự án: `changeSlug` (khớp mẫu `^[0-9]{4}-[a-z0-9-]+$`, duy nhất trong Dự án), `title`, `riskScore` (số nguyên 1–10), `currentStep` (enum 9 bước chuẩn của `openspec/README.md`), `branchName`, `prUrl` (chỉ chấp nhận URL `https://` hợp lệ), `approvedAt`.
  * Lệnh `PUT .../openspec-changes/:changeSlug` hoạt động theo cơ chế Upsert an toàn (chưa có thì tạo mới, có rồi thì cập nhật trạng thái mới nhất) và liên kết danh sách các Công việc thuộc Change đó.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Trong trang chi tiết của bất kỳ Công việc nào có liên kết với một OpenSpec Change, hiển thị hộp **Hồ sơ OpenSpec** cho biết ngay mã nhánh Git, điểm rủi ro `Risk N/10` và bước hiện tại trong quy trình 9 bước.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Truyền riskScore=0 hoặc 11 hoặc changeSlug chứa ký tự đặc biệt '../' bị chặn ngay ở tầng DTO Validation (400).
  * AC2: Gọi lặp lại PUT sync_openspec_change 5 lần với cùng dữ liệu không tạo bản ghi trùng lặp.

---

#### [F6.2] Bảng Điều khiển Tiến trình 9 Bước OpenSpec & Chứng thực Cổng Kiểm định (GATE PASS)
* **Mục tiêu tóm tắt:** Hiển thị trực quan toàn bộ dây chuyền sản xuất phần mềm từ lúc Đề xuất (Proposal) tới lúc Mở PR lên Production.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F6.1 (OpenSpec Change Entity)
* **Tác nhân & Phân quyền:** AI Agents (Đẩy kết quả Gate/Review), Chủ dự án & Thành viên (Giám sát chất lượng)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Trong quy trình đặc thù của bạn, mỗi bước chuyển giao giữa Designer, Coder và Reviewer đều bắt buộc có chữ ký GATE PASS từ gate.py (verify-spec, verify-coder, verify-review, verify-archive). BA tách F6.2 thành một bảng điều khiển chuyên dụng kèm nhật ký bất biến các lần chạy Gate để bạn nhìn ngay thấy Change nào đã đủ điều kiện an toàn để cho phép gộp vào develop hay mở PR lên production.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `openspec_gate_runs` gắn `@AppendOnly()` ghi nhận từng lần kiểm định: `gateStage` (`verify-spec` | `verify-coder` | `verify-review` | `verify-archive`), `outcome` (`PASS` | `FAIL`), `reviewVerdict` (`APPROVED` | `CHANGES_REQUESTED` | null), `reviewRound` (số nguyên ≥ 1), `commitSha` (40 ký tự hex), `summary`.
  * Tự động phân loại mức độ nghiêm ngặt hiển thị theo đúng thang điểm của `openspec/config.yaml`: `Risk 1–4` (Light), `Risk 5–8` (Normal), `Risk 9–10` (Strict).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Thêm mục điều hướng **OpenSpec** trên thanh bên (Sidebar) của mỗi Dự án sử dụng `SidebarNavItem` chuẩn.
  * Thanh tiến trình trực quan làm nổi bật chặng hiện tại bằng màu Đen-Vàng thương hiệu; các Change bị `GATE FAIL` hoặc `CHANGES_REQUESTED` nổi viền đỏ/vàng để thấy ngay vòng lặp sửa lỗi giữa Coder và Reviewer.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Mọi bản ghi kết quả chạy cổng kiểm định đều gắn chặt với commitSha cụ thể và bất biến (@AppendOnly).
  * AC2: Lọc danh sách Changes theo trạng thái 'Đang chạy' vs 'Đã lưu trữ/Phát hành' hoạt động chính xác.

---

#### [F6.3] Trình Đọc Hồ Sơ Đặc Tả & Báo Cáo Kiểm Định OpenSpec 5 Tabs Trên Web UI
* **Mục tiêu tóm tắt:** Đọc trực tiếp proposal, analysis (A1/Q1), test-cases (TC01), verification và review ngay trên trình duyệt mà không cần mở IDE.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F6.1 & F6.2
* **Tác nhân & Phân quyền:** AI Agents (Đồng bộ nội dung hồ sơ), Chủ dự án & Thành viên (Đọc thẩm định)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Khi bạn duyệt một thiết kế ở Bước 2 (analysis.md + test-cases.md) hoặc kiểm tra vòng Review cuối trước khi bấm Merge PR trên GitHub, việc phải mở máy tính có cài IDE, fetch nhánh change/NNNN-* rồi mở từng file Markdown rất bất tiện (nhất là khi xem trên laptop khác hoặc máy tính bảng). BA tách F6.3 để biến OpenPlany thành phòng đọc hồ sơ thẩm định hoàn chỉnh ngay trên Web.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `openspec_artifacts` lưu bản chụp Markdown mới nhất theo cặp khoá duy nhất `(changeId, artifactKind)` với 5 loại cố định: `proposal`, `analysis`, `test_cases`, `verification`, `review`.
  * Giới hạn dung lượng mỗi tài liệu Markdown tối đa `256 KB` để chống tấn công làm phình bộ nhớ DB; kèm mã băm nội dung và `syncedAt`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Nhấp vào bất kỳ dòng Change nào trên bảng **OpenSpec Pipeline** mở giao diện đọc 5 tab tương ứng 5 tài liệu chuẩn; các tab chưa tới bước tạo (ví dụ đang ở Bước 2 chưa có `verification.md`) hiển thị trạng thái mờ rõ ràng.
  * Sử dụng `MarkdownPreview` hỗ trợ hiển thị đẹp các bảng dữ liệu (Data rules table, danh sách Test Cases `TC01..TCnn`) và tô nổi các dòng `**Risk:**`, `**Confirmed:**`, `**Approved:**`.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Tải lên một artifact vượt quá 256 KB bị từ chối với lỗi 413/400 rõ ràng.
  * AC2: Mọi đường dẫn nguy hiểm dạng javascript: bên trong nội dung Markdown đồng bộ lên đều bị vô hiệu hoá bởi safeUrlTransform.

---

### Cụm tính năng 7: Cột Mốc, Lộ Trình & Dự Báo Ngày Về Đích Tự Động (Milestone Forecasting)
* **Thời gian & Cột mốc:** Tháng 3 · Tuần 9–10 · Mục tiêu **v1.0 Production**
* **Mục tiêu cụm nghiệp vụ:** Chuyển hoá dữ liệu lịch sử thực thi thật của đội ngũ AI Agent thành hệ thống dự báo tiến độ cột mốc khách quan, minh bạch.

#### [F7.1] Quản lý Cột mốc Dự án (Project Milestones) & Trục Thời gian Lộ trình Chỉ đọc
* **Mục tiêu tóm tắt:** Gom nhóm các đợt phát hành lớn theo ngày mục tiêu chuẩn hoá theo đúng Múi giờ Dự án (Project Timezone).
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.3 (Công việc) & Project Timezone sẵn có
* **Tác nhân & Phân quyền:** Project Admin / Designer Agent (Tạo & gắn việc), Thành viên Dự án (Quan sát)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
CONTEXT.md đã định nghĩa rõ khái niệm 'Project timezone' là múi giờ dùng để đọc mọi ngày hẹn và ngày cột mốc ('milestone dates, today'). BA tách F7.1 làm nền tảng dữ liệu cột mốc trước tiên để cố định quy tắc diễn giải ngày đích theo múi giờ dự án và gắn kết tập Công việc vào cột mốc mà chưa trộn lẫn thuật toán thống kê dự báo.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `project_milestones` lưu: `projectId`, `name` (1–120 ký tự, duy nhất trong Dự án), `description`, `targetDate` (kiểu `date` thuần không kèm giờ, được hiểu theo `Project timezone` hiệu lực), `status` (`open` | `completed`).
  * Thêm cột `milestone_id` (nullable UUID, FK + full index) trên bảng `work_items`; một Công việc tại một thời điểm thuộc tối đa 1 Cột mốc.
  * Mở rộng MCP tools `list_milestones`, `upsert_milestone` và tham số lọc `milestoneId` trong `list_work_items`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Màn hình **Cột mốc (Milestones)** sắp xếp các cột mốc đang mở theo `targetDate ASC`, hiển thị rõ múi giờ đang áp dụng, thanh tiến độ phần trăm và số lượng Công việc còn lại.
  * Nhấp vào một thẻ Cột mốc mở danh sách lọc sẵn toàn bộ các Công việc thuộc Cột mốc đó.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: So sánh trạng thái quá hạn của targetDate luôn lấy ngày 'hôm nay' theo Project timezone (hoặc Workspace timezone nếu dự án kế thừa), không phụ thuộc giờ máy chủ UTC.
  * AC2: Xoá một Cột mốc chỉ gỡ milestone_id = null trên các Công việc liên quan, tuyệt đối không xoá Công việc.

---

#### [F7.2] Động cơ Thống kê Thông lượng Thực tế & Dự báo Ngày Hoàn thành (Velocity Forecast Engine)
* **Mục tiêu tóm tắt:** Tự động nội suy ngày về đích dự kiến dựa trên tốc độ đóng việc thật sự của đội ngũ AI Agent trong 14 ngày gần nhất.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F7.1 (Milestones) & F3.1 (Activity Log)
* **Tác nhân & Phân quyền:** Hệ thống tự tính toán, Chủ dự án & Agent tra cứu

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Nhiều công cụ dự báo bằng 'AI hộp đen' đưa ra một ngày hoàn thành mà không giải thích vì sao, khiến người quản lý không dám tin. Với tư duy BA thực dụng, công thức dự báo phải hoàn toàn minh bạch, kiểm chứng được bằng toán học đơn giản từ bảng WorkItemActivity, xử lý sạch trường hợp dữ liệu ít ở tuần đầu khởi chạy (cold-start) và trường hợp một công việc bị mở lại (reopened).

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Đo thông lượng ròng hằng ngày (`netDailyThroughput`) trong cửa sổ 14 ngày gần nhất: số Công việc của Dự án chuyển vào `State group = Finished` trừ đi số Công việc bị kéo ngược từ `Finished` trở lại trạng thái chưa xong.
  * Xử lý biên khi chưa đủ dữ liệu (Cold-start): Nếu Dự án mới chạy < 3 ngày hoặc thông lượng ròng ≤ 0, hệ thống trả về trạng thái `INSUFFICIENT_VELOCITY_DATA` thay vì chia cho 0 hoặc đoán ngày vô nghĩa.
  * Phân loại sức khoẻ tự động: `ON_TRACK` (ngày dự báo P50 ≤ `targetDate`), `AT_RISK` (vượt `targetDate` từ 1–3 ngày), `OFF_TRACK` (vượt > 3 ngày).
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Hiển thị song song 3 con số rõ ràng: **Ngày mục tiêu**, **Ngày dự báo trung vị (P50)** và **Ngày dự báo thận trọng (P85)** kèm huy hiệu sức khoẻ màu Xanh / Vàng / Đỏ.
  * Luôn hiển thị dòng thuyết minh ngắn giải thích rõ số việc còn lại và tốc độ trung bình/ngày để chủ dự án hiểu ngay cơ sở con số.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Dự án mới tạo chưa có công việc nào hoàn thành hiển thị nhãn 'Đang thu thập dữ liệu tốc độ' rõ ràng, tuyệt đối không sinh lỗi NaN/Infinity.
  * AC2: Một công việc chuyển sang Done rồi mở lại Todo rồi lại sang Done chỉ được tính ròng là 1 đơn vị hoàn thành.

---

#### [F7.3] Biểu đồ Burn-up Kiểm soát Phình Phạm vi & Rada Điểm mặt Công việc Gây Trễ
* **Mục tiêu tóm tắt:** Phát hiện tức thì hiện tượng đẻ thêm việc giữa chừng (Scope Creep) và chỉ đích danh những Công việc đang làm chậm cả cột mốc.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F7.2 (Forecast Engine) & F4.3 (Blockers)
* **Tác nhân & Phân quyền:** Chủ dự án, Project Admin (Giám sát rủi ro tiến độ)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Biểu đồ Burndown (đường đi xuống) thường che giấu nguyên nhân trễ hạn: người xem không phân biệt được đội Agent làm chậm hay do liên tục nhét thêm việc mới vào cột mốc. BA chọn biểu đồ Burn-up (tách riêng đường Tổng phạm vi ở trên và đường Đã hoàn thành đi lên ở dưới) kết hợp bảng Rada tự động điểm mặt các việc có dấu hiệu bất thường để bạn can thiệp đúng chỗ.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Tổng hợp chuỗi dữ liệu theo ngày từ lúc tạo Cột mốc tới hiện tại: đường `totalScope` (số Công việc thuộc Cột mốc không bị `Cancelled` tính tới cuối mỗi ngày) và đường `completedScope`.
  * Quy tắc phát hiện Công việc gây nghẽn (Bottleneck Heuristics): Liệt kê tối đa 5 Công việc chưa xong thuộc Cột mốc thoả một trong hai điều kiện: (1) Thời gian nằm liên tục ở nhóm `Active` vượt quá `2 × medianCycleTime`, hoặc (2) Đang trực tiếp chặn ≥ 2 Công việc khác trong cùng Cột mốc.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Vẽ biểu đồ Burn-up bằng SVG thuần nhẹ và sắc nét (không cần cài thư viện biểu đồ nặng hàng trăm KB), đánh dấu rõ những ngày có đường Tổng phạm vi nhảy bậc tăng lên.
  * Khung **Rada Điểm Nghẽn** nằm ngay cạnh biểu đồ để bạn nhấp thẳng vào Công việc đang ngâm lâu kiểm tra xem Agent gặp vấn đề gì.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Khi thêm 2 Công việc mới vào Cột mốc hôm nay, đường totalScope nhảy tăng thêm 2 đơn vị tại ngày hôm nay trong khi lịch sử các ngày trước giữ nguyên chính xác.
  * AC2: Công việc vừa hoàn thành lập tức biến mất khỏi danh sách Rada Điểm Nghẽn.

---

### Cụm tính năng 8: Kho Tài Liệu & Spec Chỉ Đọc Do Agent Biên Soạn (Read-Only Knowledge Wiki)
* **Thời gian & Cột mốc:** Tháng 3 · Tuần 10–11 · Mục tiêu **v1.0 Production**
* **Mục tiêu cụm nghiệp vụ:** Xây dựng kho tri thức kỹ thuật sống động gắn liền với từng Công việc: AI Agent biên soạn Markdown qua MCP, Con người đọc và kiểm tra thay đổi trên Web.

#### [F8.1] Cây Trang Tài liệu Markdown (Project Docs Tree) & Bộ Công cụ MCP Biên soạn Wiki
* **Mục tiêu tóm tắt:** Tổ chức tài liệu kiến trúc, ADR và sổ tay vận hành theo cấu trúc thư mục 3 cấp gọn gàng ngay trong từng Dự án.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F3.3 (@repo/mcp) & MarkdownPreview sẵn có
* **Tác nhân & Phân quyền:** AI Agent (Biên soạn/Cập nhật qua MCP), Thành viên Dự án (Đọc tài liệu)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Nếu cố làm trình soạn thảo khối (Block Editor) cho phép nhiều người đặt con trỏ gõ cùng lúc, riêng tính năng Wiki sẽ tiêu tốn 2–3 tháng. Dưới góc nhìn BA bám sát tiêu chí AI-Agent-First + UI để xem, việc giới hạn luồng ghi tài liệu qua API/MCP bằng chuẩn Markdown thuần giúp loại bỏ hoàn toàn gánh nặng bộ gõ Frontend, đồng thời giúp các AI Agent đọc và cập nhật kiến trúc dự án với độ chính xác 100%.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `doc_pages` thuộc Dự án: `slug` (chuỗi kebab-case duy nhất trong Dự án), `title` (1–200 ký tự), `parentPageId` (giới hạn chiều sâu cây tối đa 3 cấp để tránh lồng thư mục vô tận), `contentMarkdown` (tối đa 512 KB), `position`.
  * Phân quyền chặt chẽ: Quyền đọc tài liệu theo `@ProjectRead('project.docs.read')`; quyền tạo/cập nhật tài liệu qua MCP tools (`get_doc_tree`, `read_doc_page`, `upsert_doc_page`) theo `@ProjectWrite('project.docs.write')`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Thêm mục **Tài liệu (Docs)** trên thanh điều hướng Dự án mở ra bố cục đọc 3 cột: Cây thư mục bên trái, nội dung bài viết có độ rộng dòng tối ưu cho mắt đọc (65–75 ký tự/dòng) ở giữa, và Mục lục tiêu đề (`H2`, `H3`) tự trích xuất ở bên phải.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Tạo trang tài liệu ở cấp sâu thứ 4 bị từ chối với mã lỗi DOC_TREE_MAX_DEPTH_EXCEEDED (422).
  * AC2: Người dùng chỉ có quyền ở Dự án A không thể đọc bất kỳ trang tài liệu nào của Dự án riêng tư B.

---

#### [F8.2] Bộ Phân tích Tham chiếu Tự động & Liên kết Sống Hai chiều (Doc ↔ Work Item Backlinks)
* **Mục tiêu tóm tắt:** Biến mọi mã công việc nhắc tới trong tài liệu thành chip trạng thái trực tiếp và tự động liệt kê tài liệu liên quan trên trang Công việc.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F8.1 (DocPage) & F2.3 (Work Items)
* **Tác nhân & Phân quyền:** Hệ thống tự động trích xuất khi lưu, Người dùng tra cứu hai chiều

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Nếu Tài liệu và Công việc nằm chung một ứng dụng nhưng không tự hiểu nhau thì chẳng khác nào mở 2 tab riêng lẻ. BA thiết kế bộ trích xuất tham chiếu ngay ở thời điểm Agent ghi trang tài liệu (write-time extraction) để tạo liên kết hai chiều bền vững trong DB mà không bắt Agent phải gọi thêm API gắn link thủ công dễ quên.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Khi lưu `DocPage`, hệ thống quét văn bản Markdown (bỏ qua nội dung nằm bên trong fenced code blocks để tránh bắt nhầm ví dụ mẫu) tìm tất cả chuỗi khớp mẫu `\b([A-Z][A-Z0-9]{1,9})-([1-9][0-9]*)\b`.
  * Đối chiếu các mã tìm được với các Công việc thực tế tồn tại trong cùng Workspace và đồng bộ tập bản ghi vào bảng `work_item_doc_links (work_item_id, doc_page_id)`.
  * Bảo mật hiển thị chéo Dự án: Nếu trang tài liệu ở Dự án A nhắc tới mã `SEC-05` của Dự án riêng tư B mà người đang đọc không có quyền vào B, chip chỉ hiển thị dạng chữ thuần `SEC-05`, tuyệt đối không tiết lộ tiêu đề hay trạng thái của `SEC-05`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Trên bài viết Tài liệu, các mã Công việc hợp lệ mà người xem có quyền truy cập tự động hiển thị thành chip màu phản ánh trạng thái sống hiện tại (ví dụ xanh lá khi `Done`), di chuột vào xem nhanh tiêu đề, nhấp vào mở ngay Công việc.
  * Trên cột phải của trang chi tiết Công việc, hiển thị danh sách **Tài liệu tham chiếu** dẫn ngược về các trang Wiki liên quan.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Agent sửa nội dung bài viết xoá nhắc tới OPS-21 → liên kết ngược giữa bài viết đó và OPS-21 tự động được dọn sạch.
  * AC2: Kiểm tra bảo mật chéo dự án xác nhận không rò rỉ tiêu đề/trạng thái của dự án người đọc không có quyền.

---

#### [F8.3] Lịch sử Phiên bản Tài liệu Bất biến (Doc Revisions) & Giao diện So sánh Thay đổi (Diff View)
* **Mục tiêu tóm tắt:** Kiểm toán minh bạch từng dòng nội dung mà AI Agent vừa thêm, sửa hoặc xoá giữa các phiên bản tài liệu.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F8.1 (DocPage)
* **Tác nhân & Phân quyền:** Hệ thống tự chụp phiên bản khi Agent sửa, Người xem đối chiếu thay đổi

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Khi giao quyền cho LLM tự động cập nhật Wiki, rủi ro lớn nhất mà mọi BA và Tech Lead lo ngại là 'LLM âm thầm tóm tắt làm rơi mất một quy tắc nghiệp vụ quan trọng trong bài cũ'. Lưu bản chụp phiên bản bất biến và cung cấp màn hình xem Diff theo từng dòng giải quyết triệt để nỗi lo này mà không cần cơ chế khôi phục phức tạp.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Bảng `doc_revisions` gắn `@AppendOnly()` lưu: `docPageId`, `revisionNumber` (đếm tăng tuần tự từ 1 cho mỗi trang), `titleSnapshot`, `contentSnapshot`, `changeSummary` (tối đa 300 ký tự do Agent truyền khi gọi `upsert_doc_page`), `authorId`, `createdAt`.
  * Nếu lệnh `upsert_doc_page` gửi nội dung giống hệt phiên bản hiện tại (no-op) thì không tăng số `revisionNumber`.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Thanh tiêu đề bài viết hiển thị số phiên bản hiện tại (`v4`), tên Agent cập nhật gần nhất và nút **Xem lịch sử & Diff**.
  * Chế độ xem Diff hiển thị rõ từng dòng xoá (nền đỏ nhạt, dấu `-`) và dòng thêm mới (nền xanh lá nhạt, dấu `+`) giữa bất kỳ hai phiên bản nào được chọn.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Hai Agent cùng cập nhật một trang tài liệu đồng thời được tuần tự hoá qua khoá dòng trang, đảm bảo revisionNumber tăng liên tục không trùng và không mất bản ghi lịch sử nào.
  * AC2: Dữ liệu trong doc_revisions tuân thủ nghiêm ngặt @AppendOnly.

---

### Cụm tính năng 9: Tìm Kiếm Không Dấu ⌘K, Thống Kê Hiệu Suất Agent & Self-Host 1 Lệnh
* **Thời gian & Cột mốc:** Tháng 3 · Tuần 11–12 · Mục tiêu **Go-Live v1.0**
* **Mục tiêu cụm nghiệp vụ:** Hoàn thiện tốc độ tra cứu tức thời, bảng đo lường chất lượng đội ngũ AI và đóng gói triển khai Production khép kín.

#### [F9.1] Tìm kiếm Toàn cục ⌘K Hỗ trợ Tiếng Việt Không Dấu (PostgreSQL FTS + unaccent)
* **Mục tiêu tóm tắt:** Nhảy thẳng tới bất kỳ Công việc, Tài liệu Spec hay OpenSpec Change nào trong chưa đầy 200ms chỉ bằng bàn phím.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F2.1, F6.1, F8.1 & Extension unaccent sẵn có
* **Tác nhân & Phân quyền:** Mọi Người dùng đã đăng nhập (Lọc chặt theo quyền Dự án)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Kiểm tra danh sách migrations hiện có của dự án cho thấy tệp 1791610400000-EnableUnaccent.ts đã bật sẵn extension unaccent trên PostgreSQL! Dưới góc độ BA & Kiến trúc hệ thống, tận dụng ngay PostgreSQL GIN Index + unaccent giúp hỗ trợ gõ tiếng Việt không dấu cực nhạy mà không phải kéo thêm Elasticsearch hay Meilisearch làm phức tạp việc tự vận hành (self-host).

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Nhận diện thông minh mẫu truy vấn: Nếu chuỗi tìm kiếm khớp định dạng mã trực tiếp (ví dụ `OPS-12` hoặc `0014`), ưu tiên khớp chính xác `exact match` lên đầu kết quả trước khi chạy tìm kiếm toàn văn.
  * Sử dụng hàm chuẩn hoá bỏ dấu tiếng Việt (`unaccent`) trên cả dữ liệu đánh chỉ mục và từ khoá truy vấn; giới hạn kết quả trả về tối đa 5 mục mỗi nhóm (`Work items`, `Docs`, `OpenSpec Changes`, `Projects`) để thời gian phản hồi luôn < 200ms.
  * Áp dụng bộ lọc `accessibleProjectIds` ngay trong câu truy vấn TypeORM để tuyệt đối không làm lộ sự tồn tại của dữ liệu thuộc Dự án riêng tư khác.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Nhấn tổ hợp phím `⌘K` (macOS) hoặc `Ctrl+K` (Windows/Linux) ở bất kỳ màn hình nào mở ngay hộp tìm kiếm nổi, hỗ trợ di chuyển bằng phím `↑` `↓` và nhấn `Enter` để mở trang đích.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Gõ 'phan quyen dong' tìm ra chính xác trang tài liệu có tiêu đề 'Mô hình Phân quyền Động'.
  * AC2: Truyền chuỗi truy vấn quá dài (>120 ký tự) hoặc rỗng được xử lý an toàn không gây tải DB.

---

#### [F9.2] Bảng Thống kê Hiệu suất Đội ngũ AI Agent & Chỉ số Chất lượng Bàn giao (Agent Insights)
* **Mục tiêu tóm tắt:** Cung cấp 4 thước đo thực chất giúp đánh giá tốc độ thực thi, chất lượng vượt qua Review vòng đầu và phát hiện việc bị bỏ quên.
* **Điều kiện tiên quyết / Phụ thuộc:** Phụ thuộc F3.1 (Activity), F6.2 (Gate Runs)
* **Tác nhân & Phân quyền:** Workspace Admin, Project Admin (Đánh giá & tối ưu quy trình Agent)

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
Các bảng Dashboard màu mè thường bày ra hàng chục biểu đồ tròn vô bổ không giúp ra quyết định. Dưới góc nhìn BA, bạn chỉ cần đúng 4 thước đo hành động được (Actionable Metrics): Tốc độ đóng việc (Cycle Time), Chất lượng code của Coder qua tỷ lệ qua cổng Reviewer ngay vòng đầu (First-Pass Review Rate — nếu giảm nghĩa là cần bổ sung bài học vào openspec/lessons.md!), Thời gian phản hồi của chính con người, và Danh sách việc bị bỏ quên.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Hỗ trợ chọn khung thời gian thống kê cố định (`7d`, `30d`, `90d`) tính trên tập Dự án mà người xem có quyền đọc.
  * Định nghĩa chuẩn từng chỉ số để không sai lệch cách hiểu: (1) `Cycle Time` = trung vị khoảng thời gian từ lần đầu tiên Công việc bước vào nhóm `Active` tới lần cuối chuyển sang `Finished`; (2) `First-Pass Review Rate` = tỷ lệ Change có bản ghi `verify-review` vòng 1 đạt ngay `APPROVED`; (3) `Stale Items` = Công việc đang ở `Active` quá 72 giờ không phát sinh thêm Activity hay Comment nào.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Màn hình **Insights** chỉ đọc trình bày gọn trên một khung nhìn duy nhất không cần cuộn dài: 4 thẻ KPI trên cùng, bảng sản lượng theo từng Agent ở giữa và danh sách việc bỏ quên bấm mở trực tiếp ở dưới.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Sử dụng trung vị (Median) thay vì trung bình cộng (Mean) cho Cycle Time để một công việc ngoại lệ treo qua kỳ nghỉ cuối tuần không làm sai lệch toàn bộ chỉ số.
  * AC2: Toàn bộ số liệu khớp 100% với tập dữ liệu gốc trong Activity Log và Gate Runs.

---

#### [F9.3] Đóng gói Container cho Web App, Production Docker Compose & Kịch bản Sao lưu Tự động
* **Mục tiêu tóm tắt:** Hoàn thiện mảnh ghép hạ tầng cuối cùng để triển khai toàn bộ OpenPlany lên máy chủ dùng thật an toàn chỉ với 1 câu lệnh.
* **Điều kiện tiên quyết / Phụ thuộc:** Hoàn thiện toàn bộ chuỗi tính năng v1.0
* **Tác nhân & Phân quyền:** Instance Owner / Quản trị viên vận hành Self-Host

**1. Lý do & Cơ sở nghiệp vụ (Góc nhìn BA):**  
AGENTS.md mục 3 ghi rõ thực trạng hiện tại: đã có apps/api/Dockerfile nhưng 'No web Dockerfile yet'. Nếu thiếu Dockerfile cho Web, cấu hình reverse-proxy đồng nhất Origin và cơ chế sao lưu PostgreSQL tự động, bạn sẽ rất ngại đưa dữ liệu dự án thật lên dùng hằng ngày vì sợ mất dữ liệu hoặc lỗi nâng cấp. F9.3 khoá trọn vẹn điều kiện vận hành Production thực tế.

**2. Đặc tả tính năng chi tiết:**
* **Quy tắc nghiệp vụ & Luồng Hệ thống / AI Agent:**
  * Xây dựng `apps/web/Dockerfile` đa bước từ thư mục gốc monorepo (`turbo prune @repo/web --docker` → `pnpm install --frozen-lockfile` → `pnpm --filter @repo/web build` → đóng gói sang image Nginx không chạy quyền root).
  * Cấu hình Nginx phục vụ SPA fallback (`try_files $uri /index.html`), nén gzip/brotli và định tuyến nội bộ `/api/` sang dịch vụ `api:3000` kèm chuyển tiếp chuẩn `X-Forwarded-For` và các header an ninh.
  * Tệp `docker-compose.prod.yaml` tách biệt hoàn toàn cổng PostgreSQL khỏi mạng ngoài (chỉ mở bên trong mạng nội bộ Docker), kiểm tra biến môi trường bắt buộc và tích hợp kịch bản sao lưu/khôi phục đã kiểm chứng.
* **Đặc tả giao diện quan sát ("UI để xem" & Tương tác tối giản):**
  * Trang đăng nhập và góc dưới menu tài khoản hiển thị số hiệu phiên bản phát hành (ví dụ `OpenPlany v1.0.0`) đọc từ biến build để người quản trị dễ kiểm chứng sau mỗi lần nâng cấp container.
* **Tiêu chí nghiệm thu cốt lõi (Acceptance Criteria):**
  * AC1: Chạy docker compose -f docker-compose.prod.yaml up -d trên môi trường sạch khởi động thành công cả 3 dịch vụ Healthy, đăng nhập Web và kết nối @repo/mcp qua PAT thông suốt.
  * AC2: Thử nghiệm kịch bản backup rồi restore sang DB trống khôi phục nguyên vẹn 100% Công việc, Lịch sử và Tài liệu.

---

## 3. Hướng Dẫn Chuyển Giao Đặc Tả BA Sang Quy Trình Phát Triển OpenSpec

Với cấu trúc 27 mục đặc tả trên, bạn có thể đưa trực tiếp từng mục (hoặc gom cặp 2–3 mục cùng cụm) cho **Designer Agent (`claude-code`)** làm đầu vào của lệnh `openspec-propose`:

1. **Cột mốc Go-Live sớm bắt buộc giữ vững (Cuối Tháng 1 — Sau `F3.3`):** Hoàn thành từ `F1.1` đến `F3.3` là đủ 100% điều kiện để vận hành thực tế (Dogfooding). Không đẩy bất kỳ tính năng nào của Tháng 2 chen ngang trước khi `F3.3` (`@repo/mcp` v1) chạy thông suốt.
2. **Phân loại mức độ rủi ro OpenSpec (`Risk N/10`) dự kiến theo BA:**
   * **Nhóm Strict Review (`Risk 9/10`):** `F1.1`, `F1.2`, `F1.3` (Định danh Bot, lưu trữ khoá băm PAT, tầng Guard xác thực kép) và `F8.2`, `F9.1` (Kiểm soát chống rò rỉ dữ liệu chéo giữa các Dự án riêng tư khi tìm kiếm/backlink).
   * **Nhóm Normal Review (`Risk 5–8/10`):** Các tính năng đột biến trạng thái, kiểm tra đồ thị không chu trình (`F4.3`), đồng bộ OpenSpec (`F6.1`–`F6.3`), phiên bản tài liệu (`F8.3`) và cấu hình Docker Production (`F9.3`).
   * **Nhóm Light/Normal Review (`Risk 3–5/10`):** Các khung nhìn tổng hợp chỉ đọc (`F2.2`, `F5.3`, `F7.2`, `F7.3`, `F9.2`).
