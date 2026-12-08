// web/scripts/check-bounces.js
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env.local") });
const createJiti = require("jiti");
const jiti = createJiti(__filename);

const { checkRecentSmtpBounces } = jiti("../lib/auth/bounce.ts");

async function main() {
  console.log("=== KIỂM TRA THÔNG BÁO BOUNCE (DSN) QUA GMAIL IMAP ===");
  const result = await checkRecentSmtpBounces({ limit: 15, timeoutMs: 15000 });
  console.log("Checked:", result.checked);
  console.log("Total DSN (mailer-daemon) in INBOX:", result.totalDsnFound);
  if (result.error) {
    console.log("Error:", result.error);
  }
  console.log(`Parsed recent bounces (${result.bounces.length}):`);
  for (const b of result.bounces) {
    console.log(
      ` - [UID ${b.uid}] Recipient: ${b.maskedRecipient} | Status: ${b.statusCode || "N/A"} | Date: ${b.date || "N/A"} | OrigMsgID: ${b.originalMessageId || "N/A"} | Diagnostic: ${b.diagnostic || "N/A"}`
    );
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
