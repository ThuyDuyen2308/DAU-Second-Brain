// web/test-forgot-password-otp.js
const path = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, ".env.local") });

// Bật cờ mock email để test suite có thể đọc OTP được phát hành
process.env.EMAIL_MOCK = "true";

const jiti = require("jiti")(__dirname, {
  alias: {
    "@": __dirname,
  },
});

const { prisma } = jiti(path.resolve(__dirname, "lib/db.ts"));
const { hashPassword, verifyPassword } = jiti(path.resolve(__dirname, "lib/auth/password.ts"));
const { getLastMockOtp, clearMockInbox } = jiti(path.resolve(__dirname, "lib/auth/email.ts"));

let passedTests = 0;
let failedTests = 0;

function assert(condition, message, detail = "") {
  if (condition) {
    console.log(`  [OK] ${message}`);
    if (detail) console.log(`       -> ${detail}`);
    passedTests++;
  } else {
    console.error(`  [FAIL] ${message}`);
    if (detail) console.error(`       -> ${detail}`);
    failedTests++;
  }
}

async function runTestSuite() {
  console.log("\n==========================================================================");
  console.log("  KIỂM THỬ TOÀN DIỆN CHỨC NĂNG QUÊN MẬT KHẨU EMAIL OTP (DAU SECOND BRAIN)");
  console.log("==========================================================================\n");

  const testSuffix = Date.now();
  // Email sinh viên mẫu đúng chuẩn DAU: duyen_2252220082@dau.edu.vn
  const testStudentEmail = `duyen_${testSuffix}@dau.edu.vn`;
  const initialPassword = "initial_pass_123!";
  const newPassword = "new_strong_password_456@";

  // 1. Setup user trong DB
  console.log("-- TEST CASE 1: THIẾT LẬP TÀI KHOẢN SINH VIÊN KIỂM THỬ --");
  const initialHash = await hashPassword(initialPassword);
  const user = await prisma.user.create({
    data: {
      name: "Nguyễn Thị Duyên",
      email: testStudentEmail,
      passwordHash: initialHash,
      role: "STUDENT",
    },
  });
  assert(Boolean(user && user.id), "Tạo sinh viên kiểm thử thành công", `Email: ${user.email}`);

  const { POST: forgotPasswordRoute } = jiti(path.resolve(__dirname, "app/api/auth/forgot-password/route.ts"));
  const { POST: verifyOtpRoute } = jiti(path.resolve(__dirname, "app/api/auth/verify-otp/route.ts"));
  const { POST: resetPasswordRoute } = jiti(path.resolve(__dirname, "app/api/auth/reset-password/route.ts"));
  const { POST: loginRoute } = jiti(path.resolve(__dirname, "app/api/auth/login/route.ts"));

  // 2. Email sai định dạng
  console.log("\n-- TEST CASE 2: TỪ CHỐI EMAIL SAI ĐỊNH DẠNG --");
  const badFormatReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "invalid-email-format@@dau.edu" }),
  });
  const badFormatRes = await forgotPasswordRoute(badFormatReq);
  const badFormatData = await badFormatRes.json();
  assert(badFormatRes.status === 400, "Từ chối email sai định dạng với HTTP 400", badFormatData.message);

  // 3. Email ngoài tên miền DAU
  console.log("\n-- TEST CASE 3: TỪ CHỐI EMAIL NGOÀI TÊN MIỀN @dau.edu.vn --");
  const foreignDomainReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "attacker@gmail.com" }),
  });
  const foreignDomainRes = await forgotPasswordRoute(foreignDomainReq);
  const foreignDomainData = await foreignDomainRes.json();
  assert(foreignDomainRes.status === 400, "Từ chối email ngoài tên miền với HTTP 400", foreignDomainData.message);

  // Kiểm tra đuôi giả mạo (subdomain attack: evil-dau.edu.vn)
  const spoofDomainReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "hacker@evil-dau.edu.vn" }),
  });
  const spoofDomainRes = await forgotPasswordRoute(spoofDomainReq);
  assert(spoofDomainRes.status === 400, "Chặn tuyệt đối tên miền giả mạo (evil-dau.edu.vn)");

  // 4. Email hợp lệ và đã đăng ký -> Gửi OTP thành công
  console.log("\n-- TEST CASE 4: EMAIL HỢP LỆ VÀ ĐÃ ĐĂNG KÝ -> PHÁT HÀNH OTP 6 CHỮ SỐ --");
  clearMockInbox();
  const validReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testStudentEmail }),
  });
  const validRes = await forgotPasswordRoute(validReq);
  const validData = await validRes.json();

  assert(validRes.status === 200, "Yêu cầu OTP thành công với HTTP 200");
  assert(validData.success === true, "Phản hồi success: true");
  assert(Boolean(validData.cooldownSeconds), `Trả về thời gian chờ gửi lại: ${validData.cooldownSeconds}s`);

  // Kiểm tra OTP được gửi trong mock inbox
  const dispatchedOtp = getLastMockOtp(testStudentEmail);
  assert(Boolean(dispatchedOtp), "Email OTP đã được gửi đến hòm thư sinh viên", `OTP: ${dispatchedOtp}`);
  assert(/^\d{6}$/.test(dispatchedOtp), "Mã OTP đúng định dạng 6 chữ số");

  // Kiểm tra bảo mật trong DB: OTP được lưu dưới dạng HASH SHA-256, không lưu OTP dạng rõ
  const tokenRecord = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });
  assert(Boolean(tokenRecord), "Bản ghi password_reset_tokens tồn tại trong DB");
  assert(tokenRecord.otpHash !== dispatchedOtp, "OTP KHÔNG được lưu dạng thô trong DB (Đã mã hóa/băm)");
  assert(tokenRecord.attempts === 0, "Số lần thử ban đầu = 0");
  assert(tokenRecord.expiresAt > new Date(), "Thời hạn OTP hợp lệ (mặc định 5 phút)");

  // 5. Kiểm tra thời gian chờ gửi lại (Cooldown)
  console.log("\n-- TEST CASE 5: CHẶN GỬI LẠI TRONG THỜI GIAN COOLDOWN --");
  const spamReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testStudentEmail }),
  });
  const spamRes = await forgotPasswordRoute(spamReq);
  const spamData = await spamRes.json();
  assert(spamRes.status === 429, "Chặn gửi lại liên tục với mã HTTP 429", spamData.message);
  assert(spamData.code === "COOLDOWN_ACTIVE", "Mã lỗi chính xác: COOLDOWN_ACTIVE");

  // 6. Kiểm tra bảo vệ không lộ email tồn tại (User Enumeration Protection)
  console.log("\n-- TEST CASE 6: BẢO VỆ CHỐNG DÒ TÌM TÀI KHOẢN (USER ENUMERATION) --");
  const nonExistentReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "unknown_student_999999@dau.edu.vn" }),
  });
  const nonExistentRes = await forgotPasswordRoute(nonExistentReq);
  const nonExistentData = await nonExistentRes.json();
  assert(nonExistentRes.status === 200, "Email không tồn tại vẫn trả về HTTP 200 chung");
  assert(nonExistentData.success === true, "Thông báo không tiết lộ email có tồn tại hay không");

  // 7. Xác minh OTP sai
  console.log("\n-- TEST CASE 7: NHẬP MÃ OTP SAI --");
  const wrongOtpReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      otp: "000000",
    }),
  });
  const wrongOtpRes = await verifyOtpRoute(wrongOtpReq);
  const wrongOtpData = await wrongOtpRes.json();
  assert(wrongOtpRes.status === 400, "OTP sai bị từ chối với HTTP 400", wrongOtpData.message);
  assert(wrongOtpData.remainingAttempts === 4, "Số lần thử còn lại giảm xuống 4");

  // 8. Nhập OTP sai quá số lần cho phép (5 lần)
  console.log("\n-- TEST CASE 8: NHẬP OTP SAI QUÁ 5 LẦN CHO PHÉP (BRUTE FORCE PROTECTION) --");
  for (let i = 0; i < 4; i++) {
    const loopReq = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testStudentEmail,
        otp: "111111",
      }),
    });
    await verifyOtpRoute(loopReq);
  }
  // Lần thử thứ 5 trở đi phải bị khóa
  const lockedReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      otp: dispatchedOtp, // Thử lại mã đúng sau khi đã vượt quá số lần
    }),
  });
  const lockedRes = await verifyOtpRoute(lockedReq);
  const lockedData = await lockedRes.json();
  assert(lockedRes.status === 400, "Yêu cầu bị từ chối sau khi nhập sai quá số lần cho phép");
  assert(lockedData.code === "MAX_ATTEMPTS_EXCEEDED" || lockedData.message.includes("quá 5 lần"), "Khóa OTP thành công");

  // 9. Kiểm tra OTP hết hạn (Hết hạn 5 phút)
  console.log("\n-- TEST CASE 9: TỪ CHỐI MÃ OTP ĐÃ HẾT HẠN --");
  const expiredOtp = "888888";
  const crypto = require("crypto");
  const expiredOtpHash = crypto.createHash("sha256").update(expiredOtp).digest("hex");
  const expiredTokenHash = crypto.randomBytes(32).toString("hex");

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: expiredTokenHash,
      otpHash: expiredOtpHash,
      expiresAt: new Date(Date.now() - 1000 * 60), // Hết hạn 1 phút trước
      attempts: 0,
      maxAttempts: 5,
    },
  });

  const expiredVerifyReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      otp: expiredOtp,
    }),
  });
  const expiredVerifyRes = await verifyOtpRoute(expiredVerifyReq);
  const expiredVerifyData = await expiredVerifyRes.json();
  assert(expiredVerifyRes.status === 400, "OTP hết hạn bị từ chối với HTTP 400", expiredVerifyData.message);
  assert(expiredVerifyData.message.includes("hết hạn"), "Thông báo đúng về hết hạn OTP");

  // 10. Tạo OTP mới hợp lệ và xác minh thành công
  console.log("\n-- TEST CASE 10: XÁC MINH OTP CHÍNH XÁC -> NHẬN RESET TOKEN --");
  // Xóa cooldown để test phát hành OTP mới
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });

  const freshOtpReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testStudentEmail }),
  });
  await forgotPasswordRoute(freshOtpReq);
  const freshOtp = getLastMockOtp(testStudentEmail);

  const correctVerifyReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      otp: freshOtp,
    }),
  });
  const correctVerifyRes = await verifyOtpRoute(correctVerifyReq);
  const correctVerifyData = await correctVerifyRes.json();
  assert(correctVerifyRes.status === 200, "Xác minh OTP thành công HTTP 200");
  assert(correctVerifyData.success === true, "Trả về success: true");
  assert(Boolean(correctVerifyData.resetToken), "Nhận được resetToken duy nhất", `Token: ${correctVerifyData.resetToken?.slice(0, 16)}...`);

  const resetToken = correctVerifyData.resetToken;

  // 11. Từ chối xác minh lại OTP đã dùng
  console.log("\n-- TEST CASE 11: TỪ CHỐI XÁC MINH LẠI OTP ĐÃ XÁC THỰC --");
  const reuseOtpReq = new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      otp: freshOtp,
    }),
  });
  const reuseOtpRes = await verifyOtpRoute(reuseOtpReq);
  assert(reuseOtpRes.status === 400, "Không cho phép xác minh lại OTP đã sử dụng");

  // 12. Đặt lại mật khẩu thành công bằng resetToken
  console.log("\n-- TEST CASE 12: ĐẶT LẠI MẬT KHẨU MỚI THÀNH CÔNG --");
  const resetPassReq = new Request("http://localhost:3000/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      resetToken,
      newPassword,
      confirmPassword: newPassword,
    }),
  });
  const resetPassRes = await resetPasswordRoute(resetPassReq);
  const resetPassData = await resetPassRes.json();
  assert(resetPassRes.status === 200, "Đặt lại mật khẩu thành công HTTP 200", resetPassData.message);
  assert(resetPassData.success === true, "reset-password trả về success: true");

  // 13. Kiểm tra mật khẩu mới và mật khẩu cũ
  console.log("\n-- TEST CASE 13: XÁC THỰC ĐĂNG NHẬP BẰNG MẬT KHẨU MỚI & TỪ CHỐI MẬT KHẨU CŨ --");
  const updatedUser = await prisma.user.findUnique({ where: { id: user.id } });
  const oldPassMatch = await verifyPassword(initialPassword, updatedUser.passwordHash);
  const newPassMatch = await verifyPassword(newPassword, updatedUser.passwordHash);
  assert(oldPassMatch === false, "Mật khẩu cũ không còn hiệu lực trong database");
  assert(newPassMatch === true, "Mật khẩu mới đã được cập nhật chính xác (bcrypt 12 rounds)");

  // Thử đăng nhập qua API Login với mật khẩu cũ
  const oldLoginReq = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      password: initialPassword,
    }),
  });
  const oldLoginRes = await loginRoute(oldLoginReq);
  assert(oldLoginRes.status === 401, "Đăng nhập bằng mật khẩu cũ bị từ chối 401");

  // Đăng nhập qua API Login với mật khẩu mới
  const newLoginReq = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: testStudentEmail,
      password: newPassword,
    }),
  });
  const newLoginRes = await loginRoute(newLoginReq);
  assert(newLoginRes.status === 200, "Đăng nhập bằng mật khẩu mới thành công HTTP 200");

  // 14. Từ chối tái sử dụng resetToken đã sử dụng
  console.log("\n-- TEST CASE 14: TỪ CHỐI TÁI SỬ DỤNG RESET TOKEN ĐÃ DÙNG --");
  const reuseTokenReq = new Request("http://localhost:3000/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      resetToken,
      newPassword: "another_password_789!",
      confirmPassword: "another_password_789!",
    }),
  });
  const reuseTokenRes = await resetPasswordRoute(reuseTokenReq);
  const reuseTokenData = await reuseTokenRes.json();
  assert(reuseTokenRes.status === 400, "Token đã dùng bị từ chối với HTTP 400", reuseTokenData.message);
  assert(reuseTokenData.message.includes("đã được sử dụng"), "Thông báo rõ mã khôi phục đã được sử dụng");

  // 15. Kiểm tra trường hợp SMTP chưa cấu hình (Non-test mode)
  console.log("\n-- TEST CASE 15: KIỂM TRA PHẢN HỒI KHI CHƯA CẤU HÌNH SMTP (NON-TEST MODE) --");
  delete process.env.EMAIL_MOCK;
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";

  // Tạm thời xóa SMTP credentials để kiểm tra hành vi khi chưa cấu hình máy chủ gửi thư
  const originalHost = process.env.SMTP_HOST;
  const originalUser = process.env.SMTP_USER;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;

  // Xóa bản ghi gần đây để tránh cooldown làm nhiễu test kiểm tra SMTP
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });

  const unconfiguredSmtpReq = new Request("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testStudentEmail }),
  });
  const unconfiguredSmtpRes = await forgotPasswordRoute(unconfiguredSmtpReq);
  const unconfiguredSmtpData = await unconfiguredSmtpRes.json();

  assert(
    unconfiguredSmtpRes.status === 503,
    "Khi chưa có SMTP thực tế, hệ thống phản hồi mã trạng thái 503",
    unconfiguredSmtpData.message
  );
  assert(unconfiguredSmtpData.code === "SMTP_NOT_CONFIGURED", "Mã lỗi chuẩn: SMTP_NOT_CONFIGURED (Không giả lập đã gửi)");

  // Khôi phục môi trường
  if (originalHost) process.env.SMTP_HOST = originalHost;
  if (originalUser) process.env.SMTP_USER = originalUser;
  process.env.NODE_ENV = originalNodeEnv;

  // Cleanup dữ liệu kiểm thử
  console.log("\n-- CLEANUP DỮ LIỆU KIỂM THỬ --");
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
  await prisma.session.deleteMany({ where: { userId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });
  console.log("  [OK] Đã dọn dẹp an toàn tài khoản và token kiểm thử trong PostgreSQL.");

  console.log("\n==========================================================================");
  console.log(`  KẾT QUẢ KIỂM THỬ: ${passedTests} PASSED / ${failedTests} FAILED`);
  console.log("==========================================================================\n");

  if (failedTests > 0) process.exit(1);
}

runTestSuite().catch((err) => {
  console.error("LỖI NGOẠI LỆ TRONG QUÁ TRÌNH TEST:", err);
  process.exit(1);
});
