// web/scripts/test-send-email.js
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env.local") });
const nodemailer = require("nodemailer");

async function testSend() {
  const host = process.env.SMTP_HOST?.trim();
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim().replace(/\s+/g, "");
  const from = process.env.SMTP_FROM?.trim() || `DAU Second Brain <${user}>`;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  const targetEmail = process.env.TEST_TARGET_EMAIL || "duyen@dau.edu.vn";
  console.log(`Đang gửi thư thử nghiệm từ ${from} đến ${targetEmail}...`);

  try {
    const info = await transporter.sendMail({
      from,
      to: targetEmail,
      subject: "Kiểm tra gửi email OTP thực tế - DAU Second Brain",
      text: "Đây là email kiểm tra kết nối gửi thư thực tế qua Gmail SMTP của DAU Second Brain.",
      html: "<p>Đây là email kiểm tra kết nối gửi thư thực tế qua <b>Gmail SMTP</b> của DAU Second Brain.</p>",
    });

    console.log("[THÀNH CÔNG] Gmail SMTP đã tiếp nhận và gửi thư thành công!");
    console.log("Message ID:", info.messageId);
    console.log("Phản hồi từ server (Response):", info.response);
    console.log("Danh sách người nhận được chấp nhận:", info.accepted);
    console.log("Danh sách người nhận bị từ chối:", info.rejected);
  } catch (error) {
    console.error("[THẤT BẠI] Lỗi khi gửi thư:", error.message);
  }
}

testSend();
