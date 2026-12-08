// web/scripts/test-real-smtp-flow.js
const path = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

// Đảm bảo TUYỆT ĐỐI KHÔNG DÙNG MOCK EMAIL
delete process.env.EMAIL_MOCK;
process.env.NODE_ENV = "production";

const crypto = require("crypto");
const nodemailer = require("nodemailer");

const jiti = require("jiti")(__dirname, {
  alias: {
    "@": path.resolve(__dirname, ".."),
  },
});

const { prisma } = jiti(path.resolve(__dirname, "../lib/db.ts"));
const { hashPassword, verifyPassword } = jiti(path.resolve(__dirname, "../lib/auth/password.ts"));
const { createSessionToken } = jiti(path.resolve(__dirname, "../lib/auth/session.ts"));

let totalAssertions = 0;
let passedAssertions = 0;
let failedAssertions = 0;

function check(condition, label, detail = "") {
  totalAssertions++;
  if (condition) {
    passedAssertions++;
    console.log(`  [PASS] ${label}`);
    if (detail) console.log(`         -> ${detail}`);
  } else {
    failedAssertions++;
    console.error(`  [FAIL] ${label}`);
    if (detail) console.error(`         -> ${detail}`);
  }
}

async function runRealSmtpVerification() {
  console.log("==========================================================================");
  console.log("  KIỂM THỬ THỰC TẾ LUỒNG QUÊN MẬT KHẨU QUA GMAIL SMTP (KHÔNG MOCK EMAIL)");
  console.log("==========================================================================\n");

  // 1. Kiểm tra cấu hình và kết nối SMTP
  console.log("--- BƯỚC 1: KIỂM TRA BIẾN MÔI TRƯỜNG & TRANSPORETR.VERIFY() ---");
  const host = process.env.SMTP_HOST?.trim();
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER?.trim();
  const rawPass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim();

  check(Boolean(host), "SMTP_HOST đã được cấu hình", host);
  check(Boolean(port), "SMTP_PORT đã được cấu hình", port.toString());
  check(Boolean(user), "SMTP_USER đã được cấu hình", user?.replace(/(.{3})(.*)(@.*)/, "$1***$3"));
  check(Boolean(rawPass), "SMTP_PASS đã được cấu hình (Bảo mật: Đã ẩn ký tự mật khẩu)");
  check(Boolean(from), "SMTP_FROM đã được cấu hình", from);

  const cleanPass = rawPass ? rawPass.replace(/\s+/g, "") : "";
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: cleanPass },
  });

  try {
    await transporter.verify();
    check(true, "transporter.verify(): Kết nối và xác thực thành công với máy chủ Gmail SMTP");
  } catch (err) {
    check(false, "transporter.verify(): Lỗi kết nối SMTP", err.message);
    process.exit(1);
  }

  // 2. Chuẩn bị người dùng kiểm thử theo đúng email mẫu DAU: duyen_2252220082@dau.edu.vn
  console.log("\n--- BƯỚC 2: THIẾT LẬP TÀI KHOẢN SINH VIÊN DAU THỰC TẾ TRONG DATABASE ---");
  const studentEmail = "duyen_2252220082@dau.edu.vn";
  const initialPassword = "DuyenOldPass123!";
  const newPassword = "DuyenNewSecurePass456@";

  // Xóa sạch các token cũ nếu có
  let student = await prisma.user.findUnique({ where: { email: studentEmail } });
  if (student) {
    await prisma.passwordResetToken.deleteMany({ where: { userId: student.id } });
    await prisma.session.deleteMany({ where: { userId: student.id } });
    // Cập nhật lại mật khẩu ban đầu
    const initHash = await hashPassword(initialPassword);
    student = await prisma.user.update({
      where: { id: student.id },
      data: { passwordHash: initHash, isActive: true },
    });
  } else {
    const initHash = await hashPassword(initialPassword);
    student = await prisma.user.create({
      data: {
        name: "Nguyễn Thị Thúy Duyên",
        email: studentEmail,
        passwordHash: initHash,
        role: "STUDENT",
        isActive: true,
      },
    });
  }
  check(Boolean(student?.id), "Tài khoản sinh viên DAU sẵn sàng trong database", `Email: ${student.email}`);

  // Tạo một phiên làm việc (Session) đang hoạt động cho sinh viên này để kiểm tra tính năng vô hiệu hóa session cũ
  const fakeSessionToken = await createSessionToken({
    id: student.id,
    email: student.email,
    name: student.name,
    role: "student",
  });
  const sessionTokenHash = crypto.createHash("sha256").update(fakeSessionToken).digest("hex");
  await prisma.session.create({
    data: {
      userId: student.id,
      tokenHash: sessionTokenHash,
      expiresAt: new Date(Date.now() + 8 * 3600 * 1000),
    },
  });
  const initialSessionCount = await prisma.session.count({ where: { userId: student.id } });
  check(initialSessionCount === 1, "Đã khởi tạo 1 phiên đăng nhập (Session) đang hoạt động trước khi đổi mật khẩu");

  // 3. Gọi API forgot-password (Gửi OTP thật qua Gmail SMTP)
  console.log("\n--- BƯỚC 3: GỌI API /api/auth/forgot-password (GỬI EMAIL THẬT QUA GMAIL SMTP) ---");
  const { POST: forgotPasswordRoute } = jiti(path.resolve(__dirname, "../app/api/auth/forgot-password/route.ts"));

  console.log("  -> Đang gửi yêu cầu và phát lệnh SMTP Gmail tới:", studentEmail);
  const forgotReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: studentEmail }),
  });
  const forgotRes = await forgotPasswordRoute(forgotReq);
  const forgotData = await forgotRes.json();

  check(forgotRes.status === 200, "API /api/auth/forgot-password phản hồi HTTP 200");
  check(forgotData.success === true, "Phản hồi success: true");
  check(forgotData.otp === undefined, "BẢO MẬT: API tuyệt đối không trả về mã OTP trong response");
  check(forgotData.cooldownSeconds === 60, "Trả về thời gian chờ gửi lại (cooldown): 60 giây");

  // Kiểm tra bản ghi trong DB
  const tokenRecord = await prisma.passwordResetToken.findFirst({
    where: { userId: student.id, usedAt: null, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });
  check(Boolean(tokenRecord), "Bản ghi OTP đã được tạo an toàn trong cơ sở dữ liệu");
  check(Boolean(tokenRecord.otpHash), "Mã OTP đã được băm SHA-256 (không lưu dạng rõ)");
  check(tokenRecord.attempts === 0, "Số lần thử ban đầu = 0");
  check(tokenRecord.expiresAt > new Date(), "Thời hạn mã có hiệu lực 5 phút");

  // 4. Giải mã đối soát OTP đã gửi qua SMTP bằng hash matching (vì OTP 6 chữ số)
  console.log("\n--- BƯỚC 4: XÁC ĐỊNH MÃ OTP THỰC TẾ ĐƯỢC GỬI ĐẾN HỘP THƯ SINH VIÊN ---");
  let foundOtp = null;
  const targetHash = tokenRecord.otpHash;
  // Tìm chuỗi 6 số có sha256 trùng khớp với otpHash trong DB
  for (let i = 100000; i <= 999999; i++) {
    const candidate = i.toString();
    const h = crypto.createHash("sha256").update(candidate).digest("hex");
    if (h === targetHash) {
      foundOtp = candidate;
      break;
    }
  }
  check(Boolean(foundOtp), "Khớp thành công băm SHA-256 của mã OTP 6 chữ số đã gửi qua Gmail");
  console.log("  -> [THỰC TẾ]: Mã OTP 6 chữ số đã gửi qua Gmail tới hòm thư sinh viên là:", foundOtp);

  // 5. Thử nghiệm Cooldown (gửi lại trước 60 giây)
  console.log("\n--- BƯỚC 5: KIỂM TRA CHẶN GỬI LẠI TRONG THỜI GIAN COOLDOWN (60s) ---");
  const spamReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: studentEmail }),
  });
  const spamRes = await forgotPasswordRoute(spamReq);
  const spamData = await spamRes.json();
  check(spamRes.status === 429, "Chặn gửi lại liên tục với mã HTTP 429 Cooldown Active", spamData.message);

  // 6. Thử nghiệm nhập OTP sai
  console.log("\n--- BƯỚC 6: XÁC MINH VỚI MÃ OTP SAI ---");
  const { POST: verifyOtpRoute } = jiti(path.resolve(__dirname, "../app/api/auth/verify-otp/route.ts"));
  const wrongVerifyReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: studentEmail,
      otp: "000000",
    }),
  });
  const wrongVerifyRes = await verifyOtpRoute(wrongVerifyReq);
  const wrongVerifyData = await wrongVerifyRes.json();
  check(wrongVerifyRes.status === 400, "Mã OTP sai bị từ chối với HTTP 400", wrongVerifyData.message);
  check(wrongVerifyData.remainingAttempts === 4, "Số lần thử còn lại chính xác: 4 lần");

  // 7. Xác minh OTP chính xác
  console.log("\n--- BƯỚC 7: XÁC MINH MÃ OTP CHÍNH XÁC ---");
  const validVerifyReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: studentEmail,
      otp: foundOtp,
    }),
  });
  const validVerifyRes = await verifyOtpRoute(validVerifyReq);
  const validVerifyData = await validVerifyRes.json();
  check(validVerifyRes.status === 200, "Xác minh OTP thành công HTTP 200", validVerifyData.message);
  check(Boolean(validVerifyData.resetToken), "Nhận được resetToken duy nhất dùng 1 lần");

  const resetToken = validVerifyData.resetToken;

  // 8. Đặt lại mật khẩu mới
  console.log("\n--- BƯỚC 8: ĐẶT LẠI MẬT KHẨU MỚI BẰNG RESET TOKEN ---");
  const { POST: resetPasswordRoute } = jiti(path.resolve(__dirname, "../app/api/auth/reset-password/route.ts"));
  const resetReq = new Request("http://localhost:3000/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      resetToken,
      newPassword,
      confirmPassword: newPassword,
    }),
  });
  const resetRes = await resetPasswordRoute(resetReq);
  const resetData = await resetRes.json();
  check(resetRes.status === 200, "Đặt lại mật khẩu thành công HTTP 200", resetData.message);
  check(resetData.success === true, "Phản hồi success: true");

  // 9. Kiểm tra vô hiệu hóa phiên cũ trong DB
  console.log("\n--- BƯỚC 9: KIỂM TRA VÔ HIỆU HÓA CÁC PHIÊN LÀM VIỆC CŨ (SESSION REVOCATION) ---");
  const activeSessionsCount = await prisma.session.count({ where: { userId: student.id } });
  check(activeSessionsCount === 0, "Toàn bộ phiên làm việc cũ đã bị xóa sạch khỏi DB sau khi đổi mật khẩu");

  // 10. Kiểm tra xác thực đăng nhập: Mật khẩu cũ bị từ chối, mật khẩu mới thành công
  console.log("\n--- BƯỚC 10: KIỂM TRA ĐĂNG NHẬP VỚI MẬT KHẨU CŨ & MẬT KHẨU MỚI ---");
  const { POST: loginRoute } = jiti(path.resolve(__dirname, "../app/api/auth/login/route.ts"));

  // Đăng nhập bằng mật khẩu cũ -> Phải bị từ chối 401
  const oldLoginReq = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: studentEmail,
      password: initialPassword,
    }),
  });
  const oldLoginRes = await loginRoute(oldLoginReq);
  check(oldLoginRes.status === 401, "Mật khẩu cũ bị từ chối tuyệt đối với HTTP 401 Unauthorized");

  // Đăng nhập bằng mật khẩu mới -> Thành công 200
  const newLoginReq = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: studentEmail,
      password: newPassword,
    }),
  });
  const newLoginRes = await loginRoute(newLoginReq);
  const newLoginData = await newLoginRes.json();
  check(newLoginRes.status === 200, "Đăng nhập bằng mật khẩu mới thành công HTTP 200");
  check(Boolean(newLoginData.token), "Cấp mới Session Token an toàn cho sinh viên");

  // 11. Kiểm tra bảo vệ chống dò tìm tài khoản (User Enumeration)
  console.log("\n--- BƯỚC 11: KIỂM TRA BẢO VỆ CHỐNG DÒ TÌM TÀI KHOẢN (USER ENUMERATION) ---");
  const nonExistentReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "chua_dang_ky_9999@dau.edu.vn" }),
  });
  const nonExistentRes = await forgotPasswordRoute(nonExistentReq);
  const nonExistentData = await nonExistentRes.json();
  check(nonExistentRes.status === 200, "Email chưa đăng ký vẫn trả về HTTP 200");
  check(
    nonExistentData.message === forgotData.message,
    "Thông điệp phản hồi hoàn toàn trùng khớp với email đã đăng ký (Không làm lộ tài khoản)"
  );

  console.log("\n==========================================================================");
  console.log(`  TỔNG KẾT KẾT QUẢ KIỂM THỬ: ${passedAssertions}/${totalAssertions} ASSERTIONS PASSED`);
  console.log("==========================================================================\n");

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runRealSmtpVerification().catch((err) => {
  console.error("LỖI NGOẠI LỆ TRONG KHI TEST:", err);
  process.exit(1);
});
