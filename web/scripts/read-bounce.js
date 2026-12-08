// web/scripts/read-bounce.js
const tls = require("tls");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env.local") });

const user = process.env.SMTP_USER?.trim();
const pass = process.env.SMTP_PASS?.trim().replace(/\s+/g, "");

async function inspectBounces() {
  return new Promise((resolve) => {
    const client = tls.connect(993, "imap.gmail.com", { rejectUnauthorized: false }, () => {});

    let step = 0;
    let fullLog = "";

    client.on("data", (chunk) => {
      const text = chunk.toString();
      fullLog += text;

      if (step === 0 && fullLog.includes("* OK")) {
        step = 1;
        fullLog = "";
        client.write(`A1 LOGIN ${user} ${pass}\r\n`);
      } else if (step === 1 && fullLog.includes("A1 OK")) {
        step = 2;
        fullLog = "";
        client.write("A2 SELECT INBOX\r\n");
      } else if (step === 2 && fullLog.includes("A2 OK")) {
        step = 3;
        fullLog = "";
        client.write('A3 SEARCH FROM "mailer-daemon"\r\n');
      } else if (step === 3 && fullLog.includes("A3 OK")) {
        const match = fullLog.match(/\* SEARCH ([\d\s]+)/);
        const msgIds = match && match[1] ? match[1].trim().split(/\s+/).filter(Boolean) : [];
        console.log(`Tìm thấy ${msgIds.length} thư thông báo lỗi Delivery Status Notification (Bounce).`);
        if (msgIds.length > 0) {
          const lastId = msgIds[msgIds.length - 1];
          step = 4;
          fullLog = "";
          client.write(`A4 FETCH ${lastId} (BODY[TEXT])\r\n`);
        } else {
          client.write("A5 LOGOUT\r\n");
        }
      } else if (step === 4 && fullLog.includes("A4 OK")) {
        console.log("=== CHI TIẾT THÔNG BÁO BOUNCE 550 TỪ GOOGLE MAIL ===");
        // Trích xuất phần thông báo lỗi chính
        const lines = fullLog.split("\n");
        for (const line of lines) {
          if (
            line.includes("550") ||
            line.includes("5.1.1") ||
            line.includes("does not exist") ||
            line.includes("Address not found") ||
            line.includes("không tìm thấy") ||
            line.includes("Action:") ||
            line.includes("Status:") ||
            line.includes("Diagnostic-Code:")
          ) {
            console.log("  [BOUNCE LOG]:", line.trim());
          }
        }
        client.write("A5 LOGOUT\r\n");
        resolve(true);
      } else if (fullLog.includes("LOGOUT") || fullLog.includes("* BYE")) {
        resolve(true);
      }
    });

    client.on("error", (e) => {
      console.error("Lỗi kết nối IMAP:", e.message);
      resolve(false);
    });
    setTimeout(() => {
      client.end();
      resolve(true);
    }, 12000);
  });
}

inspectBounces();
