// web/lib/auth/server.ts
import { cookies, headers } from "next/headers";
import { AUTH_CONFIG } from "./config";
import { verifySessionToken } from "./session";
import { AuthUser } from "./types";
import { prisma } from "@/lib/db";

import crypto from "crypto";

/**
 * Kiểm tra xem người dùng có thực sự còn tồn tại và đang hoạt động trong database không.
 * Đồng thời kiểm tra xem phiên làm việc có bị thu hồi (sau khi đổi mật khẩu hoặc đăng xuất) hay không.
 */
async function validateUserActive(user: AuthUser, token?: string): Promise<AuthUser | null> {
  // Demo static users fallback
  if (user.id === "dau_admin_01" || user.id === "dau_student_01") {
    return user;
  }

  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });

    if (!dbUser || dbUser.isActive === false) {
      return null;
    }

    // Kiểm tra thu hồi phiên (Session Revocation sau khi đổi mật khẩu hoặc đăng xuất)
    if (token) {
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const dbSession = await prisma.session.findUnique({
        where: { tokenHash },
      });
      if (!dbSession || dbSession.expiresAt < new Date()) {
        return null;
      }
    }

    return {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role === "ADMIN" ? "admin" : "student",
    };
  } catch {
    // Nếu lỗi kết nối DB tạm thời, fallback về user từ token
    return user;
  }
}

/**
 * Lấy thông tin người dùng hiện tại.
 * Đọc từ Authorization Bearer header, middleware injected headers, hoặc cookies.
 */
export async function getCurrentUser(req?: Request): Promise<AuthUser | null> {
  try {
    // 0. Đọc từ Authorization Bearer header nếu có trong req
    if (req) {
      const authHeader = req.headers.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        const session = await verifySessionToken(token);
        if (session?.user) {
          return await validateUserActive(session.user, token);
        }
      }
    }

    // 1. Đọc user từ headers do Middleware inject (chỉ có trong Route Handlers sau khi middleware pass)
    try {
      const headerList = await headers();
      const authHeader = headerList.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        const session = await verifySessionToken(token);
        if (session?.user) {
          return await validateUserActive(session.user, token);
        }
      }

      const adminId = headerList.get("x-admin-id");
      const adminEmail = headerList.get("x-admin-email");
      const adminRole = headerList.get("x-admin-role");
      const adminNameEncoded = headerList.get("x-admin-name");

      if (adminId && adminEmail && adminRole) {
        const candidate: AuthUser = {
          id: adminId,
          email: adminEmail,
          role: adminRole as "admin" | "student",
          name: adminNameEncoded ? decodeURIComponent(adminNameEncoded) : adminEmail,
        };
        return await validateUserActive(candidate);
      }
    } catch {
      // Không phải trong Route Handler context
    }

    // 2. Đọc từ Cookies
    const cookieStore = await cookies();

    // Với người dùng thông thường, kiểm tra cookie dau_session trước
    const token = cookieStore.get(AUTH_CONFIG.cookieName)?.value;
    if (token) {
      const session = await verifySessionToken(token);
      if (session?.user) {
        const validUser = await validateUserActive(session.user, token);
        if (validUser) return validUser;
      }
    }

    // Nếu không có dau_session hoặc tài khoản không hợp lệ, fallback kiểm tra dau_admin_session
    const adminToken = cookieStore.get(AUTH_CONFIG.adminCookieName)?.value;
    if (adminToken) {
      const adminSession = await verifySessionToken(adminToken);
      if (adminSession?.user?.role === "admin") {
        return await validateUserActive(adminSession.user, adminToken);
      }
    }

    return null;
  } catch {
    return null;
  }
}
