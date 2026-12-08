// web/app/api/auth/me/route.ts
import { NextRequest, NextResponse } from "next/server";
import { AUTH_CONFIG } from "@/lib/auth/config";
import { verifySessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    // Đọc token từ:
    // 1. Authorization Bearer header (tab-isolated)
    // 2. Cookie dau_admin_session (nếu scope=admin)
    // 3. Cookie dau_session (fallback dau_admin_session)
    let token: string | undefined;
    const authHeader = req.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim() || undefined;
    }
    if (!token && req.nextUrl.searchParams.get("scope") === "admin") {
      token = req.cookies.get(AUTH_CONFIG.adminCookieName)?.value;
    }
    if (!token) {
      // Cho người dùng thông thường, ưu tiên cookie dau_session trước, fallback dau_admin_session
      token = req.cookies.get(AUTH_CONFIG.cookieName)?.value || req.cookies.get(AUTH_CONFIG.adminCookieName)?.value;
    }

    if (!token) {
      return NextResponse.json({ authenticated: false }, { status: 200 });
    }

    const session = await verifySessionToken(token);

    if (!session || !session.user) {
      return NextResponse.json({ authenticated: false }, { status: 200 });
    }

    // Kiểm tra xem tài khoản có còn tồn tại và đang hoạt động trong PostgreSQL không
    let user = session.user;
    if (user.id !== "dau_admin_01" && user.id !== "dau_student_01") {
      try {
        const dbUser = await prisma.user.findUnique({
          where: { id: user.id },
          select: { id: true, email: true, name: true, role: true, isActive: true },
        });

        if (!dbUser || dbUser.isActive === false) {
          return NextResponse.json({ authenticated: false }, { status: 200 });
        }

        // Kiểm tra thu hồi phiên làm việc (Session Revocation sau khi đổi mật khẩu)
        const crypto = require("crypto");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const dbSession = await prisma.session.findUnique({
          where: { tokenHash },
        });
        if (!dbSession || dbSession.expiresAt < new Date()) {
          return NextResponse.json({ authenticated: false }, { status: 200 });
        }

        user = {
          id: dbUser.id,
          email: dbUser.email,
          name: dbUser.name,
          role: dbUser.role === "ADMIN" ? "admin" : "student",
        };
      } catch {
        // Fallback về session user nếu DB tạm thời lỗi kết nối
      }
    }

    return NextResponse.json(
      {
        authenticated: true,
        user,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[Me API] Lỗi kiểm tra phiên:", error);
    return NextResponse.json({ authenticated: false }, { status: 200 });
  }
}
