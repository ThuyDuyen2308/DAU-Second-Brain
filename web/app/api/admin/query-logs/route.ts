// web/app/api/admin/query-logs/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getQueryLogs } from "@/lib/query_log";
import { getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser(req);
    if (!currentUser) {
      return NextResponse.json({ error: "Unauthorized: Vui lòng đăng nhập." }, { status: 401 });
    }
    if (currentUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Chỉ Admin mới có quyền xem lịch sử." }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const limit = Math.min(parseInt(searchParams.get("limit") ?? "50"), 200);
    const offset = parseInt(searchParams.get("offset") ?? "0");
    const status = searchParams.get("status") ?? undefined;

    const result = await getQueryLogs({ limit, offset, status });

    return NextResponse.json(result);
  } catch (err) {
    console.error("[GET /api/admin/query-logs]", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
