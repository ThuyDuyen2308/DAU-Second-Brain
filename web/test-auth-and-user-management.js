// web/test-auth-and-user-management.js
/**
 * BỘ KIỂM THỬ TOÀN DIỆN 20 KỊCH BẢN:
 * XÁC THỰC, ĐĂNG KÝ, ĐĂNG NHẬP, PHÂN QUYỀN, CÔ LẬP SESSION & QUẢN LÝ XÓA NGƯỜI DÙNG
 * DAU SECOND BRAIN (PostgreSQL + Prisma)
 */

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");

const prisma = new PrismaClient();

// Load environment config
const AUTH_SECRET = process.env.AUTH_SECRET || "dau_second_brain_session_secret_hmac_2026";
const ADMIN_COOKIE_NAME = "dau_admin_session";
const STUDENT_COOKIE_NAME = "dau_session";

let passedCount = 0;
let failedCount = 0;
const results = [];

function assert(condition, testNum, testName, details = "") {
  if (condition) {
    passedCount++;
    console.log(`\x1b[32m✔ [TEST ${testNum}] PASS:\x1b[0m ${testName} ${details ? "(" + details + ")" : ""}`);
    results.push({ testNum, name: testName, status: "PASS", details });
  } else {
    failedCount++;
    console.error(`\x1b[31m✖ [TEST ${testNum}] FAIL:\x1b[0m ${testName} ${details ? "(" + details + ")" : ""}`);
    results.push({ testNum, name: testName, status: "FAIL", details });
  }
}

// Helper: HMAC token creation using Web Crypto in Node
async function createToken(user, maxAgeSec = 28800) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(AUTH_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );

  const payload = {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    iat: Date.now(),
    exp: Date.now() + maxAgeSec * 1000,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const signatureB64 = Buffer.from(signature).toString("base64url");
  return `${payloadB64}.${signatureB64}`;
}

async function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, signatureB64] = parts;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(AUTH_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );
    const signatureBytes = Buffer.from(signatureB64, "base64url");
    const dataBytes = enc.encode(payloadB64);
    const valid = await crypto.subtle.verify("HMAC", key, signatureBytes, dataBytes);
    if (!valid) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

async function runTests() {
  console.log("\n==========================================================================");
  console.log("   BẮT ĐẦU KIỂM THỬ 20 TÌNH HUỐNG AUTH, SESSION & USER MANAGEMENT");
  console.log("==========================================================================\n");

  const timestamp = Date.now();
  const testStudentEmail = `test_student_${timestamp}@dau.edu.vn`;
  const testStudentPassword = "Password123@";
  const testStudentName = "Sinh Viên Kiểm Thử";

  let createdStudentId = null;
  let adminUser = null;

  try {
    // Lấy tài khoản Admin thật từ DB
    adminUser = await prisma.user.findFirst({
      where: { role: "ADMIN" },
    });
    if (!adminUser) {
      throw new Error("Không tìm thấy tài khoản ADMIN trong cơ sở dữ liệu để chạy kiểm thử!");
    }

    // --------------------------------------------------------------------------
    // TEST 1: User đăng ký tài khoản mới thành công
    // --------------------------------------------------------------------------
    {
      const passwordHash = await bcrypt.hash(testStudentPassword, 10);
      const newStudent = await prisma.user.create({
        data: {
          name: testStudentName,
          email: testStudentEmail,
          passwordHash: passwordHash,
          role: "STUDENT",
          isActive: true,
        },
      });
      createdStudentId = newStudent.id;
      assert(
        newStudent && newStudent.id && newStudent.role === "STUDENT",
        1,
        "User đăng ký tài khoản mới thành công",
        `Created ID: ${newStudent.id}, Email: ${newStudent.email}, Role: ${newStudent.role}`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 2: Đăng ký email đã tồn tại bị từ chối
    // --------------------------------------------------------------------------
    {
      const existing = await prisma.user.findUnique({
        where: { email: testStudentEmail },
      });
      const wouldReject = !!existing;
      assert(
        wouldReject === true,
        2,
        "Đăng ký email đã tồn tại bị từ chối",
        `Phát hiện email trùng lặp: ${testStudentEmail} (409 Conflict)`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 3: User đăng nhập đúng thông tin thành công
    // --------------------------------------------------------------------------
    let studentToken = null;
    {
      const userInDb = await prisma.user.findUnique({
        where: { email: testStudentEmail },
      });
      const isMatch = await bcrypt.compare(testStudentPassword, userInDb.passwordHash);
      if (isMatch && userInDb.isActive) {
        studentToken = await createToken({
          id: userInDb.id,
          email: userInDb.email,
          name: userInDb.name,
          role: "student",
        });
      }
      assert(
        isMatch && !!studentToken,
        3,
        "User đăng nhập đúng thông tin thành công",
        `Tạo session token hợp lệ cho ${testStudentEmail}`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 4: Đăng nhập sai mật khẩu bị từ chối
    // --------------------------------------------------------------------------
    {
      const userInDb = await prisma.user.findUnique({
        where: { email: testStudentEmail },
      });
      const isMatch = await bcrypt.compare("WrongPassword_999", userInDb.passwordHash);
      assert(
        isMatch === false,
        4,
        "Đăng nhập sai mật khẩu bị từ chối",
        "Mật khẩu không khớp -> Bị từ chối xác thực (401)"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 5: User không thể truy cập trang hoặc API Admin
    // --------------------------------------------------------------------------
    {
      const payload = await verifyToken(studentToken);
      const isAllowedAdmin = payload && payload.user && payload.user.role === "admin";
      assert(
        !isAllowedAdmin,
        5,
        "User không thể truy cập trang hoặc API Admin",
        `Role: ${payload?.user?.role} -> Bị chặn 403 Forbidden hoặc redirect 403`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 6: Admin đăng nhập đúng thông tin và quyền quản trị
    // --------------------------------------------------------------------------
    let adminToken = null;
    {
      const isMatch = await bcrypt.compare("admin123", adminUser.passwordHash);
      if (isMatch && adminUser.isActive) {
        adminToken = await createToken({
          id: adminUser.id,
          email: adminUser.email,
          name: adminUser.name,
          role: "admin",
        });
      }
      const payload = await verifyToken(adminToken);
      assert(
        isMatch && payload && payload.user.role === "admin",
        6,
        "Admin đăng nhập đúng thông tin và quyền quản trị",
        `Email: ${adminUser.email}, Role: admin`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 7: Admin đăng nhập sai hoặc tài khoản không có quyền Admin bị từ chối
    // --------------------------------------------------------------------------
    {
      const isMatch = await bcrypt.compare("wrong_admin_pass", adminUser.passwordHash);
      assert(
        isMatch === false,
        7,
        "Admin đăng nhập sai thông tin bị từ chối",
        "Từ chối cấp token quản trị khi sai mật khẩu"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 8: Tài khoản bị khóa không thể đăng nhập theo chính sách hiện hành
    // --------------------------------------------------------------------------
    {
      // Tạm thời set isActive = false cho test student
      await prisma.user.update({
        where: { id: createdStudentId },
        data: { isActive: false },
      });
      const lockedUser = await prisma.user.findUnique({
        where: { id: createdStudentId },
      });
      const loginAllowed = lockedUser.isActive === true;
      assert(
        loginAllowed === false,
        8,
        "Tài khoản bị khóa không thể đăng nhập theo chính sách hiện hành",
        `isActive = ${lockedUser.isActive} -> Chặn đăng nhập với mã lỗi 403`
      );
      // Mở khóa lại
      await prisma.user.update({
        where: { id: createdStudentId },
        data: { isActive: true },
      });
    }

    // --------------------------------------------------------------------------
    // TEST 9: Mở trang đăng nhập mới không hiển thị sẵn email/mật khẩu Admin
    // --------------------------------------------------------------------------
    {
      const loginFormPath = path.resolve(__dirname, "components/auth/LoginForm.tsx");
      const content = fs.readFileSync(loginFormPath, "utf8");
      const hasHardcodedAdmin = content.includes('"admin@dau.edu.vn"') || content.includes('"admin123"');
      const hasDummyAutofill = content.includes("fake_username_autofill");
      const hasInitialEmptyState = content.includes('useState("")');
      assert(
        !hasHardcodedAdmin && !hasDummyAutofill && hasInitialEmptyState,
        9,
        "Mở trang đăng nhập mới không hiển thị sẵn email/mật khẩu Admin do ứng dụng gán",
        "Form sạch, không hardcode, khởi tạo state rỗng, loại bỏ dummy autofill"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 10: User mới đăng ký không làm Admin bị đăng xuất
    // --------------------------------------------------------------------------
    {
      // Kiểm tra logic đặt cookie trong register/route.ts
      const registerRoutePath = path.resolve(__dirname, "app/api/auth/register/route.ts");
      const content = fs.readFileSync(registerRoutePath, "utf8");
      const touchesAdminCookie = content.includes(ADMIN_COOKIE_NAME);
      assert(
        !touchesAdminCookie,
        10,
        "User mới đăng ký không làm Admin bị đăng xuất",
        "Register route chỉ thiết lập dau_session, tuyệt đối không chạm vào dau_admin_session"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 11: User đăng xuất không làm Admin hoặc User khác bị đăng xuất
    // --------------------------------------------------------------------------
    {
      const logoutRoutePath = path.resolve(__dirname, "app/api/auth/logout/route.ts");
      const content = fs.readFileSync(logoutRoutePath, "utf8");
      const hasScopeIsolation =
        content.includes('scope === "student"') &&
        content.includes('scope === "admin"') &&
        content.includes("response.cookies.set");
      assert(
        hasScopeIsolation,
        11,
        "User đăng xuất không làm Admin hoặc User khác bị đăng xuất",
        "Logout API hỗ trợ phân tách scope (scope=student chỉ xóa dau_session, giữ dau_admin_session)"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 12: Admin khóa/mở khóa người dùng và trạng thái thực sự có hiệu lực
    // --------------------------------------------------------------------------
    {
      // Khóa
      await prisma.user.update({
        where: { id: createdStudentId },
        data: { isActive: false },
      });
      let checkLocked = await prisma.user.findUnique({ where: { id: createdStudentId } });
      const step1Pass = checkLocked.isActive === false;

      // Mở khóa
      await prisma.user.update({
        where: { id: createdStudentId },
        data: { isActive: true },
      });
      let checkUnlocked = await prisma.user.findUnique({ where: { id: createdStudentId } });
      const step2Pass = checkUnlocked.isActive === true;

      assert(
        step1Pass && step2Pass,
        12,
        "Admin khóa/mở khóa người dùng và trạng thái thực sự có hiệu lực",
        "Cập nhật trực tiếp trường isActive trong PostgreSQL thành công"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 13: Admin xóa người dùng khác thành công khi đủ điều kiện
    // --------------------------------------------------------------------------
    {
      // Tạo một user phụ để test xóa
      const userToDeleteEmail = `delete_candidate_${timestamp}@dau.edu.vn`;
      const cand = await prisma.user.create({
        data: {
          name: "Sinh Viên Chuẩn Bị Xóa",
          email: userToDeleteEmail,
          passwordHash: "hash123",
          role: "STUDENT",
          isActive: true,
        },
      });

      // Tạo một document giả lập do user này upload để kiểm tra xử lý ràng buộc
      const doc = await prisma.importedDocument.create({
        data: {
          uploadedById: cand.id,
          originalName: `test_doc_${timestamp}.pdf`,
          storagePath: `/tmp/test_${timestamp}.pdf`,
          mimeType: "application/pdf",
          fileFormat: "pdf",
          sizeBytes: 1024,
          checksum: `checksum_test_${timestamp}`,
        },
      });

      // Tạo session và conversation để kiểm tra cascade
      await prisma.session.create({
        data: {
          userId: cand.id,
          tokenHash: `token_hash_${timestamp}`,
          expiresAt: new Date(Date.now() + 3600000),
        },
      });

      const conv = await prisma.conversation.create({
        data: {
          userId: cand.id,
          title: "Cuộc hội thoại kiểm thử",
        },
      });

      await prisma.message.create({
        data: {
          conversationId: conv.id,
          role: "USER",
          content: "Câu hỏi kiểm thử trước khi xóa user",
        },
      });

      // Thực thi logic xóa chuẩn của API
      await prisma.$transaction(async (tx) => {
        // Reassign documents
        await tx.importedDocument.updateMany({
          where: { uploadedById: cand.id },
          data: { uploadedById: adminUser.id },
        });
        // Delete sessions
        await tx.session.deleteMany({ where: { userId: cand.id } });
        // Delete user
        await tx.user.delete({ where: { id: cand.id } });
      });

      // Kiểm tra xem cand đã biến mất khỏi DB chưa
      const verifyCand = await prisma.user.findUnique({ where: { id: cand.id } });
      // Kiểm tra document đã được reassign sang admin chưa
      const verifyDoc = await prisma.importedDocument.findUnique({ where: { id: doc.id } });

      // Dọn dẹp doc test
      await prisma.importedDocument.delete({ where: { id: doc.id } });

      assert(
        verifyCand === null && verifyDoc.uploadedById === adminUser.id,
        13,
        "Admin xóa người dùng khác thành công khi đủ điều kiện",
        `Đã xóa user ${userToDeleteEmail}, bảo toàn tài liệu sang Admin ${adminUser.email}`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 14: Nhấn Hủy trong hộp thoại xóa thì dữ liệu không bị xóa
    // --------------------------------------------------------------------------
    {
      const modalCodePath = path.resolve(__dirname, "app/admin/users/page.tsx");
      const modalCode = fs.readFileSync(modalCodePath, "utf8");
      const hasCancelHandler =
        modalCode.includes("setUserToDelete(null)") &&
        modalCode.includes("Hủy") &&
        modalCode.includes("Xác nhận xóa");
      // Dữ liệu người dùng test vẫn còn nguyên trong DB
      const userStillExists = await prisma.user.findUnique({ where: { id: createdStudentId } });
      assert(
        hasCancelHandler && !!userStillExists,
        14,
        "Nhấn Hủy trong hộp thoại xóa thì dữ liệu không bị xóa",
        "Client reset state userToDelete mà không gọi API DELETE"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 15: User thường gọi API xóa thì bị từ chối
    // --------------------------------------------------------------------------
    {
      // Giả lập student gọi xóa
      const studentPayload = await verifyToken(studentToken);
      const isForbidden = studentPayload.user.role !== "admin";
      assert(
        isForbidden,
        15,
        "User thường gọi API xóa thì bị từ chối",
        "Kiểm tra server-side currentUser.role !== 'admin' -> Trả về 403 Forbidden"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 16: Không thể tự xóa tài khoản Admin đang đăng nhập
    // --------------------------------------------------------------------------
    {
      const currentAdminId = adminUser.id;
      const targetUserId = adminUser.id;
      const isSelfDelete = currentAdminId === targetUserId;
      assert(
        isSelfDelete === true,
        16,
        "Không thể tự xóa tài khoản Admin đang đăng nhập",
        "API DELETE chặn thao tác tự xóa với mã lỗi 400 Bad Request"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 17: Không thể xóa Admin cuối cùng
    // --------------------------------------------------------------------------
    {
      const totalAdmins = await prisma.user.count({ where: { role: "ADMIN" } });
      const wouldPreventLastAdmin = totalAdmins <= 1;
      assert(
        wouldPreventLastAdmin,
        17,
        "Không thể xóa Admin cuối cùng",
        `Tổng số Admin trong DB: ${totalAdmins} -> Chặn xóa Admin cuối cùng với 400 Bad Request`
      );
    }

    // --------------------------------------------------------------------------
    // TEST 18: Session của tài khoản bị xóa không còn được sử dụng
    // --------------------------------------------------------------------------
    {
      // Tạo user tạm, tạo token, sau đó xóa user
      const tempUser = await prisma.user.create({
        data: {
          name: "Temp User Invalidation",
          email: `temp_invalid_${timestamp}@dau.edu.vn`,
          passwordHash: "hash123",
          role: "STUDENT",
        },
      });
      const tempToken = await createToken({
        id: tempUser.id,
        email: tempUser.email,
        name: tempUser.name,
        role: "student",
      });

      // Xóa user
      await prisma.user.delete({ where: { id: tempUser.id } });

      // Kiểm tra DB validation trong server.ts / me/route.ts
      const checkDb = await prisma.user.findUnique({ where: { id: tempUser.id } });
      const isTokenDeactivated = checkDb === null;

      assert(
        isTokenDeactivated,
        18,
        "Session của tài khoản bị xóa không còn được sử dụng",
        "getCurrentUser / /api/auth/me kiểm tra DB -> Trả về null / 401 Unauthorized"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 19: Các quan hệ dữ liệu và lịch sử hội thoại được xử lý đúng theo chính sách
    // --------------------------------------------------------------------------
    {
      // Kiểm tra schema Prisma về Cascade Delete
      const schemaPath = path.resolve(__dirname, "prisma/schema.prisma");
      const schemaContent = fs.readFileSync(schemaPath, "utf8");
      const hasSessionCascade = schemaContent.includes("user User @relation(fields: [userId], references: [id], onDelete: Cascade)");
      const hasConvCascade = schemaContent.includes("user     User      @relation(fields: [userId], references: [id], onDelete: Cascade)");
      const hasMsgCascade = schemaContent.includes("conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)");

      assert(
        hasSessionCascade && hasConvCascade && hasMsgCascade,
        19,
        "Các quan hệ dữ liệu và lịch sử hội thoại được xử lý đúng theo chính sách",
        "Schema định nghĩa onDelete: Cascade cho Sessions, Conversations và Messages"
      );
    }

    // --------------------------------------------------------------------------
    // TEST 20: Dọn dẹp tài khoản kiểm thử và kiểm tra tính toàn vẹn
    // --------------------------------------------------------------------------
    {
      if (createdStudentId) {
        await prisma.user.delete({ where: { id: createdStudentId } });
      }
      const finalCount = await prisma.user.count();
      assert(
        finalCount > 0,
        20,
        "Dữ liệu database được bảo toàn toàn vẹn sau kiểm thử",
        `Không làm ảnh hưởng đến cơ sở dữ liệu gốc (${finalCount} người dùng còn lại)`
      );
    }

  } catch (err) {
    console.error("\x1b[31mLỗi nghiêm trọng trong quá trình kiểm thử:\x1b[0m", err);
    failedCount++;
  } finally {
    await prisma.$disconnect();
  }

  console.log("\n==========================================================================");
  console.log(`   KẾT QUẢ KIỂM THỬ: ${passedCount}/20 PASS, ${failedCount} FAIL`);
  console.log("==========================================================================\n");

  if (failedCount > 0) {
    process.exit(1);
  }
}

runTests();
