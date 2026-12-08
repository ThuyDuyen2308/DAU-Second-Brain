// web/app/api/auth/logout/route.ts
import { NextRequest, NextResponse } from "next/server";
import { AUTH_CONFIG } from "@/lib/auth/config";
import { verifySessionToken } from "@/lib/auth/session";

export async function POST(req: NextRequest) {
  try {
    // Xác định scope đăng xuất: "admin" | "student" | "all"
    let scope = req.nextUrl.searchParams.get("scope");

    if (!scope) {
      const body = await req.json().catch(() => null);
      if (body && typeof body === "object" && typeof body.scope === "string") {
        scope = body.scope;
      }
    }

    // Nếu không chỉ định scope cụ thể, suy luận từ Authorization token
    if (!scope) {
      const authHeader = req.headers.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        const session = await verifySessionToken(token);
        if (session?.user?.role === "admin") {
          scope = "admin";
        } else if (session?.user?.role === "student") {
          scope = "student";
        }
      }
    }

    // Nếu vẫn chưa có scope, kiểm tra referer
    if (!scope) {
      const referer = req.headers.get("referer") || "";
      if (referer.includes("/admin")) {
        scope = "admin";
      } else {
        scope = "student";
      }
    }

    const response = NextResponse.json(
      {
        success: true,
        message: "Đăng xuất thành công.",
        scope,
      },
      { status: 200 }
    );

    // Chỉ xóa cookie tương ứng với scope yêu cầu để không làm ảnh hưởng phiên ở tab khác
    if (scope === "student" || scope === "user" || scope === "all") {
      response.cookies.set({
        name: AUTH_CONFIG.cookieName,
        value: "",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
    }

    if (scope === "admin" || scope === "all") {
      response.cookies.set({
        name: AUTH_CONFIG.adminCookieName,
        value: "",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
    }

    return response;
  } catch (error) {
    console.error("[Logout API] Lỗi xử lý đăng xuất:", error);
    return NextResponse.json(
      { success: false, message: "Lỗi máy chủ khi đăng xuất." },
      { status: 500 }
    );
  }
}
