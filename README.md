# WebThuêSố

Web quản lý thuê số, tài khoản riêng và hội thoại SMS/OTP theo giao diện tham chiếu. Thư mục web: `C:\Users\congn\Pictures\webthueso`.

## Thử ngay

Cần Node.js 24+. Nếu chép mã sang máy khác, chạy `npm.cmd install` một lần để cài thư viện, gồm chức năng xuất Excel. Nhấp đúp `demo.bat`, mở [bản demo](http://localhost:3981).

| Tài khoản demo | Tên đăng nhập | Mật khẩu |
| --- | --- | --- |
| Admin | admin | DemoAdmin@2026 |
| Khách | khach | DemoKhach@2026 |
| Khách khác | minhanh | DemoKhach@2026 |

Demo chỉ dùng SIM và OTP mô phỏng; không gọi Firebase hoặc mở cổng COM. Dữ liệu mất khi tắt máy chủ. Không kết nối ToolGSM thật vào cổng demo.

## Chạy bản chính và kết nối máy GSM

Mặc định **`GSM_TRANSPORT=worker`**: ToolGSM gửi dữ liệu tới web bằng khóa riêng cho từng máy. Không cần Firebase Admin, không cần cho khách đọc/ghi Firebase. Tài khoản, quyền cấp số, khóa máy đã băm và dữ liệu SIM/SMS được lưu trong SQLite của máy chủ.

1. Chạy `start.bat`, mở [trang quản trị](http://localhost:3980/admin).
2. Lần đầu, nhập mã khởi tạo in trong cửa sổ máy chủ để tạo admin. Không có mật khẩu mặc định ở bản chính.
3. Mở tab **Máy GSM → Kết nối máy GSM**. Nhập tên dễ nhớ và mã máy duy nhất, ví dụ `GSM_PHONG_1`.
4. Lưu thông tin trả về: URL web, mã worker, khóa. Khóa chỉ hiện một lần. Không đưa khóa cho khách thuê.
5. Trên máy chạy ToolGSM, tắt bản ToolGSM cũ trước; chạy bằng PowerShell:

   ```powershell
   cd C:\Users\congn\Pictures\webthueso
   .\scripts\connect-gsm.ps1
   ```

6. Nhập URL web, mã worker và khóa. Khóa được hỏi ở chế độ ẩn, truyền riêng cho tiến trình ToolGSM, không lưu vào file cấu hình. Công cụ tự chọn bản dựng mới nếu có hoặc hỏi đường dẫn `ToolGSM.exe`.
7. Trong ToolGSM mới, mở **Cài đặt → Đồng bộ Web / ToolWeb → Bật đồng bộ SIM, SMS và OTP lên web**, rồi lưu. Mã máy do web cấp; chế độ worker không gửi dữ liệu sang Firebase.
8. Quay lại tab **Máy GSM**: kiểm tra trạng thái, lần kết nối cuối và số SIM. Sang **Kho số** để kiểm tra số và nhà mạng trước khi cấp cho khách.

Bản ToolGSM đã được dựng phục vụ luồng này:

```text
C:\Users\congn\Pictures\tool\toolgsm\.codex-build\webthueso-secure\bin\gsm\debug\ToolGSM.exe
```

Giữ nguyên cả thư mục cạnh EXE. Đây là bản dựng phụ thuộc .NET Desktop/ASP.NET Core 10.0.13 trở lên, không phải gói portable tự chứa toàn bộ runtime/Python. Máy khác cần runtime phù hợp hoặc cần đóng gói bản phát hành đầy đủ. Mã nguồn ToolGSM đã được cập nhật ở `Services/ToolGsmWebTransport.cs`, `FirebaseService.cs`, `FirebaseOtpService.cs`, luồng SMS trong `MainViewModel.cs` và màn hình cài đặt. Không tự thay EXE đang chạy, không tự đổi cấu hình hoặc Firebase rules thật.

`connect-gsm.ps1` chỉ chấp nhận HTTPS cho kết nối từ xa; HTTP chỉ được phép với localhost. Cần khởi động ToolGSM bằng công cụ này trong mỗi phiên để dùng kênh worker. Nếu mở EXE trực tiếp không có cấu hình worker, ToolGSM vẫn dùng chế độ cũ. Cấu hình worker thiếu/sai sẽ bị từ chối, không âm thầm quay lại Firebase.

## Mỗi màn hình dùng làm gì

### Khách hàng

- **Tạo khách hàng**: nhập tên hiển thị, tài khoản, mật khẩu 10–128 ký tự, hạn thuê và quyền gửi.
- Bên trái form là thông tin tài khoản; bên phải là danh sách số. Chọn từng số hoặc nhập tổng số lượng cần cấp rồi bấm **Chọn tự động**.
- Chọn tự động thay thế lựa chọn hiện tại theo bộ lọc máy/nhà mạng. **Chọn số đang lọc** thêm các số còn có thể chọn; **Bỏ chọn** bỏ toàn bộ lựa chọn. Chỉ khi bấm **Lưu** mới áp dụng.
- Không mặc định 32 số. Cấp 0, 1, 2, 7, 65… theo kho thực tế; giới hạn bảo vệ dữ liệu là 10.000 số/gói. Không tạo cổng SIM giả để lấp chỗ trống.
- **Bấm tên khách**: xem trạng thái, hạn thuê, lần đăng nhập cuối, đầu số nhận, ghi chú nội bộ và các số được cấp.
- **Tài khoản & số**: đổi tên/tài khoản, đặt lại mật khẩu, gia hạn, thêm/bớt số. Mật khẩu trống giữ mật khẩu cũ. Đặt lại mật khẩu sẽ thu hồi các phiên đăng nhập.
- **Sao chép link**: link cố định `/r/<id>`. Khách phải đăng nhập đúng tài khoản; biết link không tự có quyền.
- **Khóa**: đăng xuất khách, chặn truy cập và giải phóng số; mở lại kiểm tra cấp trùng. Gói hết hạn cũng không còn truy cập/cấp số độc quyền. **Xóa** thu hồi gói và xóa tài khoản/lịch sử của khách sau hộp xác nhận.
- Khi gia hạn gói đã hết hạn, chọn hạn mới trong tương lai hoặc để trống để không giới hạn. Ngày nhập theo múi giờ của máy đang thao tác; thời gian hiển thị trong danh sách theo giờ Việt Nam.

Một số chỉ cấp cho một gói đang hoạt động. Số mới phải đang online; số offline đã cấp được giữ lại khi sửa gói. SIM thay trên cùng cổng không tự cấp số mới cho khách cũ.

### Kho số

Tìm theo số, máy, COM hoặc nhà mạng; lọc số có thể cấp, đã cấp và offline. Hiển thị chủ thuê hiện tại. SIM được coi là offline khi mất heartbeat quá 60 giây. Kho chỉ quản lý dữ liệu nhận từ máy, không sửa số điện thoại trực tiếp trên web.

### Máy GSM

- **Kết nối máy GSM**: cấp khóa ngẫu nhiên cho một máy duy nhất.
- Khóa gắn với mã bản cài của máy kết nối đầu tiên, chỉ có quyền trên dữ liệu/lệnh của máy đó. Đây là ràng buộc theo mã bản cài gửi lên, không phải chứng thực phần cứng.
- **Đổi khóa**: khóa cũ mất hiệu lực, giải phóng ràng buộc cài đặt để kết nối lại. Nhập khóa mới vào công cụ và mở lại ToolGSM.
- **Thu hồi**: ngừng nhận đồng bộ/lệnh mới; đánh dấu máy offline, hủy lệnh đang chờ và giải phóng giữ cổng. SMS đã chuyển sang nhà mạng không thể thu hồi.
- **Hướng dẫn**: các bước kết nối cùng thông tin mã máy/worker. Không thể xem lại khóa cũ; mất khóa thì đổi khóa.

### Nhật ký

Xem/tìm các thao tác đăng nhập, tạo/cập nhật/khóa/xóa khách, đổi mật khẩu và tạo/đổi/thu hồi khóa máy. Giao diện hiển thị 40 mục gần nhất; máy chủ giữ tối đa 2.000 mục. Đây chưa phải hệ thống giám sát/chống xâm nhập độc lập.

### Không gian khách

- Tìm SIM, lọc Online/Offline; chép số theo `0xxx`, `84xxx` hoặc bỏ đầu `0`. Chép danh sách chỉ lấy các số đang lọc.
- Chọn SIM để mở hội thoại. Trên điện thoại dùng nút quay lại để về danh sách số.
- Tìm nội dung, OTP hoặc người gửi trong tối đa 200 tin đang tải của số hiện tại. **Xuất Excel** tải file `.xlsx` thật với tối đa 200 tin gần nhất: có tiêu đề, bộ lọc và cố định hàng đầu. Số điện thoại/OTP giữ nguyên số 0 ở đầu; nội dung luôn được ghi dạng văn bản, không trở thành công thức. Mỗi tài khoản được xuất tối đa 6 lần/phút; máy chủ kiểm tra lại quyền trước khi trả file.
- Bấm mã OTP để sao chép. OTP/SMS chỉ hiển thị theo lần cấp số hiện tại, không kéo lịch sử của người thuê trước.
- Nhập số nhận được admin cho phép và nội dung, rồi **Gửi SMS**. Enter gửi; Shift+Enter xuống dòng. Nút gửi bị khóa khi thiếu nội dung, offline, đang xử lý, hết hạn mức hoặc trong khoảng nghỉ; tooltip và bộ đếm cho biết lý do.
- Tin gửi phân biệt: đang chờ máy, đang gửi, đã gửi/chờ phản hồi, có thể đã gửi, lỗi, hết thời gian, đã hủy và đã nhận OTP. “Đã gửi” là kết quả máy/modem báo, không phải biên nhận giao tới người nhận. Không tự gửi lại khi trạng thái không chắc chắn.
- Biểu tượng thông tin cho biết gói thuê; biểu tượng cài đặt để đổi mật khẩu. Đổi mật khẩu kết thúc toàn bộ phiên.

Hạn mức tính **lượt yêu cầu gửi**, không phải số đoạn SMS nhà mạng tính cước. Tin dài có thể bị chia thành nhiều đoạn. Mặc định 100 lượt/ngày theo giờ Việt Nam, cách 30 giây, chỉ gửi `8500`, `7539`; admin chỉnh giới hạn 1–5.000 lượt và khoảng nghỉ 5–3.600 giây.

## Bảo mật và giới hạn vận hành

- Mật khẩu dùng scrypt với salt riêng; token phiên và khóa worker lưu dạng băm. Phiên cookie HttpOnly/SameSite Strict, 12 giờ; khi đặt HTTPS sẽ có Secure. API thay đổi kiểm tra CSRF/Origin; đăng nhập có hạn chế theo tài khoản/IP. CSP chặn script ngoài, inline script và nhúng frame.
- Chỉ phục vụ file công khai trong danh sách cho phép; không phục vụ `.env`, SQLite hoặc mã máy chủ.
- Worker không đọc tài khoản, quyền thuê hay dữ liệu máy khác, không sửa nội dung lệnh hoặc thời gian giữ số. Claim có ETag; máy và web kiểm tra lại hạn lệnh/hạn thuê, quyền cấp số, đầu số nhận và SIM trước khi gửi. Sau khi đã đưa lệnh sang modem/nhà mạng thì không thể bảo đảm thu hồi tác vụ đang thực hiện.
- Chế độ worker nhận **từng sự kiện SMS**, ghi ngay vào SQLite và chống trùng khi gửi lại. ToolGSM thử gửi lại tối đa 3 lần khi lỗi kết nối. Chưa có hàng đợi sự kiện bền vững trên đĩa: mất mạng kéo dài hoặc tắt ToolGSM lúc chờ vẫn có thể mất đồng bộ một tin. Hộp thư modem/ToolGSM vẫn là nguồn đối chiếu.
- Lịch sử web giữ 30 ngày, API trả 200 tin gần nhất/cổng/lần cấp. SQLite và bản sao lưu chứa số/SMS nhạy cảm: bảo vệ tài khoản Windows và thư mục dữ liệu. Dừng web rồi sao lưu toàn bộ `data`; chưa có sao lưu tự động/khôi phục admin bằng email/2FA.
- Chạy một tiến trình Node với ổ đĩa bền vững. Không chạy nhiều web quản lý cùng một kho bằng các SQLite riêng. Chưa kiểm thử tải lớn hoặc triển khai nhiều máy chủ.
- Chưa có thanh toán, ví tiền, tự mua số hoặc tự gia hạn. Admin quản lý cấp số/thời hạn.

## Đưa lên tên miền

### Chưa có tên miền: mở link HTTPS miễn phí tạm thời

Đã có công cụ **`share-free.bat`**, phù hợp để thử luồng cho thuê thực tế trên máy GSM đang bật liên tục:

1. Chạy `start.bat` và tạo admin thật tại `http://localhost:3980/admin` bằng mã khởi tạo in trong cửa sổ máy chủ. Tài khoản demo không áp dụng cho bản chính.
2. Đóng cửa sổ `start.bat`; chỉ chạy một máy chủ với cùng SQLite.
3. Chạy **`share-free.bat`**. Lần đầu công cụ tải `cloudflared` từ kho chính thức Cloudflare/GitHub, kiểm tra SHA-256 rồi tạo URL `https://...trycloudflare.com`.
4. Mở địa chỉ **ADMIN** được in ra, đăng nhập admin. Công cụ tự cấu hình HTTPS origin và cookie Secure cho đúng địa chỉ mới.
5. Trong tab **Máy GSM**, tạo khóa và mở ToolGSM mới bằng `scripts/connect-gsm.ps1`. Nếu chạy cùng máy web, URL worker có thể dùng `http://127.0.0.1:3980` để không phải đổi cấu hình worker khi địa chỉ công khai thay đổi. Bật đồng bộ và kiểm tra SIM trong Kho số.
6. **Khách hàng → Tạo khách → chọn số → lưu → Sao chép link**. Gửi link HTTPS đó cùng tài khoản và mật khẩu riêng cho khách. Không gửi tài khoản admin/khóa máy GSM.

Giữ máy tính, Internet, cửa sổ share-free và ToolGSM hoạt động. Ctrl+C trong cửa sổ share-free đóng tunnel/web; dữ liệu SQLite vẫn ở máy. Công cụ từ chối mở công khai nếu chưa có admin.

Cloudflare Quick Tunnel không cần tài khoản/tên miền nhưng **URL đổi khi mở lại tunnel**, không có cam kết uptime và chỉ được khuyến nghị cho thử nghiệm/phát triển. Khi URL đổi, đăng nhập admin bằng URL mới rồi sao chép lại link khách; tài khoản, quyền cấp số và đường dẫn `/r/<id>` trong SQLite không đổi. Để cho thuê lâu dài cần URL ổn định bằng tunnel có tên/tên miền hoặc máy chủ có lưu trữ bền vững. [Tài liệu và giới hạn Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

### Khi có tên miền/hosting ổn định

Đặt HTTPS reverse proxy trước Node, giữ cổng 3980 nội bộ. Trong `.env.local` đặt `PUBLIC_ORIGIN=https://ten-mien-cua-ban`, `COOKIE_SECURE=1`, `GSM_TRANSPORT=worker`. Chỉ bật `TRUST_PROXY=1` khi proxy tin cậy ghi đè X-Forwarded-For. Mặc định bind 127.0.0.1; link localhost chỉ dùng cùng máy.

Không tự triển khai tên miền/HTTPS, không thay đổi rules trên Firebase thật. Chế độ mới không phụ thuộc Firebase, nhưng các bản ToolGSM cũ/Firebase cũ có thể vẫn đang chạy riêng và cần được quản trị an toàn. Không bật rules công khai để kết nối web.

Chế độ Firebase cũ chỉ dành cho tương thích khi chủ hệ thống đã kiểm soát quyền: đặt rõ `GSM_TRANSPORT=firebase`, cài thư viện bằng `npm.cmd install`, cấu hình `GOOGLE_APPLICATION_CREDENTIALS`/`FIREBASE_SERVICE_ACCOUNT_JSON` và database URL. Chế độ này vẫn dựa vào snapshot tin mới nhất; không nhận sự kiện qua worker. Hướng dẫn máy GSM trong UI dành cho chế độ worker. Không trộn hai chế độ trong vận hành.

## Kiểm thử

```powershell
npm.cmd test
npm.cmd run check
npm.cmd run test:gsm
```

`test:gsm` cần .NET 10 và mã `toolgsm` ở đường dẫn như workspace hiện tại. Chạy mã C# transport thật với máy chủ test, kiểm tra snapshot, ETag claim, cấp quyền thực thi, nhận hai sự kiện SMS, chống trùng và trả kết quả về đúng hộp thư. Fingerprint/settings được giả lập trong harness; không mở COM hoặc gọi Firebase.

Đã kiểm thử UI ở 1366×900 và 390×844: điều hướng, tạo khóa demo, chi tiết khách, chỉnh phân số/báo thiếu số, tìm hội thoại, gửi/nhận OTP mô phỏng. Chức năng xuất đã đổi sang Excel `.xlsx`. Chưa kiểm chứng SIM vật lý, SMS có cước thật, HTTPS production hoặc chạy dài ngày.

ToolGSM yêu cầu runtime .NET 10.0.13 trở lên thay vì phụ thuộc bản shared framework cũ, theo [thông báo bảo mật Microsoft/.NET](https://github.com/advisories/GHSA-846f-f764-76mx). Máy kiểm thử có runtime 10.0.15. Máy vận hành vẫn cần cập nhật hệ điều hành và runtime phù hợp.
