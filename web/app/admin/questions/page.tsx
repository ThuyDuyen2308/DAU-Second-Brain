// app/admin/questions/page.tsx
"use client";

import React, { useState, useEffect, useCallback } from "react";

interface UserInfo {
  id: string;
  name: string;
  email: string;
  role: "STUDENT" | "ADMIN";
}

interface CitationItem {
  title?: string;
  pageNumber?: number;
  snippet?: string;
}

interface MessageDetail {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: CitationItem[];
  modelUsed?: string | null;
  createdAt: string;
}

interface AdminConversationItem {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  user: UserInfo;
  messageCount: number;
  firstQuestion: string;
  lastMessage: string;
  lastModelUsed: string | null;
  sourcesCount: number;
  messages: MessageDetail[];
}

interface QueryLogItem {
  id: string;
  question: string;
  sourcesCount: number;
  modelUsed: string | null;
  status: string;
  durationMs: number | null;
  createdAt: string;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso)
      .toLocaleString("vi-VN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
      .replace(",", "");
  } catch {
    return iso;
  }
}

export default function AdminConversationsPage() {
  const [activeTab, setActiveTab] = useState<"conversations" | "queries">("conversations");

  // State cho Hội thoại người dùng
  const [conversations, setConversations] = useState<AdminConversationItem[]>([]);
  const [totalConversations, setTotalConversations] = useState(0);
  const [convLoading, setConvLoading] = useState(true);
  const [convError, setConvError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [searchKeyword, setSearchKeyword] = useState<string>("");
  const [selectedConv, setSelectedConv] = useState<AdminConversationItem | null>(null);

  // State cho Nhật ký tra cứu nhanh (query_logs)
  const [queryLogs, setQueryLogs] = useState<QueryLogItem[]>([]);
  const [totalQueries, setTotalQueries] = useState(0);
  const [queryLoading, setQueryLoading] = useState(false);

  // Tải danh sách cuộc hội thoại của User
  const fetchConversations = useCallback(async (showLoading = true) => {
    if (showLoading) setConvLoading(true);
    setConvError(null);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (roleFilter) params.set("role", roleFilter);
      if (searchKeyword.trim()) params.set("search", searchKeyword.trim());

      const res = await fetch(`/api/admin/conversations?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setConversations(data.conversations || []);
      setTotalConversations(data.total || 0);
    } catch (err: unknown) {
      setConvError(err instanceof Error ? err.message : "Không thể tải danh sách cuộc hội thoại.");
    } finally {
      setConvLoading(false);
    }
  }, [roleFilter, searchKeyword]);

  // Tải danh sách tra cứu nhanh (query_logs) khi chuyển tab
  const fetchQueryLogs = useCallback(async (showLoading = true) => {
    if (showLoading) setQueryLoading(true);
    try {
      const res = await fetch("/api/admin/query-logs?limit=50");
      if (res.ok) {
        const data = await res.json();
        setQueryLogs(data.logs || []);
        setTotalQueries(data.total || 0);
      }
    } catch (err) {
      console.error("Lỗi tải query logs:", err);
    } finally {
      setQueryLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchConversations(false);
    });
  }, [fetchConversations]);

  useEffect(() => {
    if (activeTab === "queries") {
      queueMicrotask(() => {
        void fetchQueryLogs(false);
      });
    }
  }, [activeTab, fetchQueryLogs]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-5 lg:overflow-hidden">
      {/* 1. Tiêu đề Trang & Tab chuyển đổi */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <span>Lịch sử hội thoại người dùng</span>
            <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-200">
              Dữ liệu thật từ PostgreSQL
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Theo dõi trực tiếp các câu hỏi và phiên trao đổi giữa sinh viên/người dùng với DAU Second Brain.
          </p>
        </div>

        {/* Tab chuyển đổi giữa Hội thoại User và Nhật ký tra cứu nhanh */}
        <div className="flex items-center gap-1.5 text-xs bg-slate-100 p-1 rounded-xl self-start sm:self-auto border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab("conversations")}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
              activeTab === "conversations"
                ? "bg-white text-blue-700 shadow-xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Hội thoại người dùng ({totalConversations})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("queries")}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
              activeTab === "queries"
                ? "bg-white text-blue-700 shadow-xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Tra cứu nhanh ({totalQueries})
          </button>
        </div>
      </div>

      {/* 2. TAB 1: Cuộc hội thoại của Người dùng (Sinh viên & Quản trị viên) */}
      {activeTab === "conversations" && (
        <div className="flex-1 min-h-0 flex flex-col gap-4">
          {/* Thanh tìm kiếm và bộ lọc vai trò */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 max-w-md">
              <div className="relative w-full">
                <input
                  type="text"
                  placeholder="Tìm câu hỏi, tiêu đề hoặc tên sinh viên..."
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
                <svg
                  className="w-4 h-4 text-slate-400 absolute left-3 top-2.5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">Tất cả vai trò</option>
                <option value="STUDENT">Chỉ sinh viên</option>
                <option value="ADMIN">Quản trị viên</option>
              </select>

              <button
                type="button"
                onClick={() => void fetchConversations()}
                disabled={convLoading}
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-colors text-slate-600"
                title="Làm mới danh sách"
              >
                <svg
                  className={`w-4 h-4 ${convLoading ? "animate-spin" : ""}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                  />
                </svg>
              </button>
            </div>
          </div>

          {/* Thông báo lỗi nếu có */}
          {convError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700">
              {convError}
            </div>
          )}

          {/* Bảng danh sách cuộc trò chuyện */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex-1 min-h-0 flex flex-col">
            <div className="shrink-0 px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Danh sách phiên hỏi đáp ({totalConversations})
              </span>
              <span className="text-[11px] text-slate-400">
                Lưu trữ tự động trong bảng PostgreSQL: conversations & messages
              </span>
            </div>

            <div className="flex-1 min-h-0 max-h-[65vh] lg:max-h-none overflow-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px] font-bold">
                    <th className="py-3 px-4">Người dùng (User)</th>
                    <th className="py-3 px-4">Câu hỏi / Phiên trò chuyện</th>
                    <th className="py-3 px-3 text-center">Số tin nhắn</th>
                    <th className="py-3 px-3">Thời gian</th>
                    <th className="py-3 px-3">Mô hình AI</th>
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {convLoading ? (
                    Array.from({ length: 6 }).map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td className="py-3.5 px-4">
                          <div className="h-3.5 bg-slate-200 rounded w-28 mb-1" />
                          <div className="h-2.5 bg-slate-100 rounded w-36" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-3.5 bg-slate-200 rounded w-3/4 mb-1" />
                          <div className="h-2.5 bg-slate-100 rounded w-1/2" />
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          <div className="h-3 bg-slate-200 rounded w-6 mx-auto" />
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="h-3 bg-slate-200 rounded w-24" />
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="h-3 bg-slate-200 rounded w-24" />
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="h-6 bg-slate-200 rounded-lg w-16 ml-auto" />
                        </td>
                      </tr>
                    ))
                  ) : conversations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-16 text-center text-slate-400">
                        Không tìm thấy cuộc hội thoại nào phù hợp.
                      </td>
                    </tr>
                  ) : (
                    conversations.map((conv) => (
                      <tr key={conv.id} className="hover:bg-slate-50/60 transition-colors">
                        {/* Cột 1: Thông tin người dùng */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs flex-shrink-0">
                              {conv.user.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900 block truncate">
                                {conv.user.name}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono block truncate">
                                {conv.user.email}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`inline-block mt-1 px-1.5 py-0.2 rounded text-[9px] font-bold ${
                              conv.user.role === "ADMIN"
                                ? "bg-purple-50 text-purple-700 border border-purple-200"
                                : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            }`}
                          >
                            {conv.user.role === "ADMIN" ? "Quản trị viên" : "Sinh viên"}
                          </span>
                        </td>

                        {/* Cột 2: Tiêu đề / Câu hỏi đầu tiên */}
                        <td className="py-3.5 px-4 max-w-sm">
                          <span className="font-semibold text-slate-900 block line-clamp-1">
                            {conv.title}
                          </span>
                          <span className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                            {conv.firstQuestion}
                          </span>
                        </td>

                        {/* Cột 3: Số tin nhắn */}
                        <td className="py-3.5 px-3 text-center">
                          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700">
                            {conv.messageCount}
                          </span>
                        </td>

                        {/* Cột 4: Thời gian */}
                        <td className="py-3.5 px-3 text-slate-500 font-mono whitespace-nowrap">
                          {formatDate(conv.updatedAt)}
                        </td>

                        {/* Cột 5: Mô hình */}
                        <td className="py-3.5 px-3 max-w-[180px]">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-100 line-clamp-1 block">
                            {conv.lastModelUsed || "DAU Synthesizer"}
                          </span>
                        </td>

                        {/* Cột 6: Nút xem chi tiết */}
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedConv(conv)}
                            className="px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs transition-colors cursor-pointer"
                          >
                            Chi tiết →
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. TAB 2: Nhật ký tra cứu nhanh (query_logs) */}
      {activeTab === "queries" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex-1 min-h-0 flex flex-col">
          <div className="shrink-0 px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Nhật ký tra cứu qua /api/ask ({totalQueries})
            </span>
            <span className="text-[11px] text-slate-400">
              Ghi nhận các truy vấn tìm kiếm nhanh không đăng nhập
            </span>
          </div>

          <div className="flex-1 min-h-0 max-h-[65vh] lg:max-h-none overflow-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px] font-bold">
                  <th className="py-3 px-4">Câu hỏi</th>
                  <th className="py-3 px-3">Thời gian</th>
                  <th className="py-3 px-3 text-center">Nguồn</th>
                  <th className="py-3 px-3 text-center">Thời lượng</th>
                  <th className="py-3 px-3">Mô hình</th>
                  <th className="py-3 px-4 text-right">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queryLoading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td colSpan={6} className="py-4 px-4 bg-slate-50" />
                    </tr>
                  ))
                ) : queryLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      Chưa có nhật ký truy vấn nào.
                    </td>
                  </tr>
                ) : (
                  queryLogs.map((q) => (
                    <tr key={q.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-4 font-semibold text-slate-900 max-w-sm">
                        {q.question}
                      </td>
                      <td className="py-3.5 px-3 text-slate-500 font-mono whitespace-nowrap">
                        {formatDate(q.createdAt)}
                      </td>
                      <td className="py-3.5 px-3 text-center font-bold text-slate-700">
                        {q.sourcesCount}
                      </td>
                      <td className="py-3.5 px-3 text-center text-slate-500 font-mono">
                        {q.durationMs ? `${q.durationMs}ms` : "—"}
                      </td>
                      <td className="py-3.5 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-100">
                          {q.modelUsed || "—"}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            q.status === "success"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              q.status === "success" ? "bg-emerald-500" : "bg-amber-500"
                            }`}
                          />
                          {q.status === "success" ? "Thành công" : "Từ chối"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Modal Chi tiết Cuộc trò chuyện của User */}
      {selectedConv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="shrink-0 p-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-bold text-slate-900">{selectedConv.user.name}</span>
                  <span>({selectedConv.user.email})</span>
                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-blue-800">
                    {selectedConv.user.role === "ADMIN" ? "Admin" : "Sinh viên"}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-slate-900 mt-1">
                  {selectedConv.title}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedConv(null)}
                className="w-8 h-8 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 flex items-center justify-center font-bold text-sm transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body: Danh sách tin nhắn */}
            <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4 bg-slate-50/50">
              {selectedConv.messages.map((m, idx) => (
                <div
                  key={m.id || idx}
                  className={`flex flex-col ${
                    m.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1 text-[11px] text-slate-400">
                    <span className="font-bold">
                      {m.role === "user" ? selectedConv.user.name : "Trợ lý DAU AI"}
                    </span>
                    <span>•</span>
                    <span className="font-mono">{formatDate(m.createdAt)}</span>
                  </div>

                  <div
                    className={`max-w-[85%] rounded-2xl p-4 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === "user"
                        ? "bg-blue-600 text-white font-medium shadow-xs"
                        : "bg-white text-slate-900 border border-slate-200 shadow-xs"
                    }`}
                  >
                    {m.content}

                    {/* Trích dẫn nguồn nếu là phản hồi của Assistant */}
                    {m.role === "assistant" && Array.isArray(m.citations) && m.citations.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                        <span className="font-bold text-[10px] text-slate-500 uppercase tracking-wider block">
                          Nguồn trích dẫn từ văn bản ({m.citations.length}):
                        </span>
                        {m.citations.map((c: CitationItem, cIdx: number) => (
                          <div
                            key={cIdx}
                            className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700"
                          >
                            <span className="font-bold text-blue-700 block truncate">
                              [{cIdx + 1}] {c.title}
                              {c.pageNumber ? ` • Trang ${c.pageNumber}` : ""}
                            </span>
                            {c.snippet && (
                              <p className="text-slate-500 mt-0.5 line-clamp-2 italic font-mono text-[10px]">
                                {c.snippet}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 p-4 border-t border-slate-200 bg-white flex items-center justify-between text-xs text-slate-500">
              <span>
                Tổng cộng: <strong>{selectedConv.messages.length}</strong> tin nhắn trong phiên này
              </span>
              <button
                type="button"
                onClick={() => setSelectedConv(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
