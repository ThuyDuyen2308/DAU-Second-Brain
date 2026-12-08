// app/admin/users/page.tsx
"use client";

import React, { useState, useEffect } from "react";
import AdminToast from "@/components/admin/AdminToast";
import { adminFetch } from "@/lib/auth/adminFetch";

interface UserItem {
  id: string;
  name: string;
  email: string;
  role: "Admin" | "Sinh viên";
  status: "Hoạt động" | "Tạm khóa";
  createdAt: string;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await adminFetch("/api/admin/users");
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.users && Array.isArray(data.users)) {
        setUsers(data.users);
      } else {
        const errMsg = data.error || `Lỗi ${res.status}: ${res.statusText}`;
        console.warn("[AdminUsersPage] Lỗi tải danh sách:", errMsg);
        setLoadError(errMsg);
      }
    } catch (err) {
      console.warn("Không thể tải danh sách người dùng từ API:", err);
      setLoadError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const fetchInitial = async () => {
      try {
        const res = await adminFetch("/api/admin/users");
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && data.users && Array.isArray(data.users)) {
          setUsers(data.users);
        } else {
          setLoadError(data.error || `Lỗi ${res.status}: ${res.statusText}`);
        }
      } catch {
        if (active) setLoadError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchInitial();
    return () => {
      active = false;
    };
  }, []);

  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<UserItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const confirmDelete = async () => {
    if (!userToDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await adminFetch(`/api/admin/users?id=${encodeURIComponent(userToDelete.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setDeleteError(data.error || "Không thể xóa người dùng.");
        return;
      }

      const deletedEmail = userToDelete.email;
      setUsers((prev) => prev.filter((u) => u.id !== userToDelete.id));
      setUserToDelete(null);
      setToastMessage(data.message || `Đã xóa tài khoản ${deletedEmail} thành công.`);
    } catch (err) {
      console.error("Lỗi khi xóa người dùng:", err);
      setDeleteError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
    } finally {
      setDeleting(false);
    }
  };

  const toggleStatus = async (user: UserItem) => {
    const willActive = user.status !== "Hoạt động";
    setUpdatingId(user.id);
    try {
      const res = await adminFetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          isActive: willActive,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setToastMessage(data.error || "Không thể cập nhật trạng thái người dùng.");
        return;
      }

      setUsers((prev) =>
        prev.map((u) => {
          if (u.id === user.id) {
            return {
              ...u,
              status: willActive ? "Hoạt động" : "Tạm khóa",
            };
          }
          return u;
        })
      );
      setToastMessage(data.message || `Đã ${willActive ? "mở khóa" : "tạm khóa"} tài khoản thành công.`);
    } catch (err) {
      console.error("Lỗi khi cập nhật trạng thái người dùng:", err);
      setToastMessage("Lỗi kết nối khi cập nhật trạng thái người dùng.");
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-5 lg:overflow-hidden">
      {/* 1. Header */}
      <div className="shrink-0">
        <h2 className="text-2xl font-black text-slate-900 tracking-tight">
          Quản lý tài khoản
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 mt-1">
          Danh sách người dùng và phân quyền truy cập hệ thống DAU Second Brain (Dữ liệu từ PostgreSQL).
        </p>
      </div>

      {/* 2. Database Status Badge */}
      <div className="shrink-0 p-4 bg-blue-50 border border-blue-200 rounded-2xl text-xs text-blue-900 flex items-start gap-3">
        <svg className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
        </svg>
        <div>
          <h4 className="font-bold text-blue-950">Phân hệ Quản trị & Xác thực Đã Đồng Bộ Database</h4>
          <p className="mt-0.5 leading-relaxed text-blue-800">
            Dữ liệu tài khoản được quản lý trong cơ sở dữ liệu PostgreSQL qua Prisma ORM. Mật khẩu được băm bằng bcrypt và bảo vệ nhiều tầng (Middleware + API Protection).
          </p>
        </div>
      </div>

      {/* 3. Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 max-h-[65vh] lg:max-h-none overflow-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
              <tr className="text-slate-500 uppercase tracking-wider text-[11px] font-bold">
                <th className="py-3.5 px-4">Người dùng</th>
                <th className="py-3.5 px-4">Email</th>
                <th className="py-3.5 px-4">Vai trò</th>
                <th className="py-3.5 px-4">Trạng thái</th>
                <th className="py-3.5 px-4">Ngày tạo</th>
                <th className="py-3.5 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Đang tải danh sách người dùng từ cơ sở dữ liệu...
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center">
                    <div className="inline-flex flex-col items-center gap-3 max-w-sm mx-auto">
                      <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                      <div className="text-xs text-red-700 font-semibold text-center">{loadError}</div>
                      <div className="text-[11px] text-slate-500 text-center">
                        Phiên đăng nhập có thể đã hết hạn. Hãy thử đăng xuất và đăng nhập lại.
                      </div>
                      <button
                        type="button"
                        onClick={loadUsers}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                      >
                        Thử lại
                      </button>
                    </div>
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Chưa có người dùng nào trong cơ sở dữ liệu.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                          {u.name.slice(0, 2).toUpperCase()}
                        </div>
                        <span className="font-bold text-slate-900">{u.name}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-600">{u.email}</td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          u.role === "Admin"
                            ? "bg-purple-50 text-purple-700 border border-purple-100"
                            : "bg-blue-50 text-blue-700 border border-blue-100"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          u.status === "Hoạt động"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            u.status === "Hoạt động" ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                        />
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-slate-500">{u.createdAt}</td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={updatingId === u.id || deleting}
                          onClick={() => toggleStatus(u)}
                          className="px-2.5 py-1 text-slate-600 hover:text-blue-600 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg font-medium transition-colors cursor-pointer text-xs"
                        >
                          {updatingId === u.id
                            ? "Đang xử lý..."
                            : u.status === "Hoạt động"
                            ? "Khóa"
                            : "Mở khóa"}
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === u.id || deleting}
                          onClick={() => {
                            setDeleteError(null);
                            setUserToDelete(u);
                          }}
                          className="px-2.5 py-1 text-red-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg font-medium transition-colors cursor-pointer text-xs"
                          title={`Xóa tài khoản ${u.email}`}
                        >
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Hộp thoại Xác nhận Xóa Người Dùng */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-y-auto max-h-[90vh] animate-in zoom-in-95 duration-150">
            <div className="p-6">
              <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mb-4">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </div>

              <h3 className="text-lg font-bold text-slate-900 tracking-tight">
                Xác nhận xóa tài khoản người dùng
              </h3>

              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Hành động này sẽ xóa vĩnh viễn tài khoản người dùng và vô hiệu hóa tất cả các phiên làm việc hiện có. Thao tác này <strong>không thể hoàn tác</strong>.
              </p>

              {/* Thông tin tài khoản cần xóa */}
              <div className="my-4 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Họ và tên:</span>
                  <span className="font-bold text-slate-800">{userToDelete.name}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Email:</span>
                  <span className="font-mono font-semibold text-slate-800">{userToDelete.email}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Vai trò:</span>
                  <span className="font-bold text-blue-600">{userToDelete.role}</span>
                </div>
              </div>

              {/* Thông báo lỗi nếu xóa thất bại */}
              {deleteError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2 mb-4">
                  <svg className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span className="font-medium">{deleteError}</span>
                </div>
              )}

              {/* Nút hành động: Hủy và Xác nhận xóa */}
              <div className="flex items-center justify-end gap-3 mt-6">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setUserToDelete(null);
                    setDeleteError(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={confirmDelete}
                  className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  {deleting ? (
                    <>
                      <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Đang xóa...</span>
                    </>
                  ) : (
                    "Xác nhận xóa"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      <AdminToast
        message={toastMessage}
        onClose={() => setToastMessage(null)}
      />
    </div>
  );
}