import fs from "fs";
import path from "path";
import { Document, CategoryStats } from "@/types/document";

// Đường dẫn đến file dataset chuẩn hóa (tự động nhận diện thư mục làm việc web hoặc root)
function getDatasetPath(): string {
  const p1 = path.resolve(process.cwd(), "../crawler/data/normalized/documents.json");
  if (fs.existsSync(p1)) return p1;
  const p2 = path.resolve(process.cwd(), "crawler/data/normalized/documents.json");
  if (fs.existsSync(p2)) return p2;
  const p3 = path.resolve(__dirname, "../../crawler/data/normalized/documents.json");
  if (fs.existsSync(p3)) return p3;
  return p1;
}

/**
 * Đọc toàn bộ danh sách văn bản từ dataset chuẩn hóa
 */
export function getAllDocuments(): Document[] {
  try {
    const filePath = getDatasetPath();
    if (!fs.existsSync(filePath)) {
      console.warn(`[getAllDocuments] Dataset file not found at: ${filePath}`);
      return [];
    }
    const fileContent = fs.readFileSync(filePath, "utf-8");
    const documents: Document[] = JSON.parse(fileContent);
    return documents;
  } catch (error) {
    console.error("[getAllDocuments] Error reading documents.json:", error);
    return [];
  }
}

/**
 * Lấy chi tiết một văn bản theo ID
 */
export function getDocumentById(id: string): Document | null {
  const docs = getAllDocuments();
  return docs.find((d) => d.id === id) || null;
}

/**
 * Lọc và tìm kiếm văn bản
 */
export function searchDocuments(params: {
  query?: string;
  category?: string;
  effectiveStatus?: string;
  year?: string;
}): Document[] {
  let docs = getAllDocuments();

  if (params.query) {
    const q = params.query.toLowerCase().trim();
    docs = docs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.document_number && d.document_number.toLowerCase().includes(q)) ||
        (d.content && d.content.toLowerCase().includes(q))
    );
  }

  if (params.category && params.category !== "all") {
    docs = docs.filter((d) => d.category === params.category);
  }

  if (params.effectiveStatus && params.effectiveStatus !== "all") {
    docs = docs.filter((d) => d.effective_status === params.effectiveStatus);
  }

  if (params.year && params.year !== "all") {
    docs = docs.filter((d) => d.issue_date && d.issue_date.startsWith(params.year!));
  }

  return docs;
}

/**
 * Thống kê danh mục chủ đề
 */
export function getCategoryStats(): CategoryStats[] {
  const docs = getAllDocuments();
  const catMap: Record<string, { count: number; subcategories: Set<string> }> = {};

  for (const doc of docs) {
    const catName = doc.category || "Chưa phân loại";
    if (!catMap[catName]) {
      catMap[catName] = { count: 0, subcategories: new Set() };
    }
    catMap[catName].count += 1;
    if (doc.subcategory) {
      catMap[catName].subcategories.add(doc.subcategory);
    }
  }

  return Object.entries(catMap).map(([name, data]) => ({
    name,
    count: data.count,
    subcategories: Array.from(data.subcategories),
  }));
}

/**
 * Lấy các văn bản mới nhất
 */
export function getRecentDocuments(limit = 5): Document[] {
  const docs = getAllDocuments();
  return docs
    .slice()
    .sort((a, b) => {
      const dateA = a.issue_date || "";
      const dateB = b.issue_date || "";
      return dateB.localeCompare(dateA);
    })
    .slice(0, limit);
}

const LOCK_FILE_SUFFIX = ".lock";
const MAX_LOCK_WAIT_MS = 3000;
const RETRY_INTERVAL_MS = 20;

/**
 * Cơ chế khóa file đồng bộ chống xung đột ghi đồng thời (Concurrency-safe lock)
 */
function acquireFileLock(filePath: string): () => void {
  const lockPath = filePath + LOCK_FILE_SUFFIX;
  const start = Date.now();

  while (Date.now() - start < MAX_LOCK_WAIT_MS) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeSync(fd, `${process.pid}\n${Date.now()}`);
      fs.closeSync(fd);

      return () => {
        try {
          if (fs.existsSync(lockPath)) {
            fs.unlinkSync(lockPath);
          }
        } catch {}
      };
    } catch (err: any) {
      if (err.code === "EEXIST") {
        try {
          const stats = fs.statSync(lockPath);
          if (Date.now() - stats.mtimeMs > 8000) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {}
        const sleepUntil = Date.now() + RETRY_INTERVAL_MS;
        while (Date.now() < sleepUntil) {}
      } else {
        throw err;
      }
    }
  }

  return () => {
    try {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {}
  };
}

/**
 * Ghi tệp an toàn nguyên tử (Atomic write) qua file tạm nhằm tránh rủi ro hỏng tệp
 */
function safeWriteDataset(filePath: string, data: Document[]): void {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const jsonStr = JSON.stringify(data, null, 2);
  fs.writeFileSync(tempPath, jsonStr, "utf-8");
  try {
    fs.renameSync(tempPath, filePath);
  } catch {
    fs.copyFileSync(tempPath, filePath);
    try {
      fs.unlinkSync(tempPath);
    } catch {}
  }
}

/**
 * Cập nhật tình trạng hiệu lực văn bản an toàn kèm kiểm toán (Admin Verification)
 */
export function updateDocumentValidity(
  id: string,
  updates: {
    effective_status?: Document["effective_status"];
    deadline?: string | null;
    effective_from?: string | null;
    effective_to?: string | null;
    replaced_by?: string | null;
    status_evidence?: string | null;
    status_rationale?: string | null;
    verified_by?: string | null;
    verification_note?: string | null;
  }
): Document | null {
  const filePath = getDatasetPath();
  if (!fs.existsSync(filePath)) {
    throw new Error(`Dataset file not found at: ${filePath}`);
  }

  // Khóa file an toàn để bảo vệ khỏi xung đột ghi đồng thời (Concurrency Safety)
  const releaseLock = acquireFileLock(filePath);

  try {
    const fileContent = fs.readFileSync(filePath, "utf-8");
    const documents: Document[] = JSON.parse(fileContent);

    const docIndex = documents.findIndex((d) => d.id === id);
    if (docIndex === -1) {
      return null;
    }

    const doc = documents[docIndex];
    const prevStatus = doc.effective_status;
    const targetStatus = updates.effective_status !== undefined ? updates.effective_status : prevStatus;
    const isStatusChanged = updates.effective_status !== undefined && updates.effective_status !== prevStatus;
    const action = isStatusChanged ? "STATUS_CHANGED" : "VERIFIED";
    const nowIso = new Date().toISOString();

    const note = updates.verification_note
      ? updates.verification_note
      : isStatusChanged
      ? `Thay đổi tình trạng hiệu lực: ${prevStatus} ➔ ${targetStatus}`
      : `Admin xác minh tài liệu (Giữ nguyên tình trạng hiệu lực: ${prevStatus})`;

    const historyEntry = {
      action,
      previous_status: prevStatus,
      new_status: targetStatus,
      changed_by: updates.verified_by || "Admin",
      changed_at: nowIso,
      evidence: updates.status_evidence || doc.status_evidence || null,
      note,
    };

    const updatedHistory = Array.isArray(doc.status_history)
      ? [...doc.status_history, historyEntry]
      : [historyEntry];

    const updatedDoc: Document = {
      ...doc,
      effective_status: targetStatus,
      deadline: updates.deadline !== undefined ? updates.deadline : doc.deadline,
      effective_from: updates.effective_from !== undefined ? updates.effective_from : doc.effective_from,
      effective_to: updates.effective_to !== undefined ? updates.effective_to : doc.effective_to,
      replaced_by: updates.replaced_by !== undefined ? updates.replaced_by : doc.replaced_by,
      status_evidence: updates.status_evidence !== undefined ? updates.status_evidence : doc.status_evidence,
      status_rationale: updates.status_rationale !== undefined ? updates.status_rationale : doc.status_rationale,
      is_verified: true,
      verified_by: updates.verified_by || doc.verified_by || "Admin",
      verified_at: nowIso,
      status_history: updatedHistory,
    };

    documents[docIndex] = updatedDoc;

    // Ghi an toàn nguyên tử (Atomic write qua file tạm)
    safeWriteDataset(filePath, documents);
    return updatedDoc;
  } catch (error) {
    console.error(`[updateDocumentValidity] Error updating document ${id}:`, error);
    throw error;
  } finally {
    releaseLock();
  }
}

/**
 * Thống kê số lượng văn bản theo từng trạng thái hiệu lực
 */
export function getEffectiveStatusStats(): Record<string, number> {
  const docs = getAllDocuments();
  const stats: Record<string, number> = {
    active: 0,
    deadline_passed: 0,
    expired: 0,
    replaced: 0,
    unverified: 0,
    unknown: 0,
    total: docs.length,
  };

  for (const d of docs) {
    const st = d.effective_status || "unverified";
    if (stats[st] !== undefined) {
      stats[st] += 1;
    } else {
      stats["unverified"] += 1;
    }
  }

  return stats;
}

export interface DocumentVerificationCheckResult {
  eligible: boolean;
  reason?: string;
  warnings: string[];
}

/**
 * Kiểm tra điều kiện nghiệp vụ để tài liệu đủ điều kiện xác minh:
 * 1. Phải có tiêu đề hợp lệ
 * 2. Phải có nội dung văn bản thực chất đã bóc tách (content hoặc pages >= 20 ký tự)
 * 3. Không bắt buộc có số hiệu văn bản (document_number), chỉ cảnh báo nếu thiếu
 * 4. Kiểm tra nguồn (source_url, source_file) và cảnh báo nếu thiếu
 */
export function checkDocumentVerificationEligibility(
  doc: Partial<Document> | null | undefined
): DocumentVerificationCheckResult {
  const warnings: string[] = [];

  if (!doc) {
    return {
      eligible: false,
      reason: "Tài liệu không tồn tại.",
      warnings,
    };
  }

  // 1. Kiểm tra tiêu đề
  if (!doc.title || !doc.title.trim()) {
    return {
      eligible: false,
      reason: "Tài liệu không có tiêu đề hợp lệ.",
      warnings,
    };
  }

  // 2. Kiểm tra nội dung văn bản thực tế
  let rawContent = (doc.content || "").trim();
  if (!rawContent && Array.isArray(doc.pages)) {
    rawContent = doc.pages
      .map((p) => (p.cleaned_text || p.raw_text || "").trim())
      .filter(Boolean)
      .join(" ");
  }

  if (!rawContent || rawContent.length < 20) {
    return {
      eligible: false,
      reason: "Tài liệu thiếu nội dung văn bản bóc tách hoặc nội dung quá ngắn (dưới 20 ký tự).",
      warnings,
    };
  }

  // 3. Số hiệu văn bản (document_number) KHÔNG bắt buộc
  if (!doc.document_number || !doc.document_number.trim()) {
    warnings.push("Văn bản không có số hiệu chính thức (chấp nhận đối với thông báo, hướng dẫn, thư mời).");
  }

  // 4. Kiểm tra nguồn gốc tài liệu
  if (!doc.source_url && !doc.source_file && !(doc as any).detail_url) {
    warnings.push("Tài liệu không có liên kết nguồn (source_url) hoặc file đính kèm gốc để đối chiếu.");
  }

  // 5. Kiểm tra ngày ban hành
  if (!doc.issue_date) {
    warnings.push("Tài liệu chưa có ngày ban hành rõ ràng.");
  }

  return {
    eligible: true,
    warnings,
  };
}

