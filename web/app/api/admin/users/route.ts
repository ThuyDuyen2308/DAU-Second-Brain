// web/app/api/admin/users/route.ts
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/server";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const currentUser = await getCurrentUser(req);

    if (!currentUser) {
      return NextResponse.json(
        { error: "Unauthorized: Vui lòng đăng nhập." },
        { status: 401 }
      );
    }

    if (currentUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Bạn không có quyền xem danh sách người dùng." },
        { status: 403 }
      );
    }

    type RawUser = {
      id: string;
      name: string;
      email: string;
      role: string;
      isActive: boolean | null;
      createdAt: Date;
    };

    const dbUsers = await prisma.$queryRaw<RawUser[]>`
      SELECT id, name, email, role, "isActive", "createdAt"
      FROM users
      ORDER BY "createdAt" DESC
    `;

    const formattedUsers = dbUsers.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role === "ADMIN" ? ("Admin" as const) : ("Sinh viên" as const),
      status: u.isActive !== false ? ("Hoạt động" as const) : ("Tạm khóa" as const),
      createdAt: new Date(u.createdAt).toISOString().split("T")[0],
    }));

    return NextResponse.json({ users: formattedUsers });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[GET /api/admin/users Error]", msg);
    return NextResponse.json(
      { error: `Lỗi máy chủ khi truy vấn danh sách người dùng: ${msg}` },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const currentUser = await getCurrentUser(req);

    if (!currentUser) {
      return NextResponse.json(
        { error: "Unauthorized: Vui lòng đăng nhập." },
        { status: 401 }
      );
    }

    if (currentUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Chỉ quản trị viên mới có quyền cập nhật trạng thái tài khoản." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ." },
        { status: 400 }
      );
    }

    const { userId, isActive } = body;

    if (!userId || typeof userId !== "string" || typeof isActive !== "boolean") {
      return NextResponse.json(
        { error: "Thiếu userId hoặc trạng thái isActive không hợp lệ." },
        { status: 400 }
      );
    }

    if (currentUser.id === userId && !isActive) {
      return NextResponse.json(
        { error: "Bạn không thể tự khóa tài khoản quản trị của chính mình." },
        { status: 400 }
      );
    }

    await prisma.$executeRaw`
      UPDATE users SET "isActive" = ${isActive} WHERE id = ${userId}
    `;

    type RawUser = {
      id: string;
      name: string;
      email: string;
      role: string;
      isActive: boolean | null;
    };

    const rows = await prisma.$queryRaw<RawUser[]>`
      SELECT id, name, email, role, "isActive" FROM users WHERE id = ${userId} LIMIT 1
    `;

    if (rows.length === 0) {
      return NextResponse.json({ error: "Không tìm thấy người dùng." }, { status: 404 });
    }

    const updatedUser = rows[0];

    return NextResponse.json({
      success: true,
      message: `Đã ${isActive ? "mở khóa" : "tạm khóa"} tài khoản ${updatedUser.email} thành công.`,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role === "ADMIN" ? "Admin" : "Sinh viên",
        status: updatedUser.isActive !== false ? "Hoạt động" : "Tạm khóa",
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[PATCH /api/admin/users Error]", msg);
    return NextResponse.json({ error: `Lỗi máy chủ: ${msg}` }, { status: 500 });
  }
}

/**
 * Xử lý logic xóa người dùng với đầy đủ kiểm tra bảo mật, phân quyền và toàn vẹn dữ liệu
 */
export async function executeDeleteUser(req: Request, targetIdFromParam?: string) {
  try {
    // 1. Xác thực session phía máy chủ và kiểm tra quyền Admin
    const currentUser = await getCurrentUser(req);

    if (!currentUser) {
      return NextResponse.json(
        { error: "Unauthorized: Vui lòng đăng nhập để thực hiện thao tác này." },
        { status: 401 }
      );
    }

    if (currentUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Chỉ quản trị viên mới có quyền xóa người dùng." },
        { status: 403 }
      );
    }

    // 2. Lấy targetUserId từ URL param, search query (?id=... hoặc ?userId=...) hoặc request body
    let targetUserId = targetIdFromParam;

    if (!targetUserId) {
      const url = new URL(req.url);
      targetUserId = url.searchParams.get("id") || url.searchParams.get("userId") || undefined;
    }

    if (!targetUserId) {
      const body = await req.json().catch(() => null);
      if (body && typeof body === "object") {
        targetUserId = body.userId || body.id;
      }
    }

    if (!targetUserId || typeof targetUserId !== "string" || targetUserId.trim().length === 0) {
      return NextResponse.json(
        { error: "Vui lòng cung cấp mã người dùng cần xóa (userId hoặc id)." },
        { status: 400 }
      );
    }

    targetUserId = targetUserId.trim();

    // 3. Kiểm tra xem người dùng mục tiêu có tồn tại trong database không
    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      return NextResponse.json(
        { error: "Không tìm thấy người dùng cần xóa trong hệ thống." },
        { status: 404 }
      );
    }

    // 4. Quy tắc an toàn: Không cho phép Admin tự xóa chính tài khoản đang đăng nhập
    if (
      currentUser.id === targetUser.id ||
      currentUser.email.toLowerCase() === targetUser.email.toLowerCase()
    ) {
      return NextResponse.json(
        { error: "Bạn không thể tự xóa tài khoản quản trị của chính mình." },
        { status: 400 }
      );
    }

    // 5. Quy tắc an toàn: Không cho phép xóa Quản trị viên cuối cùng của hệ thống
    if (targetUser.role === "ADMIN") {
      const adminCount = await prisma.user.count({
        where: { role: "ADMIN" },
      });
      if (adminCount <= 1) {
        return NextResponse.json(
          { error: "Không thể xóa Quản trị viên cuối cùng của hệ thống." },
          { status: 400 }
        );
      }
    }

    // 6. Xử lý xóa an toàn trong Prisma Transaction để đảm bảo tính toàn vẹn dữ liệu
    await prisma.$transaction(async (tx) => {
      // 6.1. Xử lý tài liệu đã tải lên (ImportedDocument):
      // Reassign uploadedById sang currentUser.id để bảo toàn tài liệu và không bị vi phạm foreign key constraint
      await tx.importedDocument.updateMany({
        where: { uploadedById: targetUserId },
        data: { uploadedById: currentUser.id },
      });

      // 6.2. Xóa toàn bộ phiên đăng nhập của người dùng mục tiêu trong DB
      await tx.session.deleteMany({
        where: { userId: targetUserId },
      });

      // 6.3. Xóa các token reset mật khẩu của người dùng mục tiêu
      await tx.passwordResetToken.deleteMany({
        where: { userId: targetUserId },
      });

      // 6.4. Xóa bản ghi người dùng (Conversation và Message được Cascade xóa tự động theo schema)
      await tx.user.delete({
        where: { id: targetUserId },
      });
    });

    // 7. Ghi log kiểm toán (Audit Log) an toàn server-side (không ghi thông tin nhạy cảm)
    console.log(
      `[AUDIT] Admin ${currentUser.email} (${currentUser.id}) đã xóa tài khoản ${targetUser.email} (${targetUser.id}, Role: ${targetUser.role}) lúc ${new Date().toISOString()}`
    );

    return NextResponse.json({
      success: true,
      message: `Đã xóa người dùng ${targetUser.email} thành công.`,
      deletedUser: {
        id: targetUser.id,
        email: targetUser.email,
        name: targetUser.name,
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[DELETE /api/admin/users Error]", msg);
    return NextResponse.json(
      { error: "Đã xảy ra lỗi máy chủ trong quá trình xóa người dùng." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  return executeDeleteUser(req);
}
