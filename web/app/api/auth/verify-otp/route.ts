// web/app/api/auth/verify-otp/route.ts
import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma } from "@/lib/db";
import { validateDauEmail } from "@/lib/auth/email";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, message: "Dữ liệu yêu cầu không hợp lệ." },
        { status: 400 }
      );
    }

    const { email, otp } = body;

    // 1. Kiểm tra định dạng email và tên miền
    const emailValidation = validateDauEmail(email);
    if (!emailValidation.valid) {
      return NextResponse.json(
        { success: false, message: emailValidation.message || "Email không hợp lệ." },
        { status: 400 }
      );
    }

    // 2. Kiểm tra định dạng mã OTP (phải là 6 chữ số)
    if (!otp || typeof otp !== "string" || !/^\d{6}$/.test(otp.trim())) {
      return NextResponse.json(
        { success: false, message: "Mã xác thực OTP phải gồm đúng 6 chữ số." },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = otp.trim();

    // 3. Tìm người dùng theo email
    const user = await prisma.user.findUnique({
      where: { email: cleanEmail },
    });

    if (!user) {
      return NextResponse.json(
        { success: false, message: "Mã OTP không chính xác hoặc đã hết hạn." },
        { status: 400 }
      );
    }

    // 4. Tìm bản ghi OTP mới nhất của người dùng
    const record = await prisma.passwordResetToken.findFirst({
      where: {
        userId: user.id,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!record) {
      return NextResponse.json(
        { success: false, message: "Không tìm thấy yêu cầu xác minh OTP hợp lệ." },
        { status: 400 }
      );
    }

    // Kiểm tra xem OTP đã được xác minh chưa
    if (record.verifiedAt !== null) {
      return NextResponse.json(
        { success: false, message: "Mã OTP này đã được xác thực trước đó. Vui lòng không thực hiện lại." },
        { status: 400 }
      );
    }

    // Kiểm tra xem OTP đã bị hủy do quá số lần thử hoặc đã sử dụng chưa
    if (record.attempts >= record.maxAttempts || record.usedAt !== null) {
      return NextResponse.json(
        {
          success: false,
          code: "MAX_ATTEMPTS_EXCEEDED",
          message: "Mã OTP đã bị vô hiệu hóa do nhập sai quá số lần cho phép hoặc đã sử dụng. Vui lòng yêu cầu mã OTP mới.",
        },
        { status: 400 }
      );
    }

    // 5. Kiểm tra thời hạn hiệu lực (5 phút)
    if (new Date() > record.expiresAt) {
      return NextResponse.json(
        { success: false, message: "Mã OTP đã hết hạn (thời hạn 5 phút). Vui lòng yêu cầu mã mới." },
        { status: 400 }
      );
    }

    // 7. Xác thực mã OTP bằng băm SHA-256 an toàn (sử dụng timingSafeEqual chống tấn công dò thời gian)
    const inputHash = crypto.createHash("sha256").update(cleanOtp).digest("hex");
    const storedHash = record.otpHash || "";

    let isMatch = false;
    if (storedHash.length === inputHash.length) {
      isMatch = crypto.timingSafeEqual(Buffer.from(inputHash, "utf-8"), Buffer.from(storedHash, "utf-8"));
    }

    // Nếu mã OTP không khớp
    if (!isMatch) {
      const newAttempts = record.attempts + 1;
      await prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { attempts: newAttempts },
      });

      const remainingAttempts = Math.max(0, record.maxAttempts - newAttempts);

      if (remainingAttempts === 0) {
        // Khóa luôn yêu cầu OTP này
        await prisma.passwordResetToken.update({
          where: { id: record.id },
          data: { usedAt: new Date() },
        });

        return NextResponse.json(
          {
            success: false,
            code: "MAX_ATTEMPTS_EXCEEDED",
            message: "Mã OTP không chính xác. Bạn đã hết số lần thử. Yêu cầu này đã bị hủy. Vui lòng yêu cầu mã mới.",
          },
          { status: 400 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          code: "OTP_INCORRECT",
          message: `Mã OTP không chính xác. Bạn còn ${remainingAttempts} lần thử.`,
          remainingAttempts,
        },
        { status: 400 }
      );
    }

    // 8. Nếu khớp: Sinh token đặt lại mật khẩu một lần (Reset Token) có độ ngẫu nhiên cao (32 bytes)
    const resetToken = crypto.randomBytes(32).toString("hex");
    const resetTokenHash = crypto.createHash("sha256").update(resetToken).digest("hex");

    // Đánh dấu OTP đã được xác minh thành công và cập nhật tokenHash với hạn dùng 10 phút để đổi mật khẩu
    await prisma.passwordResetToken.update({
      where: { id: record.id },
      data: {
        verifiedAt: new Date(),
        tokenHash: resetTokenHash,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 phút để người dùng nhập mật khẩu mới
      },
    });

    return NextResponse.json({
      success: true,
      message: "Xác minh OTP thành công. Vui lòng thiết lập mật khẩu mới.",
      resetToken,
    });
  } catch (error) {
    console.error("[Verify OTP API] Lỗi xử lý yêu cầu:", error);
    return NextResponse.json(
      { success: false, message: "Đã xảy ra lỗi máy chủ trong quá trình xác minh OTP." },
      { status: 500 }
    );
  }
}
