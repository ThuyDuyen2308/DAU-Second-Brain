// web/lib/query_log.ts
/**
 * Tiện ích ghi nhật ký mỗi câu hỏi gửi qua /api/ask vào bảng query_logs (PostgreSQL).
 * Ghi bất đồng bộ (fire-and-forget) — không làm chậm response trả về người dùng.
 */
import { prisma } from "@/lib/db";

export interface QueryLogInput {
  question: string;
  answer: string;
  sourcesCount: number;
  modelUsed?: string;
  /** "success" | "rejected" | "error" */
  status?: string;
  /** IP rút gọn hoặc user-agent ngắn */
  clientHint?: string;
  durationMs?: number;
}

/**
 * Ghi log câu hỏi vào DB.
 * Dùng void (fire-and-forget) trong route handler để không block response.
 */
export async function logQuery(input: QueryLogInput): Promise<void> {
  try {
    await prisma.queryLog.create({
      data: {
        question: input.question,
        answer: input.answer,
        sourcesCount: input.sourcesCount,
        modelUsed: input.modelUsed ?? null,
        status: input.status ?? "success",
        clientHint: input.clientHint ?? null,
        durationMs: input.durationMs ?? null,
      },
    });
  } catch (err) {
    // Lỗi ghi log không được ảnh hưởng đến luồng chính
    console.error("[QueryLog] Lỗi ghi log câu hỏi:", err);
  }
}

/**
 * Lấy danh sách nhật ký câu hỏi mới nhất (cho trang Admin)
 */
export async function getQueryLogs(options?: {
  limit?: number;
  offset?: number;
  status?: string;
}) {
  const { limit = 50, offset = 0, status } = options ?? {};

  const [total, logs] = await Promise.all([
    prisma.queryLog.count({
      where: status ? { status } : undefined,
    }),
    prisma.queryLog.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        question: true,
        sourcesCount: true,
        modelUsed: true,
        status: true,
        durationMs: true,
        createdAt: true,
        // Không trả answer (có thể rất dài) trừ khi cần xem chi tiết
      },
    }),
  ]);

  return { total, logs };
}

/**
 * Lấy chi tiết một bản ghi (bao gồm câu trả lời đầy đủ)
 */
export async function getQueryLogById(id: string) {
  return prisma.queryLog.findUnique({ where: { id } });
}
