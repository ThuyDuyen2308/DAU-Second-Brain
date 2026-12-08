// web/app/api/ask/route.ts
import { NextRequest, NextResponse } from "next/server";
import { runRagPipeline } from "@/lib/ai/service";
import { logQuery } from "@/lib/query_log";
import { AskRequest } from "@/types/ask";

export async function POST(req: NextRequest) {
  const startMs = Date.now();

  try {
    const body: AskRequest = await req.json().catch(() => ({ question: "" }));
    const rawQuestion = (body.question || "").trim();

    // 1. Validation câu hỏi
    if (!rawQuestion) {
      return NextResponse.json(
        { error: "Câu hỏi không được để trống." },
        { status: 400 }
      );
    }

    if (rawQuestion.length > 500) {
      return NextResponse.json(
        { error: "Câu hỏi quá dài (tối đa 500 ký tự). Vui lòng rút gọn câu hỏi và thử lại." },
        { status: 400 }
      );
    }

    // 2. Chạy RAG Pipeline chính thức
    const responseData = await runRagPipeline(rawQuestion);
    const durationMs = Date.now() - startMs;

    // 3. Ghi log bất đồng bộ (fire-and-forget) — không block response
    const clientHint = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      || req.headers.get("x-real-ip")
      || "unknown";

    void logQuery({
      question: rawQuestion,
      answer: responseData.answer,
      sourcesCount: responseData.relevantDocumentsFound ?? responseData.sources?.length ?? 0,
      modelUsed: responseData.modelUsed,
      // Phân loại trạng thái dựa vào model để phân biệt Guard vs RAG thật
      status: responseData.modelUsed?.includes("Guard") ? "rejected" : "success",
      clientHint,
      durationMs,
    });

    return NextResponse.json(responseData);
  } catch (err) {
    console.error("[POST /api/ask Error]", err);

    void logQuery({
      question: "unknown",
      answer: "",
      sourcesCount: 0,
      status: "error",
      durationMs: Date.now() - startMs,
    }).catch(() => {});

    return NextResponse.json(
      { error: "Không thể kết nối với trợ lý AI lúc này. Vui lòng thử lại sau." },
      { status: 500 }
    );
  }
}