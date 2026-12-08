// web/lib/auth/bounce.ts
import tls from "tls";
import { getSmtpConfig, isSmtpConfigured, maskEmailAddress } from "./email";

export interface BounceRecord {
  uid: string;
  recipient: string;
  maskedRecipient: string;
  originalMessageId: string | null;
  dsnMessageId: string | null;
  statusCode: string | null;
  diagnostic: string | null;
  subject: string | null;
  date: string | null;
  bouncedAt: Date | null;
}

export interface BounceCheckResult {
  checked: boolean;
  totalDsnFound: number;
  bounces: BounceRecord[];
  error?: string;
}

export interface EmailSendAttempt {
  attemptId: string;
  recipient: string;
  messageId?: string | null;
  sentAt: Date;
}

export interface BounceCorrelation {
  attemptId: string;
  bounce: BounceRecord;
  matchType: "message_id" | "recipient_and_time";
  confidence: "high" | "medium";
}

/**
 * Chuẩn hóa Message-ID để đối chiếu không phụ thuộc dấu < > hay chữ hoa/thường.
 */
export function normalizeMessageId(messageId?: string | null): string | null {
  if (!messageId || typeof messageId !== "string") return null;
  const cleaned = messageId.trim().replace(/^<+|>+$/g, "").trim().toLowerCase();
  return cleaned || null;
}

/**
 * Loại bỏ các chuỗi có thể là mã OTP 6 chữ số khỏi thông điệp chẩn đoán trước khi ghi log.
 */
function redactSensitiveFromDiagnostic(text: string): string {
  return text.replace(/\b\d{6}\b/g, "[REDACTED_OTP]").slice(0, 240);
}

/**
 * Trích xuất thông tin lỗi bounce (DSN 5xx / 550 5.1.1) từ header & nội dung thư trả về của mailer-daemon.
 * Bảo mật: Tuyệt đối không lưu hoặc ghi log toàn bộ nội dung email DSN, OTP, resetToken hay SMTP_PASS.
 */
export function parseDsnBounce(uid: string, rawText: string): BounceRecord | null {
  const recipientMatch =
    rawText.match(/Final-Recipient:\s*(?:rfc822;)?\s*([^\s\r\n<>]+@[^\s\r\n<>]+)/i) ||
    rawText.match(/X-Failed-Recipients:\s*([^\s\r\n<>]+@[^\s\r\n<>]+)/i) ||
    rawText.match(/to\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);

  const statusMatch =
    rawText.match(/Status:\s*(\d\.\d\.\d)/i) ||
    rawText.match(/\b(550[\s-]*5\.1\.1|550|5\.\d\.\d)\b/i);

  const diagnosticMatch =
    rawText.match(/Diagnostic-Code:\s*(.+)/i) ||
    rawText.match(/(550[- ]5\.1\.1[^\r\n]+)/i) ||
    rawText.match(/(The email account that you tried to reach does not exist[^\r\n]*)/i) ||
    rawText.match(/(Address not found[^\r\n]*)/i);

  const subjectMatch = rawText.match(/^Subject:\s*(.+)$/im);
  const arrivalDateMatch = rawText.match(/^Arrival-Date:\s*(.+)$/im);
  const dateMatch = rawText.match(/^Date:\s*(.+)$/im);

  // Tìm tất cả Message-ID xuất hiện (header đầu tiên là của thư DSN; các ID trong In-Reply-To/References/phần rfc822 là của thư gốc)
  const allMessageIds = Array.from(rawText.matchAll(/^Message-ID:\s*(<[^>]+>|[^\r\n]+)/gim)).map((m) =>
    normalizeMessageId(m[1])
  );
  const inReplyToMatch = rawText.match(/^In-Reply-To:\s*(<[^>]+>|[^\r\n]+)/im);
  const referencesMatch = rawText.match(/^References:\s*(<[^>]+>|[^\r\n]+)/im);
  const originalMsgIdMatch = rawText.match(/^Original-Message-ID:\s*(<[^>]+>|[^\r\n]+)/im);

  const dsnMessageId = allMessageIds[0] || null;
  const originalMessageId =
    normalizeMessageId(originalMsgIdMatch?.[1]) ||
    normalizeMessageId(inReplyToMatch?.[1]) ||
    normalizeMessageId(referencesMatch?.[1]) ||
    (allMessageIds.length > 1 ? allMessageIds[allMessageIds.length - 1] : null);

  if (!recipientMatch && !statusMatch && !diagnosticMatch) {
    return null;
  }

  const recipient = recipientMatch ? recipientMatch[1].trim().toLowerCase() : "unknown";
  const rawDate = (arrivalDateMatch?.[1] || dateMatch?.[1] || "").trim() || null;
  let bouncedAt: Date | null = null;
  if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      bouncedAt = parsed;
    }
  }

  return {
    uid,
    recipient,
    maskedRecipient: recipient === "unknown" ? "unknown" : maskEmailAddress(recipient),
    originalMessageId,
    dsnMessageId,
    statusCode: statusMatch ? statusMatch[1].trim() : null,
    diagnostic: diagnosticMatch ? redactSensitiveFromDiagnostic(diagnosticMatch[1].trim()) : null,
    subject: subjectMatch ? subjectMatch[1].trim().slice(0, 120) : null,
    date: rawDate,
    bouncedAt,
  };
}

/**
 * Đối chiếu các thư DSN bounce với danh sách lần gửi OTP:
 * 1. Ưu tiên khớp chính xác theo Message-ID (nếu DSN có originalMessageId).
 * 2. Nếu không có Message-ID, đối chiếu theo địa chỉ người nhận và mốc thời gian:
 *    - Tuyệt đối không gán bounce xảy ra TRƯỚC thời điểm gửi của một yêu cầu OTP mới.
 *    - Hỗ trợ nhiều lần gửi cho cùng một email và nhiều thư DSN tương ứng theo thứ tự thời gian (1-1).
 */
export function correlateBouncesWithAttempts(
  attempts: EmailSendAttempt[],
  bounces: BounceRecord[],
  options?: {
    clockSkewToleranceMs?: number;
    maxBounceDelayMs?: number;
  }
): BounceCorrelation[] {
  const clockSkewToleranceMs = options?.clockSkewToleranceMs ?? 60_000;
  const maxBounceDelayMs = options?.maxBounceDelayMs ?? 24 * 60 * 60 * 1000;

  const sortedAttempts = [...attempts].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
  const sortedBounces = [...bounces].sort((a, b) => {
    const ta = a.bouncedAt ? a.bouncedAt.getTime() : 0;
    const tb = b.bouncedAt ? b.bouncedAt.getTime() : 0;
    return ta - tb;
  });

  const matchedAttemptIds = new Set<string>();
  const usedBounceUids = new Set<string>();
  const correlations: BounceCorrelation[] = [];

  // Bước 1: Khớp chính xác theo Original Message-ID
  for (const attempt of sortedAttempts) {
    const normAttemptMsgId = normalizeMessageId(attempt.messageId);
    if (!normAttemptMsgId) continue;

    const cleanRecipient = attempt.recipient.trim().toLowerCase();
    const matchedBounce = sortedBounces.find((b) => {
      if (usedBounceUids.has(b.uid)) return false;
      if (!b.originalMessageId || b.originalMessageId !== normAttemptMsgId) return false;
      if (b.recipient !== "unknown" && b.recipient !== cleanRecipient) return false;
      if (b.bouncedAt && b.bouncedAt.getTime() < attempt.sentAt.getTime() - clockSkewToleranceMs) {
        return false;
      }
      return true;
    });

    if (matchedBounce) {
      matchedAttemptIds.add(attempt.attemptId);
      usedBounceUids.add(matchedBounce.uid);
      correlations.push({
        attemptId: attempt.attemptId,
        bounce: matchedBounce,
        matchType: "message_id",
        confidence: "high",
      });
    }
  }

  // Bước 2: Khớp theo Người nhận + Thời gian (duyệt từng bounce theo thời gian, gán cho lần gửi gần nhất trước khi bounce xảy ra)
  for (const bounce of sortedBounces) {
    if (usedBounceUids.has(bounce.uid)) continue;
    if (bounce.recipient === "unknown" || !bounce.bouncedAt) continue;

    const bounceTime = bounce.bouncedAt.getTime();
    let candidateAttempt: EmailSendAttempt | null = null;

    for (const attempt of sortedAttempts) {
      if (matchedAttemptIds.has(attempt.attemptId)) continue;
      if (attempt.recipient.trim().toLowerCase() !== bounce.recipient) continue;

      const sentTime = attempt.sentAt.getTime();
      // Không bao giờ gán bounce của email cũ (trước sentTime) cho yêu cầu gửi mới
      if (bounceTime < sentTime - clockSkewToleranceMs) continue;
      if (bounceTime - sentTime > maxBounceDelayMs) continue;

      // Chọn lần gửi gần nhất trước hoặc tại thời điểm bounce
      candidateAttempt = attempt;
    }

    if (candidateAttempt) {
      matchedAttemptIds.add(candidateAttempt.attemptId);
      usedBounceUids.add(bounce.uid);
      correlations.push({
        attemptId: candidateAttempt.attemptId,
        bounce,
        matchType: "recipient_and_time",
        confidence: "medium",
      });
    }
  }

  return correlations;
}

/**
 * Kiểm tra các thông báo thư bị trả lại (DSN / Bounce) trong hộp thư người gửi qua IMAP (chỉ đọc với BODY.PEEK).
 * Lưu ý giới hạn kỹ thuật: Gmail SMTP là relay nên các lỗi 550 5.1.1 từ máy chủ đích
 * sẽ đến bất đồng bộ dưới dạng email từ mailer-daemon sau khi sendMail() đã trả về 250 OK.
 */
export async function checkRecentSmtpBounces(options?: {
  limit?: number;
  timeoutMs?: number;
}): Promise<BounceCheckResult> {
  if (!isSmtpConfigured()) {
    return {
      checked: false,
      totalDsnFound: 0,
      bounces: [],
      error: "SMTP chưa được cấu hình nên không thể kiểm tra hộp thư bounce.",
    };
  }

  const { user, pass } = getSmtpConfig();
  if (!user || !pass) {
    return {
      checked: false,
      totalDsnFound: 0,
      bounces: [],
      error: "Thiếu thông tin đăng nhập tài khoản gửi thư.",
    };
  }

  const imapHost = process.env.IMAP_HOST?.trim() || "imap.gmail.com";
  const imapPort = parseInt(process.env.IMAP_PORT || "993", 10);
  const limit = Math.max(1, Math.min(options?.limit ?? 10, 50));
  const timeoutMs = options?.timeoutMs ?? 12000;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: BounceCheckResult) => {
      if (settled) return;
      settled = true;
      try {
        client.end();
      } catch {
        // ignore
      }
      resolve(result);
    };

    const client = tls.connect(imapPort, imapHost, { rejectUnauthorized: false });
    let step = 0;
    let buffer = "";
    let targetIds: string[] = [];
    let totalDsnFound = 0;
    const bounces: BounceRecord[] = [];

    const timer = setTimeout(() => {
      finish({
        checked: false,
        totalDsnFound,
        bounces,
        error: "Hết thời gian chờ kết nối IMAP khi kiểm tra bounce.",
      });
    }, timeoutMs);

    client.on("data", (chunk) => {
      buffer += chunk.toString("utf8");

      if (step === 0 && buffer.includes("* OK")) {
        step = 1;
        buffer = "";
        const escapedPass = pass.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        client.write(`A1 LOGIN "${user}" "${escapedPass}"\r\n`);
      } else if (step === 1 && buffer.includes("A1 OK")) {
        step = 2;
        buffer = "";
        client.write("A2 SELECT INBOX\r\n");
      } else if (step === 1 && (buffer.includes("A1 NO") || buffer.includes("A1 BAD"))) {
        clearTimeout(timer);
        finish({
          checked: false,
          totalDsnFound: 0,
          bounces: [],
          error: "Đăng nhập IMAP thất bại.",
        });
      } else if (step === 2 && buffer.includes("A2 OK")) {
        step = 3;
        buffer = "";
        client.write('A3 SEARCH FROM "mailer-daemon"\r\n');
      } else if (step === 3 && buffer.includes("A3 OK")) {
        const match = buffer.match(/\* SEARCH([^\r\n]*)/);
        const allIds = match && match[1] ? match[1].trim().split(/\s+/).filter(Boolean) : [];
        totalDsnFound = allIds.length;
        targetIds = allIds.slice(-limit).reverse();
        if (targetIds.length === 0) {
          step = 5;
          buffer = "";
          client.write("A5 LOGOUT\r\n");
        } else {
          step = 4;
          buffer = "";
          client.write(
            `A4 FETCH ${targetIds.join(",")} (BODY.PEEK[HEADER.FIELDS (MESSAGE-ID IN-REPLY-TO REFERENCES SUBJECT DATE X-FAILED-RECIPIENTS)] BODY.PEEK[TEXT])\r\n`
          );
        }
      } else if (step === 4 && (buffer.includes("A4 OK") || buffer.includes("A4 NO") || buffer.includes("A4 BAD"))) {
        const segments = buffer.split(/(?=^\* \d+ FETCH )/m);
        for (const seg of segments) {
          const idMatch = seg.match(/^\* (\d+) FETCH /);
          if (!idMatch) continue;
          const parsed = parseDsnBounce(idMatch[1], seg);
          if (parsed) {
            bounces.push(parsed);
          }
        }
        // Sắp xếp lại theo thứ tự mới nhất trước (giảm dần theo UID)
        bounces.sort((a, b) => Number(b.uid) - Number(a.uid));
        step = 5;
        buffer = "";
        client.write("A5 LOGOUT\r\n");
      } else if (step === 5 && (buffer.includes("A5 OK") || buffer.includes("* BYE"))) {
        clearTimeout(timer);
        finish({
          checked: true,
          totalDsnFound,
          bounces,
        });
      }
    });

    client.on("error", (err) => {
      clearTimeout(timer);
      finish({
        checked: false,
        totalDsnFound,
        bounces,
        error: err.message,
      });
    });
  });
}
