
import { NextResponse } from "next/server";
import { google } from "googleapis";
import { requireAdminOrSelf } from "@/lib/auth-admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  try {
    const { fileId, newName } = await request.json();

    if (!fileId || !newName) {
      return NextResponse.json(
        {
          success: false,
          error: "Thiếu fileId hoặc tên mới",
        },
        { status: 400 }
      );
    }

    if (
      typeof newName !== "string" ||
      !newName.trim() ||
      newName.trim().length > 255
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Tên file không hợp lệ",
        },
        { status: 400 }
      );
    }

    // 1. Tìm file minh chứng
    const { data: fileRecord, error: fileError } =
      await supabaseAdmin
        .from("uploaded_files")
        .select(
          "id, user_id, drive_file_id, academic_year_id, folder"
        )
        .eq("drive_file_id", fileId)
        .maybeSingle();

    if (fileError || !fileRecord) {
      return NextResponse.json(
        {
          success: false,
          error: "Không tìm thấy file",
        },
        { status: 404 }
      );
    }

    // 2. Xác thực admin hoặc chủ sở hữu file
    const { error: authError } = await requireAdminOrSelf(
      request,
      fileRecord.user_id
    );

    if (authError) return authError;

    // 3. Chỉ cho phép đổi tên file thuộc hồ sơ SV5T
    if (
      !fileRecord.academic_year_id ||
      !fileRecord.folder
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Không xác định được hồ sơ minh chứng",
        },
        { status: 400 }
      );
    }

    // 4. Kiểm tra đợt xét còn mở
    const { data: academicYear, error: yearError } =
      await supabaseAdmin
        .from("academic_years")
        .select("id, submission_open")
        .eq("id", fileRecord.academic_year_id)
        .maybeSingle();

    if (yearError || !academicYear) {
      return NextResponse.json(
        {
          success: false,
          error: "Không tìm thấy năm học của hồ sơ",
        },
        { status: 404 }
      );
    }

    if (academicYear.submission_open !== true) {
      return NextResponse.json(
        {
          success: false,
          error: "Đợt xét đã đóng. Không thể đổi tên minh chứng.",
        },
        { status: 403 }
      );
    }

    // 5. Kiểm tra cấu hình Google Drive
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

    if (!clientId || !clientSecret || !refreshToken) {
      return NextResponse.json(
        {
          success: false,
          error: "Thiếu cấu hình Google Drive",
        },
        { status: 500 }
      );
    }

    // 6. Kết nối Google Drive
    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      process.env.GOOGLE_REDIRECT_URI
    );

    oauth2Client.setCredentials({
      refresh_token: refreshToken,
    });

    const drive = google.drive({
      version: "v3",
      auth: oauth2Client,
    });

    // 7. Đổi tên file
    const result = await drive.files.update({
      fileId,
      requestBody: {
        name: newName.trim(),
      },
      fields: "id,name,webViewLink,webContentLink",
    });

    return NextResponse.json({
      success: true,
      file: result.data,
    });
  } catch (error) {
    console.error("Google Drive rename error:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Không thể đổi tên file Google Drive",
      },
      { status: 500 }
    );
  }
}
