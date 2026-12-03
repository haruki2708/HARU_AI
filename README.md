# AI Desk

Một cửa sổ cho ba công cụ lập trình bằng AI trên máy này: **Claude Code**, **Codex** và **Antigravity**. Dùng nội bộ.

Mở app: `dist\win-unpacked\AI Desk.exe` (có lối tắt "AI Desk" ngoài màn hình).

## Dùng

- **Luồng mới** (Ctrl+N): chọn thư mục làm việc, công cụ, model, mức suy nghĩ, chế độ quyền rồi gõ việc. Enter gửi, Shift+Enter xuống dòng.
- **Đính kèm**: kéo thả tệp hoặc ảnh vào cửa sổ, dán ảnh (Ctrl+V), hoặc bấm ＋. Ảnh được gửi cho model xem; tệp khác được báo bằng đường dẫn.
- **Đang chạy**: nút ■ (hoặc Esc) để dừng. Gõ thêm rồi gửi khi máy đang làm: Codex nhận ngay vào việc đang làm; Claude và Antigravity làm lời đó ngay sau khi lượt hiện tại xong.
- **Xin phép**: ở chế độ "Hỏi trước khi làm", mỗi lệnh hoặc lần sửa file hiện một ô với nút Cho phép / Cho phép trong cả phiên / Từ chối. "Tự duyệt tất cả" thì không hỏi.
- **Chỉ lập kế hoạch**: Claude viết kế hoạch rồi hiện ô "Duyệt kế hoạch, làm đi" / "Chưa, sửa tiếp".
- **Claude hỏi lựa chọn**: câu hỏi và các lựa chọn hiện thành chữ trong khung chat; bạn gõ câu trả lời (số thứ tự hoặc ý mình).
- **Mở lại luồng cũ**: bấm luồng ở cột trái rồi hỏi tiếp, công cụ nhớ cuộc trò chuyện (dùng phiên của chính công cụ).
- Một luồng giữ một công cụ. Đổi được model, mức suy nghĩ, chế độ quyền giữa chừng.
- **Mức dùng** (cột trái, hoặc gõ `/usage`): mỗi tài khoản một mục, mỗi giới hạn một thanh % đã dùng và giờ làm mới.
  - Claude Code: phiên 5 giờ, cả tuần, giới hạn riêng theo model (ví dụ Fable), tuần này dùng cho gì, tín dụng dùng thêm.
  - Antigravity: Gemini và nhóm Claude/GPT, mỗi nhóm giới hạn tuần và 5 giờ.
  - Codex: giới hạn theo gói (gói miễn phí là 30 ngày), số lượt làm mới miễn phí còn lại.
  - Đọc thẳng từ công cụ, không tốn lượt dùng; tự cập nhật sau mỗi lượt. Thanh nhỏ trên ô nhập tóm tắt mức dùng của công cụ đang dùng (bấm vào để xem chi tiết).
- **Lệnh /**: gõ `/` trong ô chat để hiện danh sách lệnh (↑ ↓ chọn, Enter hoặc Tab dùng, Esc đóng). Xem hết ở **Tài khoản và cài đặt → Lệnh /** hoặc gõ `/help`.
  - Lệnh của AI Desk chạy ngay trong app: `/new`, `/clear`, `/model [tên]`, `/effort [mức]`, `/mode [hoi|sua|kehoach|tatca]`, `/usage`, `/rename <tên>`, `/pin`, `/stop`, `/login`, `/terminal`, `/help`.
  - Lệnh của công cụ được gửi cho công cụ đó như gõ trong terminal: của Claude Code (khoảng 96 lệnh và skill, ví dụ `/context`, `/compact`, `/init`, `/code-review`) và của Antigravity (13 lệnh, ví dụ `/compact`, `/plan`, `/browser`, `/goal`). Danh sách lấy từ chính công cụ.
  - Codex chưa cho danh sách lệnh / qua chế độ này; trong luồng Codex dùng các lệnh của AI Desk.
- Máy chạy xong hoặc chờ cho phép mà cửa sổ không ở trước: Windows hiện thông báo và biểu tượng nháy trên thanh tác vụ.

## Điều khiển máy tính

- Nút **🖥 Máy tính** dưới ô chat (mặc định tắt, bật riêng từng luồng, có hỏi lại trước khi bật): cho AI chụp màn hình, bấm chuột, kéo, cuộn, gõ chữ (cả tiếng Việt) và nhấn phím trên máy này. Dùng được với cả ba công cụ.
- Khi AI cần nhìn hoặc thao tác, AI Desk tự thu nhỏ xuống thanh tác vụ; nó hiện lại khi cần bạn cho phép và khi xong lượt. AI không bấm, không gõ được vào chính cửa sổ AI Desk (nên không tự bấm "Cho phép" thay bạn được).
- Ở chế độ "Hỏi trước khi làm", mỗi thao tác hỏi bạn trước. "Tự duyệt tất cả" thì AI làm liền.
- **Dừng khẩn cấp: Ctrl+Alt+End** (dừng mọi luồng đang chạy), hoặc nút "Dừng tất cả" trên dải đỏ ở đầu cửa sổ.
- Ảnh chụp màn hình hiện trong thẻ công cụ và lưu ở `%APPDATA%\AI Desk\shots` (giữ 200 ảnh mới nhất). **Ảnh được gửi tới nhà cung cấp model** (Anthropic, Google hoặc OpenAI), kể cả thông báo bật lên trên màn hình lúc chụp.
- Giới hạn: chỉ màn hình chính; Windows không cho điều khiển cửa sổ chạy quyền quản trị (Run as administrator); mỗi ảnh tốn khoảng 1–1,5 nghìn token.
- Nút **🌐 Chrome** (chỉ Claude): bật Claude in Chrome (`--chrome`) để Claude điều khiển trình duyệt Chrome qua tiện ích Claude in Chrome đã cài.

## Tài khoản

Mỗi công cụ dùng tài khoản đã đăng nhập sẵn của nó. **Tài khoản và cài đặt → Đăng nhập…** mở cửa sổ đăng nhập riêng của công cụ (`claude auth login`, `codex login`, `agy`), bạn tự đăng nhập ở đó. AI Desk không đọc, không lưu mật khẩu hay token.

## Không có (so với app Claude)

Artifacts (trang web chia sẻ), điều khiển Chrome của Claude, chia đôi màn hình, hộp chọn câu trả lời (thay bằng gõ chữ). Kết nối claude.ai (Gmail, Drive, Notion, GitHub…), MCP, plugin, skill, CLAUDE.md của từng công cụ vẫn có hiệu lực: Claude Code nạp chúng như khi chạy trong terminal. Việc gì app chưa làm được: **Mở terminal** trong bảng cài đặt.

## Cách chạy bên trong

- Claude Code: `claude -p` với luồng JSON vào/ra (`--input-format stream-json --output-format stream-json`), câu xin phép qua `--permission-prompt-tool stdio`. Mỗi luồng một tiến trình, tự tắt sau 10 phút rảnh, mở lại bằng `--resume`.
- Codex: `codex app-server` (JSON-RPC, giao thức của app Codex), một tiến trình chung cho mọi luồng Codex.
- Điều khiển máy: máy chủ MCP `src/mcp/computer.js` (không thư viện ngoài) gọi `src/mcp/desk_input.exe` (C#, biên dịch bằng `csc` có sẵn trong Windows, mã ở `desk_input.cs`). Claude nhận qua `--mcp-config`, Codex qua `config.mcp_servers` của luồng, Antigravity qua `mcpServers` của phiên ACP. Khi đóng gói, thư mục `src/mcp` nằm ngoài gói asar (`asarUnpack`).
- Antigravity: `agy acp` (Agent Client Protocol), một tiến trình chung.
- Mã: `src/main/engines/*.js` (ba bộ điều khiển), `src/main/main.js` (cửa sổ, lưu luồng), `src/renderer/` (giao diện), `src/shared/reduce.js` (gom sự kiện thành nội dung luồng).
- Dữ liệu luồng: `%APPDATA%\AI Desk\threads\*.json`.

## Phát triển

- Chạy thử từ mã: `npx electron .`
- Đóng gói lại: `dong_goi.cmd`
- Thử một bộ điều khiển không cần cửa sổ: `node tests/engine_smoke.js <claude|codex|agy> <model> <effort> "<việc>"`
- Tự thử trong app (cho người phát triển): `npx electron . --autosend=<job.json>` (xem `autosend` trong `main.js`); `AIDESK_TRACE=<file>` ghi mọi dòng trao đổi với công cụ.
- `probes/`: bản ghi dò giao thức (`codex_schema`, `codex_ts` sinh từ `codex app-server generate-*`).
- Thử điều khiển máy **chỉ** bằng `probes/inputtest/run_helper_test.sh` và `run_engine_test.sh`: chúng mở một cửa sổ thử phủ màn hình, dừng nếu cửa sổ đó không ở trên cùng, và khoá công cụ chỉ thao tác được trên cửa sổ đó (`AIDESK_ONLY_PID`). Đừng chạy `desk_input.exe` không khoá khi có người đang dùng máy.
