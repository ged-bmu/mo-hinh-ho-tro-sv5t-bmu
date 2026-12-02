"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "../../lib/supabase";
import { authFetch as fetch } from "../../lib/auth-fetch";
import { checkSubmissionAccess } from "../../lib/checkSubmissionAccess";
import Image from "next/image";
import Sidebar from "../components/Sidebar";
import FileItem from "../components/FileItem";
import CriteriaModal from "../components/CriteriaModal";
import BellUserTemp from "../components/BellUserTemp";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ReportEditor from "../components/ReportEditor";
import Spinner from "../components/Spinner";
import EvidenceReportModal from "../components/EvidenceReportModal";


function getPlainText(html: string) {
  const doc = new DOMParser().parseFromString(html || "", "text/html");

  return (doc.body.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildReportWithEvidence(
  originalReport: string,
  evidenceFiles: any[],
  previousFiles: any[] = evidenceFiles
) {
  const normalizeText = (text: string) =>
    text
      .replace(/^\s*\d+\.\s*/, "")
      .replace(/\s+/g, " ")
      .trim();

  const doc = new DOMParser().parseFromString(
    originalReport || "",
    "text/html"
  );

  // Lấy nội dung báo cáo riêng của các file cũ và file mới
  const evidenceContents = [
    ...previousFiles,
    ...evidenceFiles,
  ]
    .map((file) =>
      normalizeText(getPlainText(file.report_content || ""))
    )
    .filter(Boolean);

  // Loại bỏ các đoạn báo cáo riêng đã được ghép vào báo cáo tổng
  doc.body.querySelectorAll("p").forEach((paragraph) => {
    const paragraphText = normalizeText(
      paragraph.textContent || ""
    );

    if (
      evidenceContents.some(
        (content) => content === paragraphText
      )
    ) {
      paragraph.remove();
    }
  });

  // Loại bỏ đoạn chỉ chứa số thứ tự
  doc.body.querySelectorAll("p").forEach((paragraph) => {
    if (/^\s*\d+\.\s*$/.test(paragraph.textContent || "")) {
      paragraph.remove();
    }
  });

  const manualContent = doc.body.innerHTML.trim();

  // Sắp xếp file theo thứ tự hiện tại
  const sortedFiles = [...evidenceFiles].sort(
    (a, b) =>
      (a.sort_order ?? 999999) -
      (b.sort_order ?? 999999)
  );

  // Dựng lại báo cáo riêng từ các file còn tồn tại
  const numberedReports = sortedFiles
    .filter((file) => file.report_content?.trim())
    .map((file, index) => {
      const contentDoc = new DOMParser().parseFromString(
        file.report_content,
        "text/html"
      );

      const content = contentDoc.body.innerHTML
        .replace(/<p\b[^>]*>/gi, "")
        .replace(/<\/p>/gi, "<br>")
        .replace(/(<br>\s*)+$/gi, "")
        .trim();

      const order = index + 2;

      return `<p>${order}. ${content}</p>`;
    });

  return [
    manualContent,
    ...numberedReports,
  ]
    .filter(Boolean)
    .join("\n");
}

function DaoDucPage() {
  const searchParams = useSearchParams();
  const yearId = searchParams.get("year");
  const [files, setFiles] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submissionOpen, setSubmissionOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [dragging, setDragging] = useState(false);
  const [showCriteria,setShowCriteria]=useState(false);
  const [tab, setTab] = useState("proof");
  const [displayNames, setDisplayNames] = useState<  Record<string, string>>({});
  const [report, setReport] = useState("");
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [selectedEvidence, setSelectedEvidence] = useState<any>(null);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const filesRef = useRef<any[]>([]);
  const reportRef = useRef("");
  const deletingRef = useRef<Set<string>>(new Set());
  const deleteQueueRef = useRef<any[]>([]);
  const deleteProcessingRef = useRef(false);
  const deleteBatchFilesRef = useRef<any[]>([]);
  const deleteBatchReportRef = useRef("");
  const [deletingFiles, setDeletingFiles] = useState<string[]>([]);

function sortFilesByName(fileList: any[]) {
  return [...fileList].sort((firstFile, secondFile) =>
    (firstFile.display_name || firstFile.storage_name || "").localeCompare(
      secondFile.display_name || secondFile.storage_name || "",
      "vi",
      { sensitivity: "base", numeric: true }
    )
  );
}
async function loadAcademicYear() {
  const { data, error } = await supabase
    .from("academic_years")
    .select("id, name, submission_open")
    .eq("id", Number(yearId))
    .single();

  if (error) {
    console.error("Lỗi lấy năm học:", error);
    return null;
  }

  setSubmissionOpen(data.submission_open === true);

  return data;
}
useEffect(() => {
  if (!yearId) return;

  checkAccess();
}, [yearId]);
useEffect(() => {
  filesRef.current = files;
}, [files]);

useEffect(() => {
  reportRef.current = report;
}, [report]);

async function checkAccess() {
  const result = await checkSubmissionAccess(Number(yearId));

  if (!result.allowed) {
    alert(result.message);
    window.location.href = "/tieuchi";
    return;
  }

  const academicYear = await loadAcademicYear();

  if (!academicYear) {
    alert("Không xác định được năm học.");
    return;
  }

  await loadFiles(academicYear.name);
}

async function loadFiles(academicYearName?: string) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return;

  setUserId(user.id);

  // Lấy file từ uploaded_files
  const { data: uploadedFiles, error } = await supabase
    .from("uploaded_files")
    .select("id, folder, storage_name, display_name, storage_type, drive_file_id, drive_url, sort_order, report_content")
    .eq("user_id", user.id)
.eq("folder", "dao-duc")
.eq("academic_year_id", Number(yearId))
.order("id", { ascending: false });

  if (error) {
    console.error("LOAD UPLOADED FILES ERROR:", error);
    return;
  }

  if (uploadedFiles) {
    const sortedFiles = [...(uploadedFiles || [])].sort(
  (a, b) =>
    (a.sort_order ?? 999999) -
    (b.sort_order ?? 999999)
);

setFiles(sortedFiles);
filesRef.current = sortedFiles;

    const map: Record<string, string> = {};

    uploadedFiles.forEach((f) => {
      map[f.storage_name] = f.display_name;
    });

    setDisplayNames(map);
  }

  // ================================
  // Lấy báo cáo
  // ================================
const { data: reportData } = await supabase
  .from("reports")
  .select("content")
  .eq("user_id", user.id)
  .eq("criteria", "dao-duc")
  .eq("academic_year_id", Number(yearId))
  .maybeSingle();

const mainReport = reportData?.content?.trim()
  ? reportData.content
  : `
<p style="margin: 0;">1. Không vi phạm pháp luật của Nhà nước, nội quy, quy chế của nhà trường; không bị xử lý kỷ luật trong năm học.
 Tham gia đầy đủ các buổi sinh hoạt chính trị, sinh hoạt công dân.</p>
`;

setReport(mainReport);
reportRef.current = mainReport;
}
async function syncEvidenceReports(
  nextFiles: any[],
  previousFiles: any[] = files
) {
  const mergedReport = buildReportWithEvidence(
    report,
    nextFiles,
    previousFiles
  );

  const { error } = await supabase
    .from("reports")
    .upsert(
      {
        user_id: userId,
        criteria: "dao-duc",
        academic_year_id: Number(yearId),
        content: mergedReport,
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: "user_id,criteria,academic_year_id",
      }
    );

  if (error) {
    throw new Error(
      "Không thể đồng bộ báo cáo minh chứng: " + error.message
    );
  }

  setLastSaved(new Date());
}
// Lưu đồng thời tên file và báo cáo minh chứng
const saveEvidenceChanges = async (
  file: any,
  inputName: string,
  content: string,
  selectedItemIds?: number[]
) => {
   if (!submissionOpen) {
    throw new Error("Đợt xét đã đóng. Hồ sơ hiện chỉ được xem.");
  }
  const trimmedName = inputName.trim();

  if (!trimmedName) {
    throw new Error("Tên file không được để trống.");
  }

  try {
    // ==========================================
    // NHÁNH 1: FILE MỚI - CHƯA UPLOAD
    // ==========================================
    if (file.storage_type === "pending") {
      const pendingFile: File | null =
        file.file instanceof File
          ? file.file
          : pendingUploadFile;

      if (!pendingFile) {
        throw new Error("Không tìm thấy file đang chờ tải lên.");
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Bạn chưa đăng nhập.");

      // Lấy thông tin sinh viên
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("ho_ten, mssv, lop")
        .eq("id", user.id)
        .single();

      if (profileError) throw profileError;

      // 1. Khởi tạo upload Google Drive
      const initResponse = await fetch("/api/upload-drive/init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileName: pendingFile.name,
          fileSize: pendingFile.size,
          mimeType: pendingFile.type || "application/octet-stream",
          mssv: profile?.mssv,
          ho_ten: profile?.ho_ten,
          criteria: "dao-duc",
          academic_year_id: Number(yearId),
        }),
      });

      const initResult = await initResponse.json();

     if (
          !initResponse.ok ||
          !initResult.uploadUrl ||
          !initResult.uploadToken
        ) {
          throw new Error(
            initResult.error || "Không thể khởi tạo tải file."
          );
        }

      // 2. Upload file theo chunk 16 MiB
      const CHUNK_SIZE = 16 * 1024 * 1024;
      let start = 0;
      let chunkResult: any = null;

      while (start < pendingFile.size) {
        const end = Math.min(start + CHUNK_SIZE, pendingFile.size);
        const chunk = pendingFile.slice(start, end);

        const chunkResponse = await fetch("/api/upload-drive/chunk", {
          method: "POST",
          headers: {
            "Content-Type":
              pendingFile.type || "application/octet-stream",
            "Content-Length": String(chunk.size),
            "Content-Range": `bytes ${start}-${end - 1}/${pendingFile.size}`,
            "X-Upload-Url": initResult.uploadUrl,
            "X-Upload-Token": initResult.uploadToken,
          },
          body: chunk,
        });

        chunkResult = await chunkResponse.json();

        if (!chunkResponse.ok) {
          throw new Error(
            chunkResult.error || "Lỗi tải chunk lên Google Drive."
          );
        }

        start = end;

        if (chunkResult.completed) {
          break;
        }
      }

      if (!chunkResult?.completed || !chunkResult.file) {
        throw new Error("Google Drive chưa hoàn tất tải file.");
      }

      const driveFile = chunkResult.file;

      // 3. Ghi thông tin file vào uploaded_files
      const { data: insertedFile, error: insertFileError } =
        await supabase
          .from("uploaded_files")
          .insert({
            user_id: user.id,
            folder: "dao-duc",
            storage_name: driveFile.name || pendingFile.name,
            display_name: trimmedName,
            storage_type: "google_drive",
            drive_file_id: driveFile.id,
            drive_url: driveFile.webViewLink || null,
            sort_order: file.sort_order,
            report_content: content,
            academic_year_id: Number(yearId),
          })
          .select()
          .single();

      if (insertFileError) {
        throw new Error(
          "Upload thành công nhưng không thể lưu dữ liệu file: " +
            insertFileError.message
        );
      }

      // 4. Ghi nội dung đáp ứng tiêu chuẩn
      const validSelectedIds = (selectedItemIds || []).filter(
        (itemId) =>
          Number.isFinite(itemId) &&
          itemId > 0
      );

      if (validSelectedIds.length === 0) {
        throw new Error("Chưa chọn nội dung đáp ứng tiêu chuẩn.");
      }

      const criterionRows = validSelectedIds.map((itemId) => ({
        user_id: user.id,
        storage_name: insertedFile.storage_name,
        criterion_item_id: itemId,
      }));

      const { error: criterionError } = await supabase
        .from("sv5t_evidence_criteria")
        .insert(criterionRows);

      if (criterionError) {
        throw new Error(
          "File đã được lưu nhưng chưa lưu nội dung đáp ứng: " +
            criterionError.message
        );
      }

      // 5. Cập nhật danh sách file trên giao diện
      const nextFiles = [...files, insertedFile].sort(
        (a, b) =>
          (a.sort_order ?? 999999) -
          (b.sort_order ?? 999999)
      );

      setFiles(nextFiles);
      filesRef.current = nextFiles;

      setDisplayNames((prev) => ({
        ...prev,
        [insertedFile.storage_name]: insertedFile.display_name,
      }));

      // 6. Đồng bộ báo cáo
      await syncEvidenceReports(nextFiles, files);

      setReport(
        buildReportWithEvidence(report, nextFiles, files)
      );

      reportRef.current = buildReportWithEvidence(
        report,
        nextFiles,
        files
      );

      // 7. Ghi nhật ký
      await supabase.from("activity_logs").insert({
        user_id: user.id,
        ho_ten: profile?.ho_ten,
        lop: profile?.lop,
        action_type: "upload",
        target_folder: "dao-duc",
        target_file: trimmedName,
      });

      // 8. Hoàn tất
      setPendingUploadFile(null);
      setSelectedEvidence(null);

      return;
    }

    // ==========================================
    // NHÁNH 2: FILE CŨ - GIỮ NGUYÊN CƠ CHẾ
    // ==========================================

    const { data: fileRecord, error: findError } =
      await supabase
        .from("uploaded_files")
        .select("id, storage_name, display_name, drive_file_id")
        .eq("id", file.id)
        .eq("user_id", userId)
        .eq("folder", "dao-duc")
        .eq("academic_year_id", Number(yearId))
        .single();

    if (findError || !fileRecord) {
      throw new Error("Không tìm thấy file minh chứng.");
    }

    const oldName =
      fileRecord.display_name || fileRecord.storage_name;

    const ext = oldName.includes(".")
      ? oldName.slice(oldName.lastIndexOf("."))
      : "";

    let newName = trimmedName;

    if (ext && !newName.toLowerCase().endsWith(ext.toLowerCase())) {
      newName = newName.replace(/\.[^/.]+$/, "") + ext;
    }

    const nameChanged = newName !== oldName;

    if (nameChanged && fileRecord.drive_file_id) {
      const response = await fetch("/api/rename-drive", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileId: fileRecord.drive_file_id,
          newName,
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "Không thể đổi tên file trên Google Drive."
        );
      }
    }

    const { error: updateError } = await supabase
      .from("uploaded_files")
      .update({
        display_name: newName,
        report_content: content,
      })
      .eq("id", fileRecord.id)
      .eq("user_id", userId)
      .eq("academic_year_id", Number(yearId));

    if (updateError) {
      throw new Error(
        "Không thể lưu thay đổi: " + updateError.message
      );
    }

    const nextFiles = files.map((item) =>
      item.id === fileRecord.id
        ? {
            ...item,
            display_name: newName,
            report_content: content,
          }
        : item
    );

    setFiles(nextFiles);

    await syncEvidenceReports(nextFiles, files);

    setReport(
      buildReportWithEvidence(report, nextFiles, files)
    );

    setDisplayNames((prev) => ({
      ...prev,
      [fileRecord.storage_name]: newName,
    }));

    if (nameChanged) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("ho_ten, lop")
        .eq("id", userId)
        .single();

      await supabase.from("activity_logs").insert({
        user_id: userId,
        ho_ten: profile?.ho_ten,
        lop: profile?.lop,
        action_type: "rename",
        target_folder: "dao-duc",
        target_file: newName,
      });
    }

    setSelectedEvidence(null);
  } catch (error) {
    console.error("Save evidence changes error:", error);
    throw error;
  }
};

// Đổi thứ tự minh chứng
const moveEvidence = async (
  fileId: string,
  direction: "up" | "down"
) => {
    if (!submissionOpen) {
    alert("Đợt xét đã đóng. Bạn chỉ có thể xem hồ sơ.");
    return;
  }
  const currentFiles = [...files].sort(
    (a, b) =>
      (a.sort_order ?? 999999) -
      (b.sort_order ?? 999999)
  );

  const index = currentFiles.findIndex(
    (file) => file.id === fileId
  );

  if (index < 0) return;

  const targetIndex =
    direction === "up" ? index - 1 : index + 1;

  if (
    targetIndex < 0 ||
    targetIndex >= currentFiles.length
  ) {
    return;
  }

  const first = currentFiles[index];
  const second = currentFiles[targetIndex];

  const firstOrder = index + 1;
  const secondOrder = targetIndex + 1;

  const { error: error1 } = await supabase
    .from("uploaded_files")
    .update({ sort_order: secondOrder })
    .eq("id", first.id)
    .eq("user_id", userId);

  if (error1) {
    alert("Không thể đổi thứ tự: " + error1.message);
    return;
  }

  const { error: error2 } = await supabase
    .from("uploaded_files")
    .update({ sort_order: firstOrder })
    .eq("id", second.id)
    .eq("user_id", userId);

  if (error2) {
    alert("Không thể đổi thứ tự: " + error2.message);
    await loadFiles();
    return;
  }

  const nextFiles = [...currentFiles];

  [nextFiles[index], nextFiles[targetIndex]] = [
    nextFiles[targetIndex],
    nextFiles[index],
  ];

  const normalizedFiles = nextFiles.map(
    (file, position) => ({
      ...file,
      sort_order: position + 1,
    })
  );

setFiles(normalizedFiles);

try {
  await syncEvidenceReports(normalizedFiles, files);

  setReport(
    buildReportWithEvidence(report, normalizedFiles, files)
  );
} catch (error) {
    alert(
      error instanceof Error
        ? error.message
        : "Không thể cập nhật báo cáo."
    );
  }
};

async function uploadFile(file: File) {
    if (!submissionOpen) {
    alert("Đợt xét đã đóng. Bạn chỉ có thể xem hồ sơ.");
    return;
  }
  const MAX_FILE_SIZE = 25 * 1024 * 1024;

  if (file.size <= 0) {
    alert("File không hợp lệ");
    return;
  }

  if (file.size > MAX_FILE_SIZE) {
    alert("File không được vượt quá 25 MB");
    return;
  }

  // Giữ file trong bộ nhớ, chưa upload
  const pendingFile = {
  id: `pending-${Date.now()}`,
  name: file.name,
  display_name: file.name,
  storage_name: file.name,
  folder: "dao-duc",
  storage_type: "pending",
    report_content: "",
    sort_order:
      files.length > 0
        ? Math.max(...files.map((item) => item.sort_order ?? 0)) + 1
        : 1,
    file,
  };

  setPendingUploadFile(file);
  setSelectedEvidence(pendingFile);
}

async function handleUpload(
  event: React.ChangeEvent<HTMLInputElement>
) {
  const file = event.target.files?.[0];

  if (!file) return;

  await uploadFile(file);

  // Cho phép chọn lại cùng một file
  event.target.value = "";
}

async function deleteFile(storageName: string) {
    if (!submissionOpen) {
    alert("Đợt xét đã đóng. Bạn chỉ có thể xem hồ sơ.");
    return;
  }
  if (deletingRef.current.has(storageName)) return;

  const currentFiles = [...filesRef.current];
  const targetFile = currentFiles.find(
    (file) => file.storage_name === storageName
  );

  if (!targetFile) return;

  deletingRef.current.add(storageName);
  setDeletingFiles((prev) => [...prev, storageName]);

  try {
    const response = await fetch("/api/queue-delete-file", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        storageName,
        folder: "dao-duc",
        academicYearId: Number(yearId),
      }),
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.error || "Không thể gửi yêu cầu xóa."
      );
    }

    // Ẩn file khỏi giao diện sau khi đưa vào hàng đợi thành công
    const optimisticFiles = currentFiles.filter(
      (file) => file.storage_name !== storageName
    );

    setFiles(optimisticFiles);
    filesRef.current = optimisticFiles;

    alert("Đã đưa file vào hàng đợi xóa. Hệ thống sẽ xử lý tự động.");

  } catch (error) {
    console.error("Queue delete error:", error);

    alert(
      error instanceof Error
        ? error.message
        : "Không thể gửi yêu cầu xóa file."
    );

  } finally {
    deletingRef.current.delete(storageName);
    setDeletingFiles((prev) =>
      prev.filter((item) => item !== storageName)
    );
  }
}

  return (
  <div
    style={{
      minHeight: "100vh",
      display: "flex",
      flexDirection: "column",
    }}
  > 
<Header
  tab={tab}
  setTab={setTab}
  openCriteria={() => setShowCriteria(true)}
  openProfile={() => setShowProfile(true)}
/>

    <div
      style={{
        display: "flex",
        flex: 1,
      }}
    >
  
      <Sidebar />

      <main
        style={{
          flex: 1,
          minHeight: "100vh",
          background: "#f5f7fb",
          padding: "30px",
        }}
      >
        <div style={{ maxWidth: "900px", margin: "0 auto" }}>
          <button
            type="button"
            onClick={() => (window.location.href = "/tieuchi")}
            style={{
              display: "inline-block",
              marginRight: "12px",
              marginBottom: "20px",
              padding: "8px 12px",
              border: "1px solid #d1d5db",
              borderRadius: "8px",
              background: "#e5e7eb",
              color: "#111827",
              cursor: "pointer",
            }}
          >
            ← Quay lại
          </button>

          <h1
            style={{
              display: "inline-block",
              fontSize: "32px",
              marginBottom: "20px",
            }}
          >
             <Image src="/icondaoduc.png" width={32} height={32} alt="Đạo đức tốt" style={{ display: "inline-block", verticalAlign: "middle", marginRight: 6 }} /> Đạo đức tốt
          </h1>
<div
  style={{
    background: "white",
    padding: "10px",
    borderRadius: "16px",
    marginBottom: "10px",
    boxShadow: "0 2px 10px rgba(0,0,0,0.08)",
  }}
>
  <h3 style={{ marginTop: 0 }}>Báo cáo Tiêu chí Đạo đức tốt</h3>
 {lastSaved && (
    <span
      style={{
        fontSize: "12px",
        color: "#6e6c6c",
      }}
    >
      Cập nhật:{" "}
{lastSaved.toLocaleString("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})}
    </span>
  )}
<ReportEditor
  key={`dao-duc-${yearId}`}
  value={report}
  onChange={setReport}
  editable={false}
/>

<div
  style={{
    display: "flex",
    justifyContent: "flex-end",
    gap: "8px",
    marginTop: "16px",
  }}
>

</div>
</div>
          <div
            style={{
              background: "white",
              padding: "20px",
              borderRadius: "16px",
              marginBottom: "20px",
              boxShadow: "0 2px 10px rgba(0,0,0,0.08)",
            }}
          >
  {submissionOpen && (
          <div
  onDragOver={(e) => {
    e.preventDefault();
    setDragging(true);
  }}
  onDragLeave={() => {
    setDragging(false);
  }}
  onDrop={(e) => {
    e.preventDefault();
    setDragging(false);

    const file = e.dataTransfer.files?.[0];

  if (file) {
  uploadFile(file);
}

  }}
  style={{
    border: dragging
      ? "3px solid #2563eb"
      : "2px dashed #94a3b8",
    borderRadius: "16px",
    padding: "16px",
    textAlign: "center",
    background: dragging
      ? "#eff6ff"
      : "#f8fafc",
    transition: "0.2s",
  }}
>
  <label
    style={{
      cursor: "pointer",
      display: "block",
    }}
  >
 {uploading ? (
  <div
    style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "12px",
    }}
  >
    <Spinner size={32} />
  </div>
) : (
  <>
    <div
      style={{
        fontSize: "42px",
        marginBottom: "10px",
      }}
    >
      📤
    </div>

    <div
      style={{
        fontSize: "18px",
        fontWeight: "600",
      }}
    >
      Kéo thả file vào đây
    </div>

    <div
      style={{
        marginTop: "8px",
        color: "#64748b",
      }}
    >
      hoặc bấm để chọn file
    </div>
  </>
)}

    <input
      type="file"
      onChange={handleUpload}
      style={{
        display: "none",
      }}
    />
  </label>
</div>
)}
          </div>

          <h3>Danh sách minh chứng</h3>

          {files.length === 0 && (
            <div
              style={{
                background: "white",
                padding: "20px",
                borderRadius: "12px",
                marginTop: "12px",
              }}
            >
              Chưa có minh chứng nào.
            </div>
          )}

{files
  .filter((file) => !deletingFiles.includes(file.storage_name))
  .map((file, index) => {
  const fileUrl =
    file.storage_type === "google_drive"
      ? `/api/view-drive?fileId=${encodeURIComponent(
          file.drive_file_id
        )}`
      : supabase.storage
          .from("Ho so SV5T")
          .getPublicUrl(
            `${userId}/dao-duc/${file.storage_name}`
          ).data.publicUrl;

  return (
<FileItem
  key={file.id}
  canEdit={submissionOpen}
  file={{
    ...file,
    name: file.display_name || file.storage_name,
    storage_name: file.storage_name,
    display_name: file.display_name || file.storage_name,
  }}
  url={fileUrl}
  onDelete={() => deleteFile(file.storage_name)}
  onRename={(file) =>
  setSelectedEvidence({
    ...file,
    folder: "dao-duc",
  })
}
  orderNumber={index + 2}
isFirst={index === 0}
  onMoveUp={() => moveEvidence(file.id, "up")}
  onMoveDown={() => moveEvidence(file.id, "down")}
/>
  );
})}
        </div>
      </main>
    </div>
     {showCriteria && (
      <CriteriaModal
        onClose={() => setShowCriteria(false)}
      />
    )}
    <Footer />
    {selectedEvidence && (
  <EvidenceReportModal
    file={selectedEvidence}
    url={
      selectedEvidence.storage_type === "google_drive"
        ? `/api/view-drive?fileId=${encodeURIComponent(selectedEvidence.drive_file_id)}`
        : supabase.storage
            .from("Ho so SV5T")
            .getPublicUrl(
              `${userId}/dao-duc/${selectedEvidence.storage_name}`
            ).data.publicUrl
    }
    orderNumber={
  selectedEvidence.storage_type === "pending"
    ? (selectedEvidence.sort_order ?? files.length + 1) + 1
    : files.findIndex(
        (item) => item.id === selectedEvidence.id
      ) + 2
}
    reportContent={selectedEvidence.report_content || ""}
    onSave={(newName, content, selectedItemIds) =>
  saveEvidenceChanges(
    selectedEvidence,
    newName,
    content,
    selectedItemIds
  )
}
    onClose={() => {
  setSelectedEvidence(null);
  setPendingUploadFile(null);
}}
  />
)}
    </div>
  );
}
export default function DaoDucPageWrapper() {
  return (
    <Suspense fallback={null}>
      <DaoDucPage />
    </Suspense>
  );
}