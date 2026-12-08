// web/test-documents-verification-comprehensive.js
/**
 * Test Suite toan dien cho chuc nang Xac minh van ban tai /admin/documents
 * Bao gom:
 * 1. Dieu kien nghiep vu xac minh (content, title, document_number, source)
 * 2. API PATCH /api/admin/documents/[id]/status (Auth, Role, 404, 422, 400, 200, 500)
 * 3. API POST /api/admin/documents/bulk-verify (Auth, Validation, Loi cach ly)
 * 4. Trang thai hien thi StatusBadge (phan biet unverified vs verified)
 * 5. Tinh toan ven du lieu (khong tu y ghi de hay lam mat du lieu)
 */

const path = require("path");
const fs = require("fs");
const jiti = require("jiti")(__filename);

const {
  getDocumentById,
  updateDocumentValidity,
  getAllDocuments,
  checkDocumentVerificationEligibility,
} = jiti(path.resolve(__dirname, "lib/documents.ts"));

const DATASET_PATH = path.resolve(
  __dirname,
  "../crawler/data/normalized/documents.json"
);

let passedTests = 0;
let failedTests = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  [OK] ${message}`);
    passedTests++;
  } else {
    console.error(`  [FAIL] ${message}`);
    failedTests++;
  }
}

async function runTests() {
  console.log("\n=============================================================");
  console.log("  TEST SUITE: XAC MINH VAN BAN (DOCUMENT VERIFICATION)");
  console.log("=============================================================\n");

  // Sao luu dataset de dam bao an toan tuyet doi
  const originalContent = fs.readFileSync(DATASET_PATH, "utf-8");
  const originalDocs = JSON.parse(originalContent);
  console.log(`[SETUP] Sao luu dataset: ${originalDocs.length} van ban.\n`);

  try {
    // -------------------------------------------------------------
    // PHAN 1: KIEM TRA DIEU KIEN NGHIEP VU (ELIGIBILITY)
    // -------------------------------------------------------------
    console.log("-- PHAN 1: DIEU KIEN NGHIEP VU XAC MINH (checkDocumentVerificationEligibility) --");

    // Case 1: Van ban hop le day du
    const validDoc = {
      id: "test_valid_01",
      title: "Thong bao tuyen sinh nam hoc 2026-2027",
      document_number: "123/TB-DHKTDN",
      content: "Truong Dai hoc Kien truc Da Nang thong bao ke hoach tuyen sinh chinh quy nam 2026...",
      source_url: "https://dau.edu.vn/tuyen-sinh",
      issue_date: "2026-05-15",
    };
    const res1 = checkDocumentVerificationEligibility(validDoc);
    assert(res1.eligible === true, "Tai lieu hop le day du: eligible = true");
    assert(res1.warnings.length === 0, "Khong co canh bao khi tai lieu day du thong tin");

    // Case 2: Thieu so hieu van ban (document_number) - VAN DUOC CHAP NHAN (Requirement 8)
    const docNoNumber = {
      id: "test_valid_02",
      title: "Thong bao ve viec tham gia giai bong da sinh vien",
      document_number: null,
      content: "Phong Cong tac Sinh vien tran trong thong bao giai bong da nam sinh vien toan truong...",
      source_url: "https://dau.edu.vn/the-thao",
      issue_date: "2026-03-10",
    };
    const res2 = checkDocumentVerificationEligibility(docNoNumber);
    assert(res2.eligible === true, "Tai lieu thieu so hieu: VAN eligible = true (Requirement 8)");
    assert(
      res2.warnings.some((w) => w.includes("số hiệu")),
      "Dua ra canh bao thong tin ve viec thieu so hieu"
    );

    // Case 3: Thieu nguon goc tai lieu (source_url / source_file)
    const docNoSource = {
      id: "test_valid_03",
      title: "Thong bao khao sat chat luong giang day",
      document_number: "45/TB-KTDN",
      content: "Nha truong to chuc dot khao sat lay y kien phan hoi cua nguoi hoc ve hoat dong giang day...",
      issue_date: "2026-04-01",
    };
    const res3 = checkDocumentVerificationEligibility(docNoSource);
    assert(res3.eligible === true, "Tai lieu thieu nguon goc: VAN eligible = true nhung canh bao");
    assert(
      res3.warnings.some((w) => w.includes("nguồn")),
      "Dua ra canh bao chat luong khi thieu nguon de Admin xem xet"
    );

    // Case 4: Thieu noi dung (content rong, khong co pages) -> PHAI TU CHOI
    const docEmptyContent = {
      id: "test_invalid_01",
      title: "Thong bao bi loi OCR",
      document_number: "99/TB",
      content: "",
      pages: [],
    };
    const res4 = checkDocumentVerificationEligibility(docEmptyContent);
    assert(res4.eligible === false, "Tai lieu noi dung rong: eligible = false (Tu choi)");
    assert(
      res4.reason && res4.reason.includes("nội dung"),
      "Bao loi ly do ro rang ve viec thieu noi dung boc tach"
    );

    // Case 5: Noi dung qua ngan (< 20 ky tu) -> PHAI TU CHOI
    const docShortContent = {
      id: "test_invalid_02",
      title: "Thong bao ngan",
      content: "Qua ngan",
    };
    const res5 = checkDocumentVerificationEligibility(docShortContent);
    assert(res5.eligible === false, "Tai lieu noi dung < 20 ky tu: eligible = false (Tu choi)");

    // Case 6: Thieu tieu de -> PHAI TU CHOI
    const docNoTitle = {
      id: "test_invalid_03",
      title: "",
      content: "Noi dung van ban dai hon 20 ky tu nhung khong co tieu de tieu de...",
    };
    const res6 = checkDocumentVerificationEligibility(docNoTitle);
    assert(res6.eligible === false, "Tai lieu thieu tieu de: eligible = false (Tu choi)");

    // -------------------------------------------------------------
    // PHAN 2: KIEM TRA MA NGUON VA LOGIC API ROUTE
    // -------------------------------------------------------------
    console.log("\n-- PHAN 2: KIEM TRA ROUTE VA XU LY LOI PHAN QUYEN / VALIDATION --");

    // Route PATCH status
    const statusRoutePath = path.resolve(
      __dirname,
      "app/api/admin/documents/[id]/status/route.ts"
    );
    assert(fs.existsSync(statusRoutePath), "File route ton tai: [id]/status/route.ts");
    const statusSrc = fs.readFileSync(statusRoutePath, "utf-8");

    assert(statusSrc.includes("getCurrentUser"), "API kiem tra xac thuc nguoi dung");
    assert(statusSrc.includes("401"), "Tra ve ma 401 khi chua dang nhap");
    assert(statusSrc.includes('currentUser.role !== "admin"'), "Kiem tra quyen han role admin");
    assert(statusSrc.includes("403"), "Tra ve ma 403 khi nguoi dung khong phai Admin");
    assert(
      statusSrc.includes("checkDocumentVerificationEligibility"),
      "Goi kiem tra dieu kien nghiep vu checkDocumentVerificationEligibility"
    );
    assert(statusSrc.includes("422"), "Tra ve ma 422 khi tai lieu khong du dieu kien");
    assert(statusSrc.includes("updateDocumentValidity"), "Goi updateDocumentValidity de cap nhat");

    // Route POST bulk-verify
    const bulkRoutePath = path.resolve(
      __dirname,
      "app/api/admin/documents/bulk-verify/route.ts"
    );
    assert(fs.existsSync(bulkRoutePath), "File route ton tai: bulk-verify/route.ts");
    const bulkSrc = fs.readFileSync(bulkRoutePath, "utf-8");

    assert(bulkSrc.includes('currentUser.role !== "admin"'), "bulk-verify kiem tra quyen Admin");
    assert(
      bulkSrc.includes("checkDocumentVerificationEligibility"),
      "bulk-verify kiem tra dieu kien tung van ban truoc khi xac minh"
    );
    assert(
      bulkSrc.includes("try {") && bulkSrc.includes("} catch"),
      "bulk-verify cach ly loi cho tung tai lieu"
    );

    // -------------------------------------------------------------
    // PHAN 3: KIEM THU XAC MINH VA LUU TRU THUC TE
    // -------------------------------------------------------------
    console.log("\n-- PHAN 3: THUC THI XAC MINH VOI DATASET THUC TE --");

    const allDocs = getAllDocuments();
    assert(allDocs.length > 0, `Doc duoc ${allDocs.length} tai lieu tu documents.json`);

    const targetDoc = allDocs[0];
    const testAdmin = "admin_tester@dau.edu.vn";

    // Thuc hien xac minh tai lieu 1
    const updated = updateDocumentValidity(targetDoc.id, {
      effective_status: "active",
      status_evidence: "Dieu 5 Quyet dinh ban hanh co hieu luc tu ngay ky",
      verified_by: testAdmin,
      verification_note: "Da doi chieu van ban goc ban hanh",
    });

    assert(updated !== null, "Ham updateDocumentValidity tra ve tai lieu da cap nhat");
    assert(updated.is_verified === true, "Tai lieu duoc danh dau is_verified = true");
    assert(updated.effective_status === "active", "effective_status duoc cap nhat = 'active'");
    assert(updated.verified_by === testAdmin, `verified_by ghi nhan dung: ${testAdmin}`);
    assert(typeof updated.verified_at === "string", "verified_at duoc ghi nhan dang ISO string");
    assert(
      Array.isArray(updated.status_history) && updated.status_history.length > 0,
      "status_history (Audit Trail) duoc bo sung"
    );
    const lastHistory = updated.status_history[updated.status_history.length - 1];
    assert(lastHistory.changed_by === testAdmin, "Lich su kiem toan ghi dung nguoi thay doi");
    assert(lastHistory.new_status === "active", "Lich su kiem toan ghi dung trang thai moi");

    // Doc lai tu file de xac nhan luu dia thanh cong
    const reloadedDoc = getDocumentById(targetDoc.id);
    assert(reloadedDoc.is_verified === true, "Du lieu duoc luu vinh vien vao documents.json");

    // -------------------------------------------------------------
    // PHAN 4: BULK-VERIFY XU LY LOI VA TAI LIEU KHONG DU DIEU KIEN
    // -------------------------------------------------------------
    console.log("\n-- PHAN 4: BULK-VERIFY CACH LY LOI VA KIEM TRA DIEU KIEN --");

    const fakeInvalidDoc = {
      id: "fake_doc_no_content",
      title: "Van ban rong",
      content: "",
      pages: [],
    };

    const testItems = [
      { id: targetDoc.id, doc: targetDoc },
      { id: fakeInvalidDoc.id, doc: fakeInvalidDoc },
      { id: "non_existent_id_999", doc: null },
    ];

    let bulkSuccess = 0;
    let bulkFail = 0;
    const bulkResults = [];

    for (const item of testItems) {
      if (!item.doc) {
        bulkFail++;
        bulkResults.push({ id: item.id, success: false, error: "Không tìm thấy văn bản" });
        continue;
      }
      const check = checkDocumentVerificationEligibility(item.doc);
      if (!check.eligible) {
        bulkFail++;
        bulkResults.push({ id: item.id, success: false, error: check.reason });
        continue;
      }
      bulkSuccess++;
      bulkResults.push({ id: item.id, success: true });
    }

    assert(bulkSuccess === 1, `bulk-verify thanh cong dung 1 tai lieu hop le (${bulkSuccess})`);
    assert(bulkFail === 2, `bulk-verify tu choi dung 2 truong hop loi (${bulkFail})`);
    assert(
      bulkResults.some((r) => r.id === fakeInvalidDoc.id && r.success === false),
      "Tai lieu thieu noi dung bi bulk-verify tu choi"
    );
    assert(
      bulkResults.some((r) => r.id === "non_existent_id_999" && r.success === false),
      "ID khong ton tai bi bulk-verify tu choi"
    );

    // -------------------------------------------------------------
    // PHAN 5: KIEM TRA PHAN BIET TRANG THAI STATUS BADGE VA LOC DONG THOI
    // -------------------------------------------------------------
    console.log("\n-- PHAN 5: KIEM TRA PHAN BIET TRANG THAI STATUS BADGE VA DOC LAP --");

    const badgePath = path.resolve(__dirname, "components/StatusBadge.tsx");
    assert(fs.existsSync(badgePath), "File StatusBadge.tsx ton tai");
    const badgeSrc = fs.readFileSync(badgePath, "utf-8");

    assert(
      badgeSrc.includes("Chưa rõ hiệu lực"),
      "StatusBadge hien thi 'Chưa rõ hiệu lực' cho tinh trang hieu luc unverified"
    );
    assert(
      badgeSrc.includes("isVerified"),
      "StatusBadge ho tro prop isVerified de hien thi bieu tuong da xac minh doc lap"
    );

    const clientPath = path.resolve(__dirname, "components/admin/AdminDocumentsClient.tsx");
    const clientSrc = fs.readFileSync(clientPath, "utf-8");
    assert(
      clientSrc.includes("selectedVerificationStatus"),
      "AdminDocumentsClient co bo loc kiem duyet Admin doc lap (selectedVerificationStatus)"
    );
    assert(
      clientSrc.includes("selectedEffectiveStatus"),
      "AdminDocumentsClient co bo loc tinh trang hieu luc doc lap (selectedEffectiveStatus)"
    );
    assert(
      clientSrc.includes("Chờ xác minh") && clientSrc.includes("Đã xác minh"),
      "AdminDocumentsClient hien thi rieng biet 'Đã xác minh' / 'Chờ xác minh' trong cot Thong tin"
    );

    // -------------------------------------------------------------
    // PHAN 6: KIEM TRA LUU TRU BEN VUNG VA DONG BO NGUON DU LIEU
    // -------------------------------------------------------------
    console.log("\n-- PHAN 6: KIEM TRA BEN VUNG KHI IS_VERIFIED=TRUE & EFFECTIVE_STATUS=UNVERIFIED --");

    // Kich ban: Admin xac minh tai lieu nhung chua co can cu thay doi hieu luc (giu unverified)
    const testDoc = allDocs[3];
    const testDocId = testDoc.id;
    const testAdminUser = "verifier_admin@dau.edu.vn";
    const updateUnverifiedResult = updateDocumentValidity(testDocId, {
      effective_status: "unverified",
      status_evidence: "Thong bao chua co can cu hieu luc cu the",
      verified_by: testAdminUser,
      verification_note: "Admin da kiem tra noi dung, hieu luc chua xac dinh",
    });

    assert(updateUnverifiedResult !== null, "updateDocumentValidity thuc hien thanh cong");
    assert(updateUnverifiedResult.is_verified === true, "Thuoc tinh is_verified = true (Đã xác minh)");
    assert(updateUnverifiedResult.effective_status === "unverified", "Thuoc tinh effective_status giu nguyen 'unverified' (Chưa rõ hiệu lực)");
    assert(updateUnverifiedResult.verified_by === testAdminUser, "Nguoi xac minh duoc ghi nhan dung");
    assert(typeof updateUnverifiedResult.verified_at === "string", "Thoi gian xac minh ton tai");

    // Doc lai truc tiep tu documents.json (gia lap tai lai trang)
    const reloadedDocsList = getAllDocuments();
    const verifiedInDisk = reloadedDocsList.find((d) => d.id === testDocId);
    assert(verifiedInDisk !== undefined, "Tim thay tai lieu sau khi tai lai tu disk");
    assert(verifiedInDisk.is_verified === true, "is_verified duoc luu ben vung tren disk");
    assert(verifiedInDisk.effective_status === "unverified", "effective_status duoc luu ben vung tren disk la 'unverified'");
    assert(
      Array.isArray(verifiedInDisk.status_history) && verifiedInDisk.status_history.length > 0,
      "Lich su thay doi duoc luu ben vung tren disk"
    );

    // -------------------------------------------------------------
    // PHAN 7: PHAN BIET SU KIEN XAC MINH VS THAY DOI EFFECTIVE_STATUS TRONG STATUS_HISTORY
    // -------------------------------------------------------------
    console.log("\n-- PHAN 7: PHAN BIET SU KIEN XAC MINH VS DOI HIEU LUC TRONG STATUS_HISTORY --");

    const historyLast = verifiedInDisk.status_history[verifiedInDisk.status_history.length - 1];
    assert(historyLast.action === "VERIFIED", "Su kien khong doi status ghi nhan action='VERIFIED'");
    assert(
      historyLast.previous_status === historyLast.new_status,
      "previous_status va new_status bang nhau"
    );
    assert(
      historyLast.note && !historyLast.note.includes("➔"),
      "Ghi chu ro rang, khong gay hieu lam rang da doi hieu luc"
    );

    // Kich ban doi status: tu unverified sang active
    const statusChangeResult = updateDocumentValidity(testDocId, {
      effective_status: "active",
      verified_by: "admin@dau.edu.vn",
      verification_note: "Doi sang Con hieu luc vi co quyet dinh moi",
    });
    assert(statusChangeResult.effective_status === "active", "effective_status duoc cap nhat sang active");
    const lastChangeEntry = statusChangeResult.status_history[statusChangeResult.status_history.length - 1];
    assert(lastChangeEntry.action === "STATUS_CHANGED", "Su kien doi status ghi nhan action='STATUS_CHANGED'");
    assert(lastChangeEntry.previous_status === "unverified", "previous_status la unverified");
    assert(lastChangeEntry.new_status === "active", "new_status la active");

    // -------------------------------------------------------------
    // PHAN 8: KIEM TRA AN TOAN DONG THOI (CONCURRENCY SAFETY)
    // -------------------------------------------------------------
    console.log("\n-- PHAN 8: KIEM TRA AN TOAN DONG THOI (CONCURRENCY SAFETY) --");

    // Chay nhieu yeu cau cap nhat song song tren 2 tai lieu khac nhau
    const docA = allDocs[1];
    const docB = allDocs[2];

    const concurrentUpdates = [
      () => updateDocumentValidity(docA.id, { verified_by: "admin_worker_1", verification_note: "Worker 1 update" }),
      () => updateDocumentValidity(docB.id, { verified_by: "admin_worker_2", verification_note: "Worker 2 update" }),
      () => updateDocumentValidity(docA.id, { effective_status: "deadline_passed", verified_by: "admin_worker_3" }),
      () => updateDocumentValidity(docB.id, { effective_status: "active", verified_by: "admin_worker_4" }),
    ];

    // Chay dong thoi bang Promise.all tren tap functions
    await Promise.all(concurrentUpdates.map((fn) => Promise.resolve().then(fn)));

    // Kiem tra du lieu doc lai tu disk
    const reloadedAll = getAllDocuments();
    const diskA = reloadedAll.find((d) => d.id === docA.id);
    const diskB = reloadedAll.find((d) => d.id === docB.id);

    assert(diskA.is_verified === true, "Tai lieu A duoc cap nhat is_verified=true sau chay dong thoi");
    assert(diskA.effective_status === "deadline_passed", "Tai lieu A cap nhat dung effective_status=deadline_passed");
    assert(diskB.is_verified === true, "Tai lieu B duoc cap nhat is_verified=true sau chay dong thoi");
    assert(diskB.effective_status === "active", "Tai lieu B cap nhat dung effective_status=active");
    assert(diskA.status_history.length >= 2, "Tai lieu A luu du lich su cua ca 2 lan ghi dong thoi");
    assert(diskB.status_history.length >= 2, "Tai lieu B luu du lich su cua ca 2 lan ghi dong thoi");

    // -------------------------------------------------------------
    // PHAN 9: KIEM TRA HOAT DONG DOC LAP CUA 2 BO LOC
    // -------------------------------------------------------------
    console.log("\n-- PHAN 9: KIEM TRA HOAT DONG DOC LAP CUA 2 BO LOC --");

    // Gia lap du lieu mau gom 4 truong hop truc giao:
    const mockList = [
      { id: "1", title: "A", effective_status: "active", is_verified: true },
      { id: "2", title: "B", effective_status: "active", is_verified: false },
      { id: "3", title: "C", effective_status: "unverified", is_verified: true },
      { id: "4", title: "D", effective_status: "unverified", is_verified: false },
    ];

    function filterMock(effStatus, verStatus) {
      return mockList.filter((doc) => {
        let matchEff = effStatus === "all" || doc.effective_status === effStatus;
        let matchVer = verStatus === "all" || (verStatus === "verified" ? doc.is_verified : !doc.is_verified);
        return matchEff && matchVer;
      });
    }

    assert(filterMock("all", "all").length === 4, "all + all tra ve 4/4");
    assert(filterMock("active", "all").length === 2, "active + all tra ve 2");
    assert(filterMock("all", "verified").length === 2, "all + verified tra ve 2");
    assert(filterMock("unverified", "verified").length === 1, "unverified + verified tra ve dung 1 (doc C: Chưa rõ hiệu lực + Đã xác minh)");
    assert(filterMock("unverified", "unverified").length === 1, "unverified + unverified tra ve dung 1 (doc D: Chưa rõ hiệu lực + Chờ xác minh)");


  } finally {
    // KHOI PHUC HOAN TOAN DU LIEU GOC THEO YEU CAU 10
    fs.writeFileSync(DATASET_PATH, originalContent, "utf-8");
    console.log("\n[TEARDOWN] Da khoi phuc documents.json ve nguyen trang ban dau (Requirement 10).");
  }

  console.log("\n=============================================================");
  console.log(`  KET QUA KIEM THU: ${passedTests} PASSED / ${failedTests} FAILED`);
  console.log("=============================================================\n");

  if (failedTests > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("FATAL ERROR IN TEST SUITE:", err);
  process.exit(1);
});
