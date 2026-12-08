// web/test-bounce-tracking.js
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env.local") });
const createJiti = require("jiti");
const jiti = createJiti(__filename);

const {
  parseDsnBounce,
  correlateBouncesWithAttempts,
  normalizeMessageId,
} = jiti("./lib/auth/bounce.ts");
const { prisma } = jiti("./lib/db.ts");
const { execFileSync } = require("child_process");

let passed = 0;
let failed = 0;

function assert(cond, label, detail = "") {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` -> ${detail}` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${label}${detail ? ` -> ${detail}` : ""}`);
  }
}

async function main() {
  console.log("=================================================================");
  console.log("  KIỂM THỬ CƠ CHẾ ĐỐI CHIẾU & THEO DÕI BOUNCE (DSN)");
  console.log("=================================================================");

  // 1. Kiểm tra parseDsnBounce trích xuất Message-ID, recipient, date và che OTP
  const sampleDsn = [
    "Message-ID: <dsn-001@mx.google.com>",
    "In-Reply-To: <otp-msg-111@gmail.com>",
    "Subject: Delivery Status Notification (Failure)",
    "Date: Wed, 25 Nov 2026 12:00:30 +0700",
    "",
    "Final-Recipient: rfc822; duyen_2252220082@dau.edu.vn",
    "Action: failed",
    "Status: 5.1.1",
    "Diagnostic-Code: smtp; 550-5.1.1 The email account does not exist (ref OTP 987654)",
    "Arrival-Date: Wed, 25 Nov 2026 12:00:30 +0700",
  ].join("\r\n");

  const parsed = parseDsnBounce("9001", sampleDsn);
  assert(Boolean(parsed), "parseDsnBounce phân tích thành công thư DSN mẫu");
  assert(
    parsed.originalMessageId === "otp-msg-111@gmail.com",
    "Trích xuất đúng Original Message-ID từ In-Reply-To",
    parsed.originalMessageId
  );
  assert(
    parsed.recipient === "duyen_2252220082@dau.edu.vn",
    "Trích xuất đúng địa chỉ người nhận",
    parsed.maskedRecipient
  );
  assert(
    parsed.diagnostic && !parsed.diagnostic.includes("987654") && parsed.diagnostic.includes("[REDACTED_OTP]"),
    "Tự động che chuỗi 6 chữ số có thể là OTP trong diagnostic",
    parsed.diagnostic
  );

  // 2. Không gán nhầm bounce cũ cho yêu cầu gửi OTP mới
  const oldBounce = parseDsnBounce(
    "9002",
    [
      "Subject: Delivery Status Notification (Failure)",
      "Date: Wed, 25 Nov 2026 11:00:00 +0700",
      "Final-Recipient: rfc822; duyen@dau.edu.vn",
      "Status: 5.1.1",
      "Diagnostic-Code: smtp; 550-5.1.1 Address not found",
    ].join("\r\n")
  );
  const newAttempt = {
    attemptId: "req-new-1",
    recipient: "duyen@dau.edu.vn",
    messageId: "<otp-msg-new@gmail.com>",
    sentAt: new Date("2026-11-25T12:00:00+07:00"),
  };
  const misattributionCheck = correlateBouncesWithAttempts([newAttempt], [oldBounce]);
  assert(
    misattributionCheck.length === 0,
    "Không gán nhầm bounce cũ (11:00) cho yêu cầu gửi OTP mới (12:00)"
  );

  // 3. Một email có nhiều lần gửi và nhiều thư DSN (khớp 1-1 theo Message-ID và theo thời gian)
  const attemptsMulti = [
    {
      attemptId: "send-1",
      recipient: "duyen@dau.edu.vn",
      messageId: "<msg-send-1@gmail.com>",
      sentAt: new Date("2026-11-25T12:00:00+07:00"),
    },
    {
      attemptId: "send-2",
      recipient: "duyen@dau.edu.vn",
      messageId: "<msg-send-2@gmail.com>",
      sentAt: new Date("2026-11-25T12:02:00+07:00"),
    },
    {
      attemptId: "send-3-no-msgid-in-dsn",
      recipient: "duyen@dau.edu.vn",
      messageId: "<msg-send-3@gmail.com>",
      sentAt: new Date("2026-11-25T12:05:00+07:00"),
    },
  ];
  const bouncesMulti = [
    parseDsnBounce(
      "9010",
      [
        "In-Reply-To: <msg-send-2@gmail.com>",
        "Date: Wed, 25 Nov 2026 12:02:15 +0700",
        "Final-Recipient: rfc822; duyen@dau.edu.vn",
        "Status: 5.1.1",
        "Diagnostic-Code: smtp; 550 5.1.1 User unknown",
      ].join("\r\n")
    ),
    parseDsnBounce(
      "9011",
      [
        "In-Reply-To: <msg-send-1@gmail.com>",
        "Date: Wed, 25 Nov 2026 12:00:10 +0700",
        "Final-Recipient: rfc822; duyen@dau.edu.vn",
        "Status: 5.1.1",
        "Diagnostic-Code: smtp; 550 5.1.1 User unknown",
      ].join("\r\n")
    ),
    parseDsnBounce(
      "9012",
      [
        "Date: Wed, 25 Nov 2026 12:05:20 +0700",
        "Final-Recipient: rfc822; duyen@dau.edu.vn",
        "Status: 5.1.1",
        "Diagnostic-Code: smtp; 550 5.1.1 User unknown",
      ].join("\r\n")
    ),
  ];

  const multiMatches = correlateBouncesWithAttempts(attemptsMulti, bouncesMulti);
  const byAttempt = Object.fromEntries(multiMatches.map((m) => [m.attemptId, m]));
  assert(multiMatches.length === 3, "Khớp đủ 3/3 cặp gửi-DSN cho cùng 1 email", `matched=${multiMatches.length}`);
  assert(
    byAttempt["send-1"]?.bounce.uid === "9011" && byAttempt["send-1"]?.matchType === "message_id",
    "Lần gửi 1 khớp đúng DSN 9011 qua Message-ID"
  );
  assert(
    byAttempt["send-2"]?.bounce.uid === "9010" && byAttempt["send-2"]?.matchType === "message_id",
    "Lần gửi 2 khớp đúng DSN 9010 qua Message-ID (không bị lệch thứ tự)"
  );
  assert(
    byAttempt["send-3-no-msgid-in-dsn"]?.bounce.uid === "9012" &&
      byAttempt["send-3-no-msgid-in-dsn"]?.matchType === "recipient_and_time",
    "Lần gửi 3 khớp đúng DSN 9012 qua Người nhận + Thời gian"
  );

  // 4. Kiểm tra check-bounces.js không làm thay đổi DB & không lộ bí mật trong log
  const usersBefore = await prisma.user.findMany({
    select: { id: true, email: true, passwordHash: true, isActive: true },
    orderBy: { id: "asc" },
  });
  const tokensBefore = await prisma.passwordResetToken.count();

  const scriptOutput = execFileSync("node", ["scripts/check-bounces.js"], {
    cwd: __dirname,
    encoding: "utf8",
  });

  const usersAfter = await prisma.user.findMany({
    select: { id: true, email: true, passwordHash: true, isActive: true },
    orderBy: { id: "asc" },
  });
  const tokensAfter = await prisma.passwordResetToken.count();

  assert(
    JSON.stringify(usersBefore) === JSON.stringify(usersAfter),
    "check-bounces.js không làm thay đổi dữ liệu tài khoản trong PostgreSQL"
  );
  assert(
    tokensBefore === tokensAfter,
    "check-bounces.js không làm thay đổi trạng thái/số lượng password_reset_tokens",
    `before=${tokensBefore}, after=${tokensAfter}`
  );

  const smtpPass = (process.env.SMTP_PASS || "").trim().replace(/\s+/g, "");
  assert(
    (!smtpPass || !scriptOutput.includes(smtpPass)) &&
      !scriptOutput.includes("Mã xác thực OTP") &&
      !scriptOutput.includes("resetToken"),
    "Log của check-bounces.js không chứa SMTP_PASS, nội dung OTP, resetToken hay toàn bộ nội dung email"
  );

  console.log("=================================================================");
  console.log(`  KẾT QUẢ KIỂM THỬ BOUNCE: ${passed} PASSED / ${failed} FAILED`);
  console.log("=================================================================");

  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("Lỗi kiểm thử:", err);
  await prisma.$disconnect();
  process.exit(1);
});
