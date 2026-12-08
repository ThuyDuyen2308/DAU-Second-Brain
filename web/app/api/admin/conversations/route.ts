// web/app/api/admin/conversations/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/conversations
 * Lấy danh sách toàn bộ các cuộc hội thoại và tin nhắn của người dùng trong hệ thống (chỉ Admin mới có quyền)
 */
export async function GET(req: NextRequest) {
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
        { error: "Forbidden: Chỉ Admin mới có quyền xem lịch sử hội thoại của người dùng." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const limit = Math.min(parseInt(searchParams.get("limit") ?? "50"), 200);
    const offset = parseInt(searchParams.get("offset") ?? "0");
    const roleFilter = searchParams.get("role"); // "STUDENT" | "ADMIN"
    const search = searchParams.get("search")?.trim().toLowerCase();

    const where: any = {};
    if (roleFilter) {
      where.user = { role: roleFilter };
    }
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { user: { name: { contains: search, mode: "insensitive" } } },
        { user: { email: { contains: search, mode: "insensitive" } } },
        { messages: { some: { content: { contains: search, mode: "insensitive" } } } },
      ];
    }

    const [total, conversations] = await Promise.all([
      prisma.conversation.count({ where }),
      prisma.conversation.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
          messages: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              role: true,
              content: true,
              citations: true,
              modelUsed: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);

    const formatted = conversations.map((conv) => {
      const firstUserMsg = conv.messages.find((m) => m.role === "USER");
      const lastMsg = conv.messages[conv.messages.length - 1];
      const aiReplies = conv.messages.filter((m) => m.role === "ASSISTANT");
      const lastAiReply = aiReplies[aiReplies.length - 1];

      return {
        id: conv.id,
        title: conv.title,
        createdAt: conv.createdAt.toISOString(),
        updatedAt: conv.updatedAt.toISOString(),
        user: {
          id: conv.user.id,
          name: conv.user.name,
          email: conv.user.email,
          role: conv.user.role,
        },
        messageCount: conv.messages.length,
        firstQuestion: firstUserMsg?.content || conv.title,
        lastMessage: lastMsg?.content || "",
        lastModelUsed: lastAiReply?.modelUsed || null,
        sourcesCount: Array.isArray(lastAiReply?.citations) ? (lastAiReply.citations as any[]).length : 0,
        messages: conv.messages.map((m) => ({
          id: m.id,
          role: m.role.toLowerCase(),
          content: m.content,
          citations: m.citations || [],
          modelUsed: m.modelUsed || null,
          createdAt: m.createdAt.toISOString(),
        })),
      };
    });

    return NextResponse.json({ total, conversations: formatted });
  } catch (err) {
    console.error("[GET /api/admin/conversations Error]", err);
    return NextResponse.json(
      { error: "Không thể tải danh sách cuộc trò chuyện lúc này." },
      { status: 500 }
    );
  }
}
