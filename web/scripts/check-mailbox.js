// web/scripts/check-mailbox.js
const tls = require("tls");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env.local") });

const user = process.env.SMTP_USER?.trim();
const pass = process.env.SMTP_PASS?.trim().replace(/\s+/g, "");

async function checkMailbox() {
  return new Promise((resolve) => {
    console.log("Đang kết nối IMAP SSL tới imap.gmail.com:993...");
    const client = tls.connect(993, "imap.gmail.com", { rejectUnauthorized: false }, () => {
      console.log("-> Kết nối TLS thành công tới imap.gmail.com:993");
    });

    let step = 0;
    let fullLog = "";

    client.on("data", (chunk) => {
      const text = chunk.toString();
      fullLog += text;

      if (step === 0 && text.includes("* OK")) {
        step = 1;
        client.write(`A1 LOGIN ${user} ${pass}\r\n`);
      } else if (step === 1 && text.includes("A1 OK")) {
        console.log("-> [IMAP AUTH SUCCESS] Đăng nhập IMAP Gmail thành công!");
        step = 2;
        // Kiểm tra hòm thư đến INBOX
        client.write("A2 SELECT INBOX\r\n");
      } else if (step === 2 && text.includes("A2 OK")) {
        console.log("-> [IMAP INBOX] Mở hộp thư đến (INBOX) thành công!");
        step = 3;
        client.write('A3 SEARCH SUBJECT "OTP"\r\n');
      } else if (step === 3 && text.includes("A3 OK")) {
        const match = text.match(/\* SEARCH ([\d\s]+)/);
        const msgIds = match && match[1] ? match[1].trim().split(/\s+/).filter(Boolean) : [];
        console.log(`-> [INBOX RESULT] Tìm thấy ${msgIds.length} thư có chủ đề OTP trong hộp thư đến.`);
        if (msgIds.length > 0) {
          const lastId = msgIds[msgIds.length - 1];
          step = 4;
          client.write(`A4 FETCH ${lastId} (BODY[HEADER.FIELDS (SUBJECT FROM TO DATE)])\r\n`);
        } else {
          step = 5;
          // Thử tìm trong Thư đã gửi
          client.write('A5 SELECT "[Gmail]/Sent Mail"\r\n');
        }
      } else if (step === 4 && text.includes("A4 OK")) {
        console.log("-> [CHI TIẾT EMAIL TRONG HỘP THƯ]:\n" + text.trim());
        step = 6;
        client.write("A6 LOGOUT\r\n");
      } else if (step === 5 && text.includes("A5 OK")) {
        console.log("-> [IMAP SENT] Mở thư mục [Gmail]/Sent Mail thành công!");
        step = 7;
        client.write('A7 SEARCH SUBJECT "OTP"\r\n');
      } else if (step === 7 && text.includes("A7 OK")) {
        const match = text.match(/\* SEARCH ([\d\s]+)/);
        const msgIds = match && match[1] ? match[1].trim().split(/\s+/).filter(Boolean) : [];
        console.log(`-> [SENT RESULT] Tìm thấy ${msgIds.length} thư có chủ đề OTP trong Thư đã gửi.`);
        if (msgIds.length > 0) {
          const lastId = msgIds[msgIds.length - 1];
          step = 8;
          client.write(`A8 FETCH ${lastId} (BODY[HEADER.FIELDS (SUBJECT FROM TO DATE)])\r\n`);
        } else {
          client.write("A9 LOGOUT\r\n");
        }
      } else if (step === 8 && text.includes("A8 OK")) {
        console.log("-> [CHI TIẾT EMAIL TRONG THƯ ĐÃ GỬI]:\n" + text.trim());
        client.write("A9 LOGOUT\r\n");
      } else if (text.includes("LOGOUT") || text.includes("* BYE")) {
        resolve(true);
      } else if (text.includes("A1 NO") || text.includes("A1 BAD")) {
        console.error("-> [IMAP AUTH FAIL] Lỗi đăng nhập IMAP:", text);
        client.end();
        resolve(false);
      }
    });

    client.on("error", (err) => {
      console.error("-> [IMAP ERROR]:", err.message);
      resolve(false);
    });

    client.on("end", () => {
      resolve(true);
    });

    setTimeout(() => {
      client.end();
      resolve(true);
    }, 15000);
  });
}

checkMailbox();
