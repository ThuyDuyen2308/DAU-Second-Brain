// web/scripts/test-smtp-connection.js
const path = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

const nodemailer = require("nodemailer");

async function verifySmtpConnection() {
  console.log("============================================================");
  console.log("   KIỂM TRA CẤU HÌNH VÀ KẾT NỐI SMTP GMAIL (DAU SECOND BRAIN)");
  console.log("============================================================\n");

  const host = process.env.SMTP_HOST?.trim();
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER?.trim();
  const rawPass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim();

  // 1. Kiểm tra sự tồn tại của các biến
  const maskEmail = (em) => (em ? em.replace(/(.{3})(.*)(@.*)/, "$1***$3") : "[CHƯA CẤU HÌNH]");
  console.log("1. KIỂM TRA ĐẦY ĐỦ CÁC BIẾN MÔI TRƯỜNG:");
  console.log("   - SMTP_HOST :", host || "[CHƯA CẤU HÌNH]");
  console.log("   - SMTP_PORT :", port || "[CHƯA CẤU HÌNH]");
  console.log("   - SMTP_USER :", maskEmail(user));
  console.log("   - SMTP_PASS :", rawPass ? `[ĐÃ CẤU HÌNH - ${rawPass.length} ký tự, đã ẩn bảo mật]` : "[CHƯA CẤU HÌNH]");
  console.log("   - SMTP_FROM :", from || "[CHƯA CẤU HÌNH]");

  if (!host || !user || !rawPass) {
    console.error("\n[THẤT BẠI] Thiếu các biến bắt buộc SMTP_HOST, SMTP_USER hoặc SMTP_PASS.");
    process.exit(1);
  }

  // 2. Thử kết nối với transporter.verify()
  // Lưu ý với Gmail App Password: kiểm tra xem có cần loại bỏ khoảng trắng hay không
  console.log("\n2. KIỂM TRA KẾT NỐI VÀ XÁC THỰC VỚI GMAIL SMTP (transporter.verify()):");

  // Chuẩn hóa mật khẩu ứng dụng Gmail (nếu chứa khoảng trắng như 'xxxx yyyy zzzz wwww')
  const cleanPass = rawPass.replace(/\s+/g, "");

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass: cleanPass,
    },
  });

  try {
    console.log("   Đang gửi lệnh EHLO/STARTTLS và xác thực đến", host + ":" + port, "...");
    await transporter.verify();
    console.log("   -> [THÀNH CÔNG] Máy chủ SMTP Gmail đã xác thực thành công tài khoản!");
    console.log("   -> Cổng kết nối và thông tin đăng nhập hoàn toàn chính xác.");
    return { success: true, cleanPass };
  } catch (err) {
    console.error("   -> [THẤT BẠI] Lỗi kết nối SMTP:", err.message);
    if (err.code === "EAUTH") {
      console.error("   -> Gợi ý: Lỗi xác thực EAUTH. Hãy kiểm tra xem Mật khẩu ứng dụng (App Password) của tài khoản Google đã được kích hoạt đúng chưa.");
    }
    process.exit(1);
  }
}

verifySmtpConnection();
