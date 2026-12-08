// web/lib/auth/email.ts
import nodemailer from "nodemailer";

/**
 * Danh sách tên miền email DAU được cấu hình và cho phép trong hệ thống.
 * Mặc định: dau.edu.vn (theo định dạng email sinh viên: ví dụ duyen_2252220082@dau.edu.vn).
 * Có thể nạp thêm qua biến môi trường ALLOWED_EMAIL_DOMAINS.
 */
export function getAllowedEmailDomains(): string[] {
  const envDomains = process.env.ALLOWED_EMAIL_DOMAINS;
  if (envDomains && envDomains.trim()) {
    return envDomains
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
  }
  return ["dau.edu.vn"];
}

/**
 * Kiểm tra địa chỉ email có thuộc tên miền DAU được cấp phép hay không.
 * Bảo mật: Tuyệt đối không kiểm tra đuôi chuỗi đơn giản (.endsWith),
 * mà tách chính xác phần local-part và domain qua ký tự '@'.
 */
export function isDauEmail(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  const trimmed = email.trim().toLowerCase();

  // Kiểm tra định dạng cơ bản có đúng một ký tự @
  const parts = trimmed.split("@");
  if (parts.length !== 2) return false;

  const [localPart, domain] = parts;
  if (!localPart || !domain) return false;

  // Local-part chỉ chấp nhận các ký tự chữ cái, chữ số, dấu chấm, gạch dưới, gạch ngang, cộng
  const localPartRegex = /^[a-zA-Z0-9._%+-]+$/;
  if (!localPartRegex.test(localPart)) return false;

  // Domain phải khớp chính xác với một trong các tên miền được cho phép
  const allowedDomains = getAllowedEmailDomains();
  return allowedDomains.includes(domain);
}

/**
 * Trả về thông tin chi tiết kiểm tra định dạng email và tên miền DAU
 */
export function validateDauEmail(email: string): { valid: boolean; message?: string } {
  if (!email || typeof email !== "string" || email.trim().length === 0) {
    return { valid: false, message: "Vui lòng nhập địa chỉ email của bạn." };
  }

  const trimmed = email.trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(trimmed)) {
    return { valid: false, message: "Định dạng email không hợp lệ (ví dụ: duyen_2252220082@dau.edu.vn)." };
  }

  if (!isDauEmail(trimmed)) {
    const allowed = getAllowedEmailDomains().map((d) => `@${d}`).join(", ");
    return {
      valid: false,
      message: `Địa chỉ email không thuộc tên miền được cấp phép của Trường Đại học Kiến trúc Đà Nẵng (${allowed}).`,
    };
  }

  return { valid: true };
}

/**
 * Lấy cấu hình SMTP từ biến môi trường
 */
export function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER?.trim();
  const rawPass = process.env.SMTP_PASS?.trim();
  // Chuẩn hóa loại bỏ khoảng trắng thừa nếu là Google App Password dạng 'xxxx yyyy zzzz wwww'
  const pass = rawPass ? rawPass.replace(/\s+/g, "") : undefined;
  const from = process.env.SMTP_FROM?.trim() || "DAU Second Brain <no-reply@dau.edu.vn>";

  return { host, port, secure, user, pass, from };
}

/**
 * Kiểm tra xem máy chủ SMTP đã được cấu hình đầy đủ chưa
 */
export function isSmtpConfigured(): boolean {
  const { host, user, pass } = getSmtpConfig();
  return Boolean(host && user && pass);
}

/**
 * Bộ lưu trữ OTP kiểm thử trong bộ nhớ (chỉ kích hoạt khi chạy kiểm thử hoặc phát triển cục bộ)
 */
const globalForEmail = globalThis as unknown as {
  __dauMockEmailInbox?: Array<{ to: string; otp: string; sentAt: Date }>;
};

if (!globalForEmail.__dauMockEmailInbox) {
  globalForEmail.__dauMockEmailInbox = [];
}
const mockEmailInbox = globalForEmail.__dauMockEmailInbox;

export function getMockInbox() {
  return mockEmailInbox;
}

export function clearMockInbox() {
  mockEmailInbox.length = 0;
}

export function getLastMockOtp(email: string): string | null {
  const target = email.trim().toLowerCase();
  for (let i = mockEmailInbox.length - 1; i >= 0; i--) {
    if (mockEmailInbox[i].to === target) {
      return mockEmailInbox[i].otp;
    }
  }
  return null;
}

/**
 * Ẩn một phần địa chỉ email khi ghi log để bảo vệ thông tin người dùng
 */
export function maskEmailAddress(email: string): string {
  return email.trim().replace(/(.{2})(.*)(@.*)/, "$1***$3");
}

/**
 * Trạng thái gửi email ở tầng SMTP.
 * Lưu ý kỹ thuật: "accepted_for_relay" chỉ có nghĩa là máy chủ SMTP trung gian (như Gmail)
 * đã tiếp nhận thư (250 OK) để chuyển tiếp, KHÔNG đồng nghĩa với việc email đã vào Inbox
 * của người nhận (vẫn có thể bị trả lại bất đồng bộ với lỗi 550 5.1.1).
 */
export type EmailDeliveryStatus = "mocked" | "accepted_for_relay" | "rejected" | "failed";

export interface SendOtpEmailResult {
  success: boolean;
  deliveryStatus: EmailDeliveryStatus;
  messageId?: string;
  smtpResponse?: string;
  accepted?: string[];
  rejected?: string[];
  error?: string;
  code?: string;
}

/**
 * Gửi email OTP xác nhận qua SMTP (hoặc lưu mock trong môi trường kiểm thử)
 */
export async function sendOtpEmail(params: {
  to: string;
  otp: string;
  userName?: string;
}): Promise<SendOtpEmailResult> {
  const { to, otp, userName } = params;

  // Hỗ trợ môi trường kiểm thử tự động (TEST mode)
  if (process.env.NODE_ENV === "test" || process.env.EMAIL_MOCK === "true") {
    mockEmailInbox.push({ to: to.trim().toLowerCase(), otp, sentAt: new Date() });
    return {
      success: true,
      deliveryStatus: "mocked",
      messageId: `mock-${Date.now()}`,
    };
  }

  // Kiểm tra cấu hình SMTP
  if (!isSmtpConfigured()) {
    return {
      success: false,
      deliveryStatus: "failed",
      code: "SMTP_NOT_CONFIGURED",
      error:
        "Máy chủ gửi email (SMTP) chưa được cấu hình trong biến môi trường (.env.local). Vui lòng thiết lập SMTP_HOST, SMTP_USER, SMTP_PASS.",
    };
  }

  const { host, port, secure, user, pass, from } = getSmtpConfig();

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user,
        pass,
      },
    });

    const displayName = userName || "Bạn";
    const subject = "Mã xác thực OTP đặt lại mật khẩu - DAU Second Brain";

    const textContent = `Xin chào ${displayName},\n\nBạn vừa gửi yêu cầu đặt lại mật khẩu cho tài khoản DAU Second Brain (${to}).\n\nMã xác thực OTP của bạn là: ${otp}\n\nMã có hiệu lực trong vòng 5 phút và chỉ được sử dụng một lần duy nhất. Tuyệt đối không chia sẻ mã này với bất kỳ ai.\n\nNếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email hoặc liên hệ ban quản trị.\n\nTrường Đại học Kiến trúc Đà Nẵng - DAU Second Brain`;

    const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Mã OTP Đặt lại mật khẩu</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9; padding: 30px 15px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 540px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); border: 1px solid #e2e8f0;">
          <tr>
            <td style="background-color: #0f172a; padding: 24px 32px; text-align: left;">
              <div style="color: #38bdf8; font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 4px;">
                Trường Đại học Kiến trúc Đà Nẵng
              </div>
              <div style="color: #ffffff; font-size: 18px; font-weight: 700;">
                DAU Second Brain — Khôi phục mật khẩu
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px; color: #334155; font-size: 14px; line-height: 1.6;">
              <p style="margin: 0 0 16px 0;">Xin chào <strong>${displayName}</strong>,</p>
              <p style="margin: 0 0 20px 0;">Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản liên kết với địa chỉ email sinh viên <strong>${to}</strong>.</p>
              
              <div style="background-color: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0;">
                <div style="font-size: 12px; color: #64748b; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px;">
                  Mã xác thực OTP của bạn (Hiệu lực 5 phút)
                </div>
                <div style="font-size: 32px; font-weight: 800; letter-spacing: 0.25em; color: #0284c7; font-family: monospace;">
                  ${otp}
                </div>
              </div>

              <p style="margin: 0 0 12px 0; font-size: 13px; color: #64748b;">
                ⚠️ <strong>Lưu ý bảo mật:</strong>
              </p>
              <ul style="margin: 0 0 20px 0; padding-left: 20px; font-size: 13px; color: #64748b;">
                <li>Mã chỉ có giá trị trong vòng <strong>5 phút</strong> kể từ khi phát hành.</li>
                <li>Mã chỉ sử dụng được <strong>một lần duy nhất</strong>.</li>
                <li>Không cung cấp mã này cho bất kỳ ai, kể cả nhân viên hỗ trợ hệ thống.</li>
              </ul>

              <p style="margin: 0; font-size: 13px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 16px;">
                Nếu bạn không yêu cầu đổi mật khẩu, vui lòng bỏ qua thư này. Tài khoản của bạn vẫn an toàn.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 16px 32px; text-align: center; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0;">
              © 2026 DAU Second Brain. Hệ thống hỗ trợ tra cứu quy chế & thông báo đào tạo.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;

    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text: textContent,
      html: htmlContent,
    });

    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
    const maskedTo = maskEmailAddress(to);

    // Kiểm tra từ chối đồng bộ ngay tại phiên SMTP
    if (rejected.length > 0 || accepted.length === 0) {
      console.error(
        `[Email Service] Máy chủ SMTP từ chối đồng bộ email tới ${maskedTo} (response: ${info.response || "N/A"})`
      );
      return {
        success: false,
        deliveryStatus: "rejected",
        code: "SMTP_RECIPIENT_REJECTED",
        messageId: info.messageId,
        smtpResponse: info.response,
        accepted: accepted.map(maskEmailAddress),
        rejected: rejected.map(maskEmailAddress),
        error: "Máy chủ SMTP từ chối tiếp nhận địa chỉ người nhận.",
      };
    }

    // An toàn: Không log mã OTP hoặc mật khẩu. Phân biệt rõ tiếp nhận chuyển tiếp (250 OK) với việc đã vào Inbox.
    console.log(
      `[Email Service] Gmail SMTP đã tiếp nhận chuyển tiếp (250 OK / accepted_for_relay) tới ${maskedTo} (messageId: ${info.messageId}). Lưu ý: đây chưa phải xác nhận email đã vào Inbox.`
    );
    return {
      success: true,
      deliveryStatus: "accepted_for_relay",
      messageId: info.messageId,
      smtpResponse: info.response,
      accepted: accepted.map(maskEmailAddress),
      rejected: [],
    };
  } catch (error) {
    const err = error as Error & { code?: string; responseCode?: number; command?: string };
    const maskedTo = maskEmailAddress(to);
    console.error(
      `[Email Service] Lỗi gửi email SMTP đồng bộ tới ${maskedTo}:`,
      JSON.stringify({
        code: err.code || "UNKNOWN",
        responseCode: err.responseCode ?? null,
        command: err.command || null,
        message: err.message,
      })
    );
    return {
      success: false,
      deliveryStatus: "failed",
      code: err.code || "SMTP_CONNECTION_ERROR",
      error: err.message,
    };
  }
}
