# HARU AI

Một cửa sổ cho ba công cụ lập trình bằng AI trên máy này: **Claude Code**, **Codex** và **Antigravity**. Dùng nội bộ.

Mở app: `dist\win-unpacked\HARU AI.exe` (có lối tắt "HARU AI" ngoài màn hình).

## Dùng

- **Bố cục**: cột trái có Luồng mới, Tìm kiếm (Ctrl+K, tìm cả trong nội dung), Dự án, Mức dùng và chi phí, Thêm (Tài khoản, Giao diện và ngôn ngữ, Lệnh /, Sửa thanh bên); dưới đó là các luồng đã ghim và các luồng theo ngày (Hôm nay, Hôm qua, từng ngày trong tuần, 30 ngày qua, Cũ hơn). Nút ⟨ ⟩ (Alt + ← / →) quay lại, tiến tới; nút trên cùng bên trái ẩn thanh bên. Rê chuột lên một luồng, bấm ⋯ để đổi tên, ghim, tách nhánh, mở cửa sổ riêng, xuất Markdown, xoá.
- **Thanh trên**: tên dự án / tên luồng (bấm tên dự án để mở trang dự án, bấm ⌄ để mở tuỳ chọn luồng), nút **Xuất** lưu cuộc trò chuyện thành file Markdown.
- **Dự án**: mỗi thư mục làm việc là một dự án; trang dự án có các luồng của nó, Luồng mới, Phiên làm ngoài HARU AI, Mở thư mục.
- **Giao diện và ngôn ngữ** (Thêm → Giao diện và ngôn ngữ): Tiếng Việt hoặc English, hình nền (ảnh mặc định, ảnh khác của bạn, hoặc tắt), độ tối của hình nền, mục nào hiện ở thanh bên. Tin nhắn đã có trong luồng giữ nguyên ngôn ngữ lúc viết.
- **Nút mic**: nhấn Win + H để nói, Windows gõ chữ vào ô chat.
- **Các bước gộp lại**: hai bước liên tiếp trở lên đã xong (đọc, sửa, chạy lệnh…) gộp thành một dòng kiểu "Đã sửa 2 file, chạy 3 lệnh và 5 bước khác ›"; bấm để mở ra. Ô xin phép, câu hỏi và bước đang chạy không bao giờ bị gộp.
- **Thẻ file**: cuối mỗi lượt có thẻ cho các file AI vừa tạo hoặc sửa: Xem (ở khung bên phải), Mở (bằng chương trình mặc định), Hiện trong thư mục, Lưu một bản sao.
- **AI dùng trình duyệt** (nút 🧭 Trình duyệt dưới ô chat, bật sẵn, tắt được theo luồng): Claude, Codex và Antigravity đều được thêm công cụ mở trang, đọc trang (các nút và ô nhập được đánh số), bấm, gõ, nhấn phím, cuộn, quay lại, chụp trang — tất cả làm trong khung bên phải, bạn thấy từng bước; không đụng phần còn lại của máy. AI không gõ được vào ô mật khẩu (bạn tự gõ). Ở chế độ "Hỏi trước khi làm", mỗi thao tác hỏi bạn trước. Khung dùng bộ nhớ riêng (cookie, đăng nhập) tách khỏi Chrome của bạn.
- **Khung bên phải** (nút quả địa cầu trên thanh trên): trình duyệt nhỏ xem trang web, trang HTML, PDF, ảnh, file chữ; gõ địa chỉ web, đường dẫn file hoặc từ khoá. Link tới file trong câu trả lời mở ở đây; link web mở bằng trình duyệt thường. Kéo mép trái để đổi độ rộng.
- **Luồng mới** (Ctrl+N): chọn thư mục làm việc, công cụ, model, mức suy nghĩ, chế độ quyền rồi gõ việc. Enter gửi, Shift+Enter xuống dòng.
- **Đính kèm**: kéo thả tệp hoặc ảnh vào cửa sổ, dán ảnh (Ctrl+V), hoặc bấm ＋. Ảnh được gửi cho model xem; tệp khác được báo bằng đường dẫn.
- **Đang chạy**: nút ■ (hoặc Esc) để dừng. Gõ thêm rồi gửi khi máy đang làm: Codex nhận ngay vào việc đang làm; Claude và Antigravity làm lời đó ngay sau khi lượt hiện tại xong.
- **Xin phép**: ở chế độ "Hỏi trước khi làm", mỗi lệnh hoặc lần sửa file hiện một ô với nút Cho phép / Cho phép trong cả phiên / Từ chối. Lần sửa file hiện luôn phần thay đổi (dòng bỏ đỏ, dòng thêm xanh) để bạn xem trước khi cho phép.
- **Chế độ quyền**: Hỏi trước khi làm / Tự sửa file, hỏi lệnh / Chỉ lập kế hoạch / **Tự động** (Claude: bộ phân loại của Claude Code tự xét việc nào an toàn thì làm luôn; Codex: "auto review" của Codex duyệt thay bạn; Antigravity không có) / Tự duyệt tất cả.
- **Chỉ lập kế hoạch**: Claude viết kế hoạch rồi hiện ô "Duyệt kế hoạch, làm đi" / "Chưa, sửa tiếp". Duyệt xong luồng tự về "Hỏi trước khi làm".
- **Claude hỏi lựa chọn**: hiện thành ô với một nút cho mỗi lựa chọn; bấm là gửi. Câu hỏi chọn nhiều thì bấm các nút rồi "Gửi câu trả lời". Vẫn gõ được câu trả lời khác.
- **`!` chạy lệnh**: gõ `!` rồi lệnh (ví dụ `!git status`) để chạy ngay trong thư mục làm việc bằng PowerShell, không qua model. Codex tự chạy và nhớ kết quả; với Claude và Antigravity, kết quả được gửi kèm đầu tin nhắn tiếp theo để model biết.
- **`@` file**: gõ `@` rồi vài chữ của tên file để chọn file trong thư mục làm việc (bỏ qua `.git`, `node_modules`, `build`, `dist`, `.godot`; trong kho git thì theo `.gitignore`).
- **Tách nhánh** (nút ⑂ trên đầu luồng, hoặc `/fork`): tạo bản sao luồng để thử hướng khác; công cụ nhớ đủ lịch sử, luồng gốc giữ nguyên. Cả ba công cụ.
- **Hoàn tác file** (chỉ Claude): rê chuột lên một tin nhắn của bạn, bấm "↶ Hoàn tác file từ đây" (hoặc `/rewind` cho tin nhắn gần nhất). App hiện danh sách file sẽ đổi rồi hỏi lại; cuộc trò chuyện giữ nguyên. Dùng điểm lưu file của Claude Code (như Esc Esc trong terminal).
- **Cửa sổ riêng** (nút ⧉, hoặc `/window`): mở luồng ra cửa sổ riêng không có cột trái; xếp hai cửa sổ cạnh nhau bằng Win + ← / → để xem song song.
- **Mở lại luồng cũ**: bấm luồng ở cột trái rồi hỏi tiếp, công cụ nhớ cuộc trò chuyện (dùng phiên của chính công cụ).
- **Phiên làm ngoài HARU AI** (nút ⤓ cạnh tên thư mục ở cột trái, hoặc nút trên màn hình luồng mới): liệt kê các phiên bạn đã làm trong terminal, SpaceVibe Deck hay app riêng của Claude Code, Codex, Antigravity trong thư mục đó; bấm Mở để xem lại và hỏi tiếp. Phiên rất dài chỉ hiện phần cuối (công cụ vẫn nhớ cả phiên). Phiên Claude được dùng trong 30 phút qua (có thể còn mở ở terminal) thì HARU AI làm tiếp trên một nhánh riêng, phiên ở terminal giữ nguyên; phiên cũ hơn thì làm tiếp chính phiên đó, nên đóng nó ở terminal trước.
- Một luồng giữ một công cụ. Đổi được model, mức suy nghĩ, chế độ quyền giữa chừng.
- **🌐 Chrome** (chỉ luồng Claude): bật Claude in Chrome (`--chrome`) để Claude điều khiển trình duyệt Chrome qua tiện ích Claude in Chrome đã cài, cùng bộ công cụ như app Claude.
- **Artifacts** (thanh bên): mọi file AI đã tạo hoặc sửa trong mọi luồng (trang web, tài liệu, ảnh…), mới nhất trước; lọc theo loại; Xem (khung bên phải), Mở, Hiện trong thư mục, và mở lại luồng đã làm ra file.
- **Việc hẹn giờ** (thanh bên): đặt việc chạy hằng ngày, hằng tuần (chọn thứ) hoặc một lần, với công cụ, model, chế độ quyền, thư mục và lời nhắn do bạn chọn. Đến giờ HARU AI mở luồng mới tên "⏰ …" và gửi lời nhắn. Chỉ chạy khi HARU AI đang mở; việc lỡ trong ngày chạy khi mở lại app. Ở chế độ "Hỏi trước khi làm", việc dừng chờ bạn cho phép. Có nút Chạy ngay.
- **Plugin** (thanh bên): plugin đã cài của Claude Code, Antigravity, Codex; bật/tắt và cài thêm (Claude Code, Antigravity) qua lệnh plugin của chính công cụ đó.
- **Kết nối** (thanh bên): máy chủ MCP của từng công cụ và trạng thái (đã kết nối, cần đăng nhập, lỗi…). Kết nối claude.ai (Gmail, Drive…) bật ở claude.ai → Settings → Connectors.
- **Hướng dẫn cho AI trong dự án** (trang của một dự án): xem và sửa CLAUDE.md (Claude Code), AGENTS.md (Codex, Antigravity), GEMINI.md (Antigravity) trong thư mục dự án.
- **Nhiều tài khoản** (Cài đặt → Tài khoản): Claude Code và Codex mỗi công cụ tối đa 5 tài khoản, mỗi tài khoản một thư mục riêng (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`) và nút Đăng nhập riêng. "Thêm tài khoản mới" tạo thư mục trong `%APPDATA%\AI Desk\accounts\` dùng chung phiên làm việc, plugin, skill và ghi nhớ với tài khoản chính (qua lối nối thư mục, junction); "Thêm từ thư mục có sẵn…" dùng thư mục đã đăng nhập sẵn (ví dụ `.codex-accountA`). Trong luồng có ô chọn tài khoản cạnh ô công cụ; đổi giữa chừng thì phiên làm việc đi theo nguyên vẹn (chép sang nếu cần). Thanh cảnh báo hạn mức gợi ý tài khoản khác của cùng công cụ trước. Trang Mức dùng hiện riêng từng tài khoản; trang Token và chi phí tính gộp mọi tài khoản. Antigravity chỉ đăng nhập được một tài khoản trên mỗi máy. **Đừng xoá thư mục tài khoản bằng `rm -rf`** (nó có lối nối tới thư mục thật của Claude/Codex); xoá bằng File Explorer.
- **Token và chi phí** (Mức dùng và chi phí → Token và chi phí): token đã dùng theo ngày, theo công cụ, theo model, và số tiền nếu trả theo giá API (không phải hoá đơn: bạn trả theo gói). Hôm nay / 7 ngày / 30 ngày / Tháng này / Tất cả; USD hoặc VND với tỷ giá tự đặt. Claude Code: mọi phiên trên máy, đọc từ `~/.claude/projects` (lọc trùng; không gồm các lượt gọi không ghi vào nhật ký như công cụ advisor hay tóm tắt phiên dài, nên phiên dùng advisor nhiều có thể tốn hơn số hiện ra). Codex: `~/.codex/sessions`. Antigravity: chỉ lượt chạy trong HARU AI. Lần đầu đọc khoảng 30 giây cho 2 GB nhật ký, sau đó chỉ đọc phần mới. Giá sửa ở Cài đặt → Giá API (mặc định lấy từ trang chính thức của Anthropic, OpenAI, Google, tháng 12/2026).
- **Mức dùng** (cột trái, hoặc gõ `/usage`): mỗi tài khoản một mục, mỗi giới hạn một thanh % đã dùng và giờ làm mới.
  - Claude Code: phiên 5 giờ, cả tuần, giới hạn riêng theo model (ví dụ Fable), tuần này dùng cho gì, tín dụng dùng thêm.
  - Antigravity: Gemini và nhóm Claude/GPT, mỗi nhóm giới hạn tuần và 5 giờ.
  - Codex: giới hạn theo gói (gói miễn phí là 30 ngày), số lượt làm mới miễn phí còn lại.
  - Đọc thẳng từ công cụ, không tốn lượt dùng; tự cập nhật sau mỗi lượt. Thanh nhỏ trên ô nhập tóm tắt mức dùng của công cụ đang dùng (bấm vào để xem chi tiết).
- **Lệnh /**: gõ `/` trong ô chat để hiện danh sách lệnh (↑ ↓ chọn, Enter hoặc Tab dùng, Esc đóng). Xem hết ở **Tài khoản và cài đặt → Lệnh /** hoặc gõ `/help`.
  - Lệnh của HARU AI chạy ngay trong app: `/new`, `/clear`, `/model [tên]`, `/effort [mức]`, `/mode [hoi|sua|kehoach|tudong|tatca]`, `/usage`, `/status`, `/rename <tên>`, `/pin`, `/fork`, `/rewind`, `/window`, `/stop`, `/login`, `/terminal`, `/help`.
  - Lệnh của công cụ được gửi cho công cụ đó như gõ trong terminal: của Claude Code (khoảng 96 lệnh và skill, ví dụ `/context`, `/compact`, `/init`, `/code-review`) và của Antigravity (13 lệnh, ví dụ `/compact`, `/plan`, `/browser`, `/goal`). Danh sách lấy từ chính công cụ.
  - Codex: `/review [điều cần xem]` (xem lại thay đổi chưa commit), `/compact`, `/init` (tạo AGENTS.md), `/diff`, và các skill của Codex trong thư mục (gõ `/tên-skill việc cần làm`). HARU AI chuyển chúng thành yêu cầu tương ứng của Codex.
- Máy chạy xong hoặc chờ cho phép mà cửa sổ không ở trước: Windows hiện thông báo và biểu tượng nháy trên thanh tác vụ.

## Tài khoản

Mỗi công cụ dùng tài khoản đã đăng nhập sẵn của nó. **Tài khoản và cài đặt → Đăng nhập…** mở cửa sổ đăng nhập riêng của công cụ (`claude auth login`, `codex login`, `agy acp --login`), bạn tự đăng nhập ở đó. HARU AI không đọc, không lưu mật khẩu hay token.

## Không có

- So với app Claude: Artifacts (trang web chia sẻ), điều khiển cả máy tính (đã thử làm rồi gỡ vì kém bản chính thức).
- Claude Code: fast mode (`/fast`; Claude Code không cho bật ở chế độ app khác điều khiển), quay lại cả cuộc trò chuyện tới một tin nhắn (chỉ hoàn tác file được; muốn thử hướng khác thì tách nhánh), các màn hình tương tác của terminal (`/config`, `/mcp`… chỉ in ra chữ).
- Codex: Codex Cloud (việc chạy trên máy chủ OpenAI), hoàn tác luồng.
- Antigravity: phần của app IDE (trình soạn code, trang quản lý agent), chạy agent từ xa.

Kết nối claude.ai (Gmail, Drive, Notion, GitHub…), MCP, plugin, skill, CLAUDE.md của từng công cụ vẫn có hiệu lực: Claude Code nạp chúng như khi chạy trong terminal. Việc gì app chưa làm được: **Mở terminal** trong bảng cài đặt.

## Cách chạy bên trong

- Claude Code: `claude -p` với luồng JSON vào/ra (`--input-format stream-json --output-format stream-json`), câu xin phép qua `--permission-prompt-tool stdio`. Mỗi luồng một tiến trình, tự tắt sau 10 phút rảnh, mở lại bằng `--resume`.
- Codex: `codex app-server` (JSON-RPC, giao thức của app Codex), một tiến trình chung cho mọi luồng Codex.
- Antigravity: `agy acp` (Agent Client Protocol), một tiến trình chung.
- Mã: `src/main/engines/*.js` (ba bộ điều khiển), `src/main/main.js` (cửa sổ, lưu luồng), `src/renderer/` (giao diện), `src/shared/reduce.js` (gom sự kiện thành nội dung luồng).
- Dữ liệu luồng: `%APPDATA%\HARU AI\threads\*.json`.

## Phát triển

- Chạy thử từ mã: `npx electron .`
- Đóng gói lại: `dong_goi.cmd`
- Thử một bộ điều khiển không cần cửa sổ: `node tests/engine_smoke.js <claude|codex|agy> <model> <effort> "<việc>"`
- Tự thử trong app (cho người phát triển): thêm `--test-data=<thư mục>` để bài thử dùng dữ liệu riêng (không đụng luồng thật, chạy được cả khi HARU AI đang mở); `npx electron . --autosend=<job.json>` (xem `autosend` trong `main.js`); `AIDESK_TRACE=<file>` ghi mọi dòng trao đổi với công cụ.
- `probes/` (chỉ có trên máy phát triển, không có trong repo): script dò giao thức và bản mô tả giao thức Codex (`codex_schema`, `codex_ts` sinh từ `codex app-server generate-*`).
