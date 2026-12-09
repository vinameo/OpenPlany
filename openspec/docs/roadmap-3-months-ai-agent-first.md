# Lộ Trình Sản Phẩm (Product Roadmap) 3 Tháng — OpenPlany
**Định hướng chiến lược:** AI-Agent-First & Giao diện Quan sát ("UI để xem" / Glass-Box Control Tower)  
**Góc nhìn:** Product Owner (10+ năm kinh nghiệm xây dựng sản phẩm B2B SaaS & Developer Tools)  
**Mục tiêu cốt lõi:** Đưa OpenPlany vào sử dụng thực tế (Dogfooding) ngay từ cuối Tháng 1 và đạt bản Production Self-Hosted v1.0 vào cuối Tháng 3.

---

## 1. Chẩn Đoán Hiện Trạng (Điểm Xuất Phát — Tháng 0)

Qua rà soát thực tế mã nguồn hiện tại của **OpenPlany**, dự án đã sở hữu một nền móng kỹ thuật và bảo mật rất vững chắc (thường tốn của các team khác từ 2–3 tháng):

* **Đã hoàn thiện (Sẵn sàng khai thác):**
  * Kiến trúc Monorepo (`@repo/contracts`, `@repo/ui`, `@repo/api` NestJS 12 + TypeORM/PostgreSQL 17, `@repo/web` React 19 + Mantine 9 + TanStack Query 5), hỗ trợ song ngữ Anh/Việt (`en`/`vi`).
  * Hệ thống xác thực Session Cookie, Argon2id, chống brute-force, Re-authentication và quản trị Instance Admin (trang **Người dùng**, ma trận **Vai trò & Quyền** đọc động từ DB).
  * Quản lý đa **Workspace**, **Dự án** riêng tư (`Project ID` bất biến dạng `OPS`, múi giờ dự án, ảnh bìa, chính sách phân quyền `ProjectAccessResolver`).
  * Hệ thống **Trạng thái** (`Backlog`, `Todo`, `In Progress`, `Done`, `Cancelled` + trạng thái tuỳ chỉnh theo 5 loại `State group`), **Mức ưu tiên** (5 mức mặc định).
  * Đã có API `POST` tạo **Công việc** (`Work item`) kèm `idempotencyKey` (rất lý tưởng cho AI Agent gọi lặp an toàn), bộ hiển thị `MarkdownPreview`, bảng `users` đã có sẵn cờ `is_bot`, và PostgreSQL đã bật sẵn extension `unaccent`.

* **Khoảng trống ngăn cản việc đưa vào sử dụng ngay (The Gap to Go-Live):**
  1. **Mù thông tin trên UI:** `ProjectHomePage` hiện đang trả về `null` — tạo xong Công việc chưa có danh sách để xem, chưa mở xem chi tiết hay đọc tiến độ được.
  2. **AI Agent chưa có "cửa chính":** Hiện chỉ có Cookie Auth kèm `OriginGuard` cho trình duyệt; chưa có **Personal Access Token (PAT)** cho CLI/Agent và package `@repo/mcp` vẫn đang ở trạng thái dự kiến.
  3. **Thiếu hộp đen minh bạch (Audit & Context):** Chưa có API cập nhật trạng thái/người phụ trách và dòng thời gian hoạt động (Activity & Comments) để Agent báo cáo kết quả cho con người đọc.

---

## 2. Triết Lý Sản Phẩm: "Lật Ngược Bàn Cờ" Để Ra Mắt Nhanh Gấp 3 Lần

Sai lầm phổ biến nhất khiến các dự án quản lý công việc (kiểu Jira/Linear/Plane) kéo dài 9–12 tháng vẫn chưa dùng được là **đốt 75% nguồn lực Frontend vào các thao tác nhập liệu phức tạp cho con người** (kéo-thả Kanban mượt với xử lý xung đột, trình soạn thảo Rich-Text WYSIWYG đồ sộ kiểu Notion, sửa trực tiếp từng ô trên bảng...).

Với tiêu chí **AI-Agent-First + UI để xem**, chúng ta đảo ngược hoàn toàn bài toán:

1. **Luồng Ghi (Write Path — 90% do AI Agent đảm nhận):** Mọi thao tác tạo Công việc, nhận việc, chuyển trạng thái, ghi báo cáo kiểm thử, cập nhật tài liệu Spec và đồng bộ tiến độ OpenSpec được chuẩn hoá qua **REST API + MCP Server (`@repo/mcp`)** dùng định dạng **Markdown thuần** (ngôn ngữ tự nhiên nhất của LLM).
2. **Luồng Đọc (Read Path — 85% giá trị của Web UI cho Con người):** Giao diện Web được thiết kế như một **Đài chỉ huy trong suốt (Glass-Box Control Tower)**. Bạn mở UI để **quan sát bức tranh toàn cảnh trong 5 giây**: Agent nào đang làm việc gì, tiến độ tới đâu, có việc nào đang bị chặn hoặc chờ bạn ra quyết định không.
3. **Tương tác của Con người trên UI giữ ở mức tối giản (15%):** Chỉ giữ các nút điều hướng/quản trị thật sự cần thiết (cấp/thu hồi Token cho Agent, bấm Phê duyệt / Yêu cầu sửa, hoặc gửi một ghi chú chỉ đạo ngắn bằng Markdown).
4. **Nhịp độ thực thi khả thi:** Vì dự án vận hành theo quy trình kiểm định chặt chẽ 3 Agent của **OpenSpec** (`Proposal` → `Analysis & Test Cases` → `Coder` → `Mutation Gate` → `Reviewer`), lộ trình được thiết kế **đúng 3 tính năng trọng tâm mỗi tháng (tổng 9 tính năng / 12 tuần)** — tốc độ vừa khít để đảm bảo chất lượng Production mà không vỡ kế hoạch.

---

## 3. Lộ Trình Chi Tiết 3 Tháng (9 Tính Năng Cốt Lõi)

### GIAI ĐOẠN 1 — THÁNG 1: Mở Đường Cho Agent & Khung Nhìn Cốt Lõi
> **Mục tiêu cuối Tháng 1 (Cột mốc v0.1 Dogfooding):** Đưa hệ thống lên chạy thật cho chính đội ngũ của bạn. Các AI Agent (`claude-code`, `antigravity-neon`, `antigravity-carbon`) tự kết nối qua MCP để cập nhật công việc; bạn mở Web UI theo dõi toàn bộ dự án.

---

#### Tính năng 1 (Tháng 1 · Tuần 1–2): Định Danh AI Agent & Personal Access Tokens (Bot Accounts + PAT)

* **Lý do (Góc nhìn PO):**
  Hiện tại hệ thống xác thực bằng Session Cookie gắn với trình duyệt và `OriginGuard`. Nếu không có cơ chế Bearer Token chuẩn và định danh tách biệt cho Bot, các AI Agent chạy từ CLI hoặc MCP không thể gọi API một cách hợp pháp, an toàn và có kiểm soát quyền. Tận dụng ngay cột `is_bot` đã có sẵn trong bảng `users` giúp chúng ta tái sử dụng 100% ma trận phân quyền Workspace/Dự án hiện hữu mà không phải viết lại logic RBAC.
* **Mô tả tính năng:**
  * **Phía AI Agent & API:** Hỗ trợ xác thực qua header `Authorization: Bearer op_pat_<token>`. Token chỉ hiển thị một lần lúc tạo, lưu bản băm trong cơ sở dữ liệu, có hạn sử dụng, ghi nhận thời điểm gọi gần nhất (`lastUsedAt`) và chịu giới hạn tần suất (rate-limit) riêng theo từng token. Instance Admin hoặc Workspace Admin có thể tạo tài khoản Agent (`is_bot = true`, ví dụ: `claude-code`, `antigravity-neon`) và gán vào Dự án với vai trò cụ thể (`Contributor`, `Viewer`...).
  * **Phía "UI để xem" (+ Quản trị tối giản):** Trang **Agents & API Tokens** trong mục Cài đặt hiển thị danh sách toàn bộ Agent đang hoạt động, huy hiệu `BOT`, trạng thái kết nối trực tiếp (hoạt động lần cuối mấy phút trước), danh sách Dự án mà Agent được phép truy cập, cùng thao tác Tạo mới / Thu hồi (Revoke) token tức thì khi cần ngắt quyền khẩn cấp.
  * **Giới hạn phạm vi:** Chưa làm OAuth2 App cho bên thứ ba hay phân quyền chi tiết từng scope lẻ trên mỗi token (kế thừa trực tiếp quyền từ vai trò của tài khoản User/Bot trong Dự án để giữ kiến trúc đơn giản, chắc chắn).

---

#### Tính năng 2 (Tháng 1 · Tuần 2–3): Vòng Đời Công Việc & Giao Diện Bảng/Danh Sách Chỉ Đọc (`Project Home` Read-First Views)

* **Lý do (Góc nhìn PO):**
  Đây là tính năng xóa bỏ điểm nghẽn lớn nhất hiện tại (`ProjectHomePage` đang trống và Work item mới chỉ có lệnh `POST`). Bằng cách dứt khoát bỏ qua tính năng kéo-thả (Drag & Drop) và sửa trực tiếp từng dòng trên bảng ở giai đoạn đầu, chúng ta tiết kiệm được ít nhất 3 tuần làm UI phức tạp mà vẫn mang lại trải nghiệm quan sát mượt mà, rõ ràng ngay lập tức.
* **Mô tả tính năng:**
  * **Phía AI Agent & API:** Bổ sung đầy đủ các API cốt lõi cho Công việc:
    * `GET .../work-items`: Danh sách có phân trang, lọc theo `stateId`, `stateGroup` (`Backlog`, `Planned`, `Active`, `Finished`, `Cancelled`), `priorityId`, `assigneeId` (gồm cả người và Bot), từ khoá tìm kiếm, và sắp xếp.
    * `GET .../work-items/:number`: Đọc toàn bộ thông tin chi tiết thông qua mã thân thiện như `OPS-12`.
    * `PATCH .../work-items/:number`: Cho phép Agent nhận việc (`assigneeId`), chuyển trạng thái (`Todo` → `In Progress` → `Done`), đổi mức ưu tiên hoặc cập nhật nội dung mô tả Markdown.
  * **Phía "UI để xem":** Xây dựng trang **Project Home** hoàn chỉnh với 2 chế độ xem chuyển đổi trong 1 cú nhấp:
    1. **Chế độ Bảng trạng thái (Read-Only Kanban Board):** Chia cột theo trạng thái dự án, mỗi thẻ hiển thị mã `OPS-12`, tiêu đề, biểu tượng mức ưu tiên, và avatar người/Agent phụ trách (kèm nhãn `BOT`). Không cần kéo-thả.
    2. **Chế độ Danh sách (Clean List View):** Gom nhóm theo `State group`, có thanh bộ lọc nhanh ở đầu trang (ví dụ: *"Đang làm bởi Agent"*, *"Khẩn cấp & Cao"*).
    3. **Ngăn/Trang Xem Chi Tiết (`OPS-12`):** Hiển thị bản dịch Markdown sắc nét (bảng biểu, khối lệnh code, checklist) qua `MarkdownPreview`, thông tin người tạo, Agent đang xử lý, thời gian cập nhật, và tự động làm mới dữ liệu nền (auto-refresh qua TanStack Query) để bạn thấy thẻ tự dịch chuyển khi Agent làm việc.
  * **Giới hạn phạm vi:** Không làm kéo-thả thẻ giữa các cột; trên UI chỉ cung cấp bộ chọn đổi nhanh Trạng thái / Mức ưu tiên ở trang chi tiết cho trường hợp con người muốn can thiệp tay.

---

#### Tính năng 3 (Tháng 1 · Tuần 3–4): Máy Chủ `@repo/mcp` v1 & Dòng Thời Gian Hoạt Động Của Agent (MCP Server + Activity Stream)

* **Lý do (Góc nhìn PO):**
  Nếu chỉ có REST API, bạn vẫn phải viết script cầu nối cho từng Agent. Đóng gói **`@repo/mcp`** biến OpenPlany thành công cụ "cắm là chạy" cho Claude Code, Antigravity hay Cursor. Song song đó, vì Agent tự động chuyển trạng thái công việc ở hậu trường, con người bắt buộc phải có một **Dòng thời gian (Activity & Comments)** để hiểu *tại sao* Agent chuyển `OPS-12` sang `Done`, đã chạy những bài test nào, hay đang vướng ở đâu.
* **Mô tả tính năng:**
  * **Phía AI Agent, API & MCP:**
    * Khởi tạo gói `@repo/mcp` dùng trực tiếp kiểu dữ liệu từ `@repo/contracts`, xác thực bằng PAT của Tính năng 1. Cung cấp bộ 6 MCP tools chuẩn: `list_projects`, `list_work_items`, `get_work_item`, `create_work_item`, `update_work_item`, và `add_work_item_comment`.
    * Xây dựng bảng sự kiện **Append-only Activity & Comments**: tự động ghi vết mọi thay đổi thuộc tính (ai/bot nào đổi trạng thái từ `A` sang `B` lúc mấy giờ) và cho phép Agent đăng báo cáo định dạng Markdown (ví dụ: tóm tắt commit, kết quả test, câu hỏi cần làm rõ).
  * **Phía "UI để xem":** Ngay bên dưới phần mô tả của trang chi tiết `OPS-12` là khu vực **Hoạt động & Báo cáo**:
    * Các dòng sự kiện hệ thống hiển thị gọn một dòng (ví dụ: *"`antigravity-neon` [BOT] đã chuyển trạng thái từ Todo sang In Progress · 4 phút trước"*).
    * Các báo cáo Markdown của Agent được đóng khung nổi bật để dễ đọc nhanh kết quả thực thi.
    * Kèm đúng một ô nhập Markdown gọn nhẹ ở cuối trang để bạn gửi phản hồi/chỉ đạo lại cho Agent khi cần.
  * **Giới hạn phạm vi:** Chưa làm đính kèm tập tin dung lượng lớn (ảnh/video upload), chưa làm thả biểu tượng cảm xúc (reactions) hay sửa/xoá lịch sử comment (giữ tính bất biến phục vụ kiểm toán).

---

### GIAI ĐOẠN 2 — THÁNG 2: Đài Chỉ Huy Đa Agent & Quy Trình OpenSpec
> **Mục tiêu cuối Tháng 2 (Cột mốc v0.2 Control Tower):** Khi số lượng công việc tăng lên hàng trăm và nhiều Agent chạy song song, bạn không còn phải bấm vào từng dự án để kiểm tra. Mọi nút thắt, luồng phụ thuộc và tiến trình 9 bước OpenSpec đều hội tụ về một màn hình điều phối duy nhất.

---

#### Tính năng 4 (Tháng 2 · Tuần 5–6): Cấu Trúc Cha–Con, Quan Hệ Chặn (Blockers) & Nhãn Phân Loại

* **Lý do (Góc nhìn PO):**
  Trong thực tế làm sản phẩm với AI, một yêu cầu lớn (Epic / OpenSpec Change) luôn được bẻ nhỏ thành chuỗi các công việc con (`T01` → `T02` → `T03`). Nếu không có quan hệ phụ thuộc (`blocked_by`), các Agent chạy song song sẽ bốc nhầm việc chưa đủ điều kiện đầu vào; còn bạn khi nhìn lên UI chỉ thấy một danh sách phẳng hỗn độn, không biết tính năng lớn đã xong được bao nhiêu phần trăm.
* **Mô tả tính năng:**
  * **Phía AI Agent & MCP:**
    * Mở rộng Công việc với `parentId` (giới hạn đúng 1 cấp Cha → Con để tránh cây phân cấp sâu gây rối mắt), bảng quan hệ `blocks` / `blocked_by` (chống vòng lặp phụ thuộc), và hệ thống `Labels` (nhãn màu theo Workspace/Dự án như `security`, `api`, `web`, `bug`).
    * Bổ sung MCP tool chiến lược `list_ready_work_items`: trả về riêng những Công việc ở trạng thái sẵn sàng và **không bị chặn** bởi bất kỳ Công việc chưa hoàn thành nào — giúp Agent tự động chọn đúng việc tiếp theo.
  * **Phía "UI để xem":**
    * Trên thẻ Công việc cha hiển thị thanh tiến độ trực quan (ví dụ: `3/5 công việc hoàn thành · 60%`).
    * Những thẻ đang bị phụ thuộc hiển thị huy hiệu cảnh báo màu đỏ/hổ phách nổi bật: **`Bị chặn bởi OPS-11`** (nhấp vào nhảy thẳng tới `OPS-11`).
    * Trong trang chi tiết Công việc cha có danh sách thu gọn toàn bộ Công việc con kèm trạng thái và Agent phụ trách từng phần.
  * **Giới hạn phạm vi:** Chỉ hỗ trợ 1 tầng Cha–Con và 1 loại liên kết phụ thuộc cốt lõi (`blocks` / `blocked_by`), không làm ma trận 6–7 kiểu liên kết phức tạp kiểu Jira (`clones`, `relates to`, `duplicates`...).

---

#### Tính năng 5 (Tháng 2 · Tuần 6–7): Hộp Thư Điều Phối "Cần Bạn Quyết Định" & Luồng Hoạt Động Trực Tiếp (Human-in-the-Loop Triage & Live Stream)

* **Lý do (Góc nhìn PO):**
  Nút thắt cổ chai lớn nhất trong mô hình **AI-Agent-First** không nằm ở tốc độ code của Agent, mà nằm ở **thời gian chờ con người phản hồi** khi Agent gặp vấn đề (cần xác nhận phương án kỹ thuật, vướng lỗi lặp lại 2 lần theo luật OpenSpec, hoặc chờ duyệt merge). Bạn cần một trang chủ Workspace trả lời ngay trong 3 giây: *"Lúc này có Agent nào đang đứng chờ tôi không, và các Agent khác đang làm gì?"*
* **Mô tả tính năng:**
  * **Phía AI Agent & MCP:**
    * Bổ sung trạng thái chú ý trên Công việc (`attentionState`: `normal` | `needs_decision` | `agent_stuck` | `ready_for_review`) kèm thông điệp tóm tắt ngắn gọn thông qua MCP tool `request_human_decision` và `resolve_human_decision`.
  * **Phía "UI để xem":** Nâng cấp trang **Workspace Home** thành **Trung tâm Điều phối (Workspace Control Center)** gồm 2 khu vực chính:
    1. **Hộp thư "Cần bạn quyết định" (Needs Your Input):** Đưa toàn bộ các Công việc mà Agent đang xin ý kiến hoặc báo kẹt từ mọi Dự án lên đầu trang, hiển thị rõ câu hỏi của Agent và cụm nút phản hồi nhanh (*"Chốt phương án / Phê duyệt"* kèm ghi chú ngắn) để mở khoá ngay lập tức.
    2. **Luồng trực tiếp "Agent đang làm gì" (Live Workspace Stream):** Cột dòng thời gian toàn Workspace cập nhật tự động (qua Server-Sent Events hoặc polling nhẹ 10 giây) cho thấy trạng thái tức thời của từng Agent (`claude-code` đang phân tích `OPS-18`, `antigravity-neon` vừa hoàn tất `OPS-15`, `antigravity-carbon` đang review `OPS-14`).
  * **Giới hạn phạm vi:** Toàn bộ thông báo hiển thị tập trung ngay trên giao diện điều phối Web (In-app Triage); chưa làm hệ thống bắn Email/Slack/Push Notification đa kênh để tránh rườm rà vận hành.

---

#### Tính năng 6 (Tháng 2 · Tuần 7–8): Bảng Điều Khiển OpenSpec & Bằng Chứng Kiểm Định (OpenSpec Control Tower)

* **Lý do (Góc nhìn PO):**
  Điểm khác biệt độc nhất của OpenPlany so với mọi công cụ PM mã nguồn mở khác chính là định vị **"OpenSpec Control Tower"** (đã nêu trong `AGENTS.md`). Hiện tại quy trình 9 bước giữa Designer (`claude-code`), Coder (`antigravity-neon`), Reviewer (`antigravity-carbon`) và `gate.py` nằm rải rác trong các thư mục `openspec/changes/` và tin nhắn `ai-memory`. Đưa toàn bộ pipeline này lên giao diện Web biến quy trình kiểm soát chất lượng của bạn thành một bảng theo dõi trực quan hoàn hảo.
* **Mô tả tính năng:**
  * **Phía AI Agent & MCP:**
    * Tạo mô-đun `openspecSync` và MCP tool / CLI endpoint `sync_openspec_change` nhận siêu dữ liệu của từng Change: mã Change (`0015-work-item-hierarchy`), điểm rủi ro (`Risk: 8/10`), bước hiện tại trong 9 bước (`Proposal` → `Analysis` → `Approved` → `Coding` → `Verify Coder` → `Review` → `Merged Develop` → `Release PR`), nhánh Git, đường dẫn Pull Request, kết quả `GATE PASS / FAIL` từ `gate.py` và liên kết tới các Công việc (`OPS-xx`) tương ứng.
  * **Phía "UI để xem":** Trang **OpenSpec Pipeline** ở cấp Dự án / Workspace:
    * Mỗi Change hiển thị như một thanh tiến trình 9 chặng rõ nét, nổi bật điểm `Risk N/10`, số lượng ticket đã xong (`4/4`), huy hiệu chứng thực xanh lá **`GATE PASS`** (kèm thời điểm chạy kiểm thử đột biến `mutate`), trạng thái vòng Review (`APPROVED` / `CHANGES_REQUESTED`) và liên kết mở thẳng GitHub PR để bạn bấm Merge.
    * Bấm vào một Change mở ngay bản đọc đẹp của `proposal.md`, `analysis.md`, `verification.md` và `review.md` mà không cần mở IDE.
  * **Giới hạn phạm vi:** OpenPlany đóng vai trò **hiển thị và đối chiếu trạng thái** do Agent/script đồng bộ lên; không nhúng Git server hay chạy tiến trình thực thi `gate.py` bên trong container của NestJS API (đảm bảo an toàn bảo mật tuyệt đối).

---

### GIAI ĐOẠN 3 — THÁNG 3: Dự Báo Chiến Lược, Tri Thức & Đóng Gói Production
> **Mục tiêu cuối Tháng 3 (Cột mốc v1.0 Production Self-Hosted):** Hoàn thiện tầm nhìn dài hạn (dự báo ngày về đích dựa trên tốc độ thực của Agent, kho tài liệu Spec chỉ đọc gắn liền với Công việc, tìm kiếm toàn cục tức thời) và đóng gói Docker 1-lệnh để triển khai bền vững.

---

#### Tính năng 7 (Tháng 3 · Tuần 9–10): Cột Mốc, Lộ Trình & Dự Báo Ngày Về Đích Tự Động (Milestones & Velocity Forecasting)

* **Lý do (Góc nhìn PO):**
  Các biểu đồ Gantt truyền thống thất bại vì bắt con người tự ước lượng và kéo sửa ngày thủ công mỗi tuần. Khi đội ngũ AI Agent thực thi công việc đều đặn và mọi bước chuyển trạng thái đều đã được ghi vết chính xác từ Tháng 1, chúng ta có dữ liệu vàng (`Cycle time` thực tế và tốc độ hoàn thành mỗi ngày) để hệ thống **tự động tính toán ngày dự kiến hoàn thành Cột mốc** — hiện thực hoá đúng tầm nhìn *"milestone forecasting hub"*.
* **Mô tả tính năng:**
  * **Phía AI Agent & API:**
    * Thực thể `Milestone` thuộc Dự án (tên cột mốc, mô tả mục tiêu, ngày đích `targetDate`, trạng thái) và gắn các Công việc vào Cột mốc qua API/MCP (`assign_milestone`, `get_milestone_forecast`).
    * Bộ tính toán dự báo (Forecasting Engine) dựa trên dữ liệu lịch sử từ Activity Log: thống kê thông lượng hoàn thành trung bình trong 7 và 14 ngày gần nhất, cộng độ trễ của các Công việc đang bị chặn (`blocked`) để ước tính ngày về đích dự kiến (`Forecast Date`) và phân loại sức khoẻ cột mốc (`Đúng tiến độ` / `Có rủi ro` / `Nguy cơ trễ`).
  * **Phía "UI để xem":** Trang **Milestones & Roadmap** chỉ đọc, thoáng và giàu thông tin:
    * Danh sách Cột mốc trải trên trục thời gian ngang (Timeline) kèm phần trăm hoàn thành, so sánh trực tiếp **Ngày mục tiêu** và **Ngày dự báo thực tế**.
    * Biểu đồ Burn-up tối giản (đường tổng phạm vi công việc so với đường công việc đã xong và đường nét đứt dự phóng tương lai), đồng thời tự động chỉ mặt các Công việc đang ngâm lâu nhất làm chậm cột mốc.
  * **Giới hạn phạm vi:** Không làm biểu đồ Gantt tương tác kéo-thả thanh thời gian bằng chuột; không làm bài toán ước lượng Story Points phức tạp (đếm trực tiếp theo đơn vị ticket nhỏ đã chuẩn hoá qua OpenSpec — vừa chính xác hơn vừa không tốn công họp hành ước lượng).

---

#### Tính năng 8 (Tháng 3 · Tuần 10–11): Kho Tài Liệu & Spec Chỉ Đọc Do Agent Biên Soạn (Agent-Written Knowledge Base / Read-Only Wiki)

* **Lý do (Góc nhìn PO):**
  Tài liệu kỹ thuật thường lỗi thời ngay sau khi viết vì lập trình viên ngại cập nhật Wiki. Ngược lại, AI Agent viết và cập nhật tài liệu Markdown cực nhanh ngay sau mỗi lần sửa code! Nếu ta né tránh việc xây bộ soạn thảo Rich-Text cộng tác thời gian thực (vốn ngốn hàng tháng trời), mà xây một **Kho tài liệu Markdown do Agent ghi qua MCP — Con người đọc trên UI**, bạn sẽ có ngay hệ thống Wiki sống động luôn khớp 100% với mã nguồn và Công việc.
* **Mô tả tính năng:**
  * **Phía AI Agent & MCP:**
    * Thực thể `DocPage` (cây thư mục lồng nhau tối đa 3 cấp trong Dự án/Workspace, nội dung Markdown, đường dẫn `slug`) và `DocRevision` (lưu lịch sử mỗi lần Agent cập nhật kèm tóm tắt thay đổi).
    * Cung cấp MCP tools: `list_doc_pages`, `read_doc_page`, `upsert_doc_page`. Khi lưu bài, hệ thống tự động quét các mã Công việc dạng `OPS-12` trong văn bản để tạo bảng liên kết hai chiều (`WorkItemDocLink`).
  * **Phía "UI để xem":** Không gian đọc **Tài liệu (Docs & Specs)** chuẩn mực:
    * Cột trái là cây mục lục tài liệu (Kiến trúc, ADR, Đặc tả tính năng, Sổ tay vận hành); ở giữa là trang đọc Markdown trình bày thoáng đãng với bảng mục lục tự động (Table of Contents) bên phải.
    * **Liên kết sống 2 chiều:** Bất kỳ mã `OPS-12` nào nhắc tới trong bài viết đều hiển thị thành thẻ trạng thái trực tiếp (`[OPS-12 · Done]`); ngược lại, mở Công việc `OPS-12` cũng thấy ngay danh sách các trang tài liệu Spec đang tham chiếu tới nó.
    * Nút **"Xem thay đổi (Diff)"** giúp bạn nhìn rõ Agent vừa thêm/bớt dòng nào giữa phiên bản mới và cũ.
  * **Giới hạn phạm vi:** Không làm trình soạn thảo WYSIWYG/Tiptap nhiều người gõ cùng lúc (multiplayer cursor); mọi chỉnh sửa đi qua Agent/MCP (hoặc khung sửa Markdown thô tối giản dành cho Admin khi thật sự cần sửa nhanh một dòng chữ).

---

#### Tính năng 9 (Tháng 3 · Tuần 11–12): Tìm Kiếm Toàn Cục `⌘K`, Thống Kê Hiệu Suất Agent & Đóng Gói Self-Host 1 Lệnh

* **Lý do (Góc nhìn PO):**
  Sau hơn 2 tháng vận hành thực tế, dữ liệu trên OpenPlany sẽ lên tới hàng trăm Công việc, hàng chục OpenSpec Changes và nhiều trang Tài liệu. Mảnh ghép cuối cùng để đạt chuẩn **Production v1.0** là giúp bạn tìm thấy bất kỳ thứ gì trong chưa đầy 1 giây (kể cả gõ tiếng Việt không dấu), đo lường được chất lượng làm việc của từng Agent, và đóng gói trọn bộ hệ thống để triển khai ổn định lâu dài trên máy chủ riêng.
* **Mô tả tính năng:**
  * **Tìm kiếm nhanh `⌘K` / `Ctrl+K` (Global Command Search):**
    * Tận dụng PostgreSQL Full-Text Search kết hợp extension `unaccent` (đã kích hoạt sẵn trong DB của dự án) để tìm kiếm tức thời không phân biệt dấu tiếng Việt (gõ `"phan quyen token"` ra ngay `"Phân quyền Token"`), tra nhanh theo mã `OPS-12`, tiêu đề Công việc, Cột mốc và trang Tài liệu, tôn trọng chặt chẽ quyền truy cập Dự án của người đang đăng nhập.
  * **Bảng Thống kê Hiệu suất (Agent & Delivery Insights):**
    * Màn hình tổng hợp chỉ đọc với 4 chỉ số thực chất nhất cho PO: (1) Thời gian hoàn thành trung bình một Công việc (`Cycle Time`), (2) Tỷ lệ vượt qua Review ngay vòng đầu tiên (`First-Pass Review Rate`), (3) Khối lượng công việc hoàn thành theo từng Agent, và (4) Danh sách các việc tồn đọng lâu ngày không có cập nhật (`Stale items`).
  * **Đóng gói Production Self-Hosted hoàn chỉnh:**
    * Bổ sung `apps/web/Dockerfile` (build tĩnh tối ưu qua Nginx, cấu hình reverse-proxy `/api` và security headers), hoàn thiện `docker-compose.prod.yaml`, kịch bản kiểm tra sức khoẻ (`healthcheck`), hướng dẫn sao lưu/khôi phục PostgreSQL định kỳ để bất kỳ lúc nào bạn cũng nâng cấp phiên bản mới an toàn trong 1 lệnh.
  * **Giới hạn phạm vi:** Sử dụng trực tiếp sức mạnh tìm kiếm của PostgreSQL (không kéo thêm Elasticsearch/Meilisearch gây nặng tài nguyên máy chủ self-host); bảng thống kê cố định 4 biểu đồ cốt lõi thay vì làm công cụ tự thiết kế báo cáo tuỳ biến.

---

## 4. Kỷ Luật Phạm Vi: "Anti-Roadmap" (Những Gì Kiên Quyết KHÔNG Làm Trong 3 Tháng Tới)

Một Product Owner giàu kinh nghiệm bảo vệ tiến độ ra mắt bằng danh sách những tính năng **từ chối xây dựng** ở giai đoạn này để không sa lầy kỹ thuật:

1. **Không làm Kéo-Thả (Drag & Drop) phức tạp trên Kanban / Gantt:** Agent đổi trạng thái qua API/MCP trong 50ms; con người xem bảng tự cập nhật là đủ.
2. **Không làm Bộ soạn thảo Rich-Text WYSIWYG (Tiptap/Notion Blocks) hay đồng bộ con trỏ thời gian thực (CRDT/Yjs):** Markdown thuần là chuẩn giao tiếp tối ưu nhất giữa Con người và AI Agent, nhẹ, bền và không lỗi định dạng.
3. **Không làm hệ thống Chat nhóm nội bộ hay gửi Email hàng loạt:** Giao tiếp xoay quanh đúng ngữ cảnh Công việc thông qua Activity Comments và Hộp thư "Cần bạn quyết định".
4. **Không làm hệ thống tải lên/lưu trữ tệp đa phương tiện nặng (S3/MinIO Media Pipeline) trong 3 tháng đầu:** Báo cáo, log và sơ đồ Mermaid/Markdown dạng văn bản đã đáp ứng 95% nhu cầu điều phối kỹ thuật.
5. **Không thêm dịch vụ hạ tầng rườm rà (Elasticsearch, Kafka...):** Khai thác tối đa PostgreSQL 17 (có sẵn trong stack) để việc tự vận hành (self-host) nhẹ nhàng và ít lỗi nhất.

---

## 5. Các Cột Mốc Đưa Vào Sử Dụng & Thước Đo Thành Công (KPIs)

| Cột mốc | Thời điểm | Trạng thái sử dụng thực tế | Chỉ số đo lường thành công (Success Metrics) |
| :--- | :--- | :--- | :--- |
| **v0.1 — Dogfooding MVP** | Cuối Tháng 1 (Tuần 4) | **Đưa lên dùng thật nội bộ ngay:** Quản lý chính dự án OpenPlany và các dự án cá nhân của bạn với đội ngũ AI Agent. | • **> 90%** thao tác tạo/cập nhật trạng thái Công việc được thực hiện tự động bởi Agent qua `@repo/mcp`.<br>• Mở `Project Home` nắm bắt được ngay 100% danh sách việc và lịch sử báo cáo của Agent. |
| **v0.2 — Control Tower** | Cuối Tháng 2 (Tuần 8) | **Điều phối đa dự án & đa Agent:** Kiểm soát trọn vẹn cây công việc phụ thuộc, hộp thư phê duyệt và quy trình 9 bước OpenSpec. | • Thời gian phát hiện một Agent đang bị kẹt hoặc chờ chủ dự án quyết định giảm xuống **< 1 phút**.<br>• **100%** các OpenSpec Changes hiển thị trực quan trạng thái `GATE PASS` và link PR trên Web UI. |
| **v1.0 — Production Ready** | Cuối Tháng 3 (Tuần 12) | **Bản hoàn chỉnh dài hạn:** Có dự báo ngày hoàn thành cột mốc, kho tài liệu Spec chỉ đọc gắn liền công việc và triển khai Docker 1-lệnh. | • Tra cứu bất kỳ Công việc hoặc trang Spec nào qua `⌘K` trong **< 200ms**.<br>• Sai số dự báo ngày hoàn thành Cột mốc (Forecast) nằm trong ngưỡng **± 15%** dựa trên tốc độ thực tế của Agent.<br>• Triển khai mới hoặc nâng cấp toàn bộ stack Production trong **< 5 phút**. |
