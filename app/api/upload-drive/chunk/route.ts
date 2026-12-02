
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth-admin";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createHmac, timingSafeEqual } from "crypto";

export const runtime = "nodejs";

function verifyUploadToken(token: string) {
  try {
    const [payloadPart, signaturePart] = token.split(".");

    if (!payloadPart || !signaturePart) return null;

    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!secret) return null;

    const expectedSignature = createHmac("sha256", secret)
      .update(payloadPart)
      .digest("base64url");

    const expectedBuffer = Buffer.from(expectedSignature);
    const actualBuffer = Buffer.from(signaturePart);

    if (
      expectedBuffer.length !== actualBuffer.length ||
      !timingSafeEqual(expectedBuffer, actualBuffer)
    ) {
      return null;
    }

    const payload = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString("utf8")
    );

    if (
      !payload.userId ||
      !payload.yearId ||
      !payload.uploadUrl ||
      !payload.exp ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    // 1. XÁC THỰC USER
    const { user, error: authError } = await requireUser(request);

    if (authError || !user) {
      return authError;
    }

    // 2. KIỂM TRA MÃ PHIÊN UPLOAD DO SERVER CẤP
    const uploadToken = request.headers.get("x-upload-token");

    if (!uploadToken) {
      return NextResponse.json(
        {
          success: false,
          error: "Thiếu mã xác thực phiên upload.",
        },
        { status: 400 }
      );
    }

    const session = verifyUploadToken(uploadToken);

    if (!session || session.userId !== user.id) {
      return NextResponse.json(
        {
          success: false,
          error: "Phiên upload không hợp lệ hoặc đã hết hạn.",
        },
        { status: 403 }
      );
    }

    // 3. KIỂM TRA NĂM HỌC VẪN ĐANG MỞ
    const { data: academicYear, error: yearError } =
      await supabaseAdmin
        .from("academic_years")
        .select("id, submission_open")
        .eq("id", Number(session.yearId))
        .maybeSingle();

    if (yearError || !academicYear) {
      return NextResponse.json(
        {
          success: false,
          error: "Không tìm thấy năm học.",
        },
        { status: 404 }
      );
    }

    if (academicYear.submission_open !== true) {
      return NextResponse.json(
        {
          success: false,
          error: "Đợt xét đã đóng. Không thể tiếp tục tải file lên.",
        },
        { status: 403 }
      );
    }

    // 4. KIỂM TRA UPLOAD URL
    const uploadUrl = request.headers.get("x-upload-url");

    if (!uploadUrl || uploadUrl !== session.uploadUrl) {
      return NextResponse.json(
        {
          success: false,
          error: "Upload URL không hợp lệ.",
        },
        { status: 403 }
      );
    }

    // 5. KIỂM TRA CONTENT RANGE
    const contentRange = request.headers.get("content-range");

    if (!contentRange) {
      return NextResponse.json(
        {
          success: false,
          error: "Thiếu Content-Range",
        },
        { status: 400 }
      );
    }

    // 6. ĐỌC CHUNK
    const body = await request.arrayBuffer();

    if (body.byteLength === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Chunk rỗng",
        },
        { status: 400 }
      );
    }

    // 7. GỬI CHUNK LÊN GOOGLE DRIVE
    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Length": String(body.byteLength),
        "Content-Range": contentRange,
      },
      body,
    });

    const responseText = await response.text();

    if (response.status === 200 || response.status === 201) {
      return NextResponse.json({
        success: true,
        completed: true,
        file: JSON.parse(responseText),
      });
    }

    if (response.status === 308) {
      return NextResponse.json({
        success: true,
        completed: false,
        range: response.headers.get("range"),
      });
    }

    console.error(
      "Google Drive chunk upload error:",
      response.status,
      responseText
    );

    return NextResponse.json(
      {
        success: false,
        error: "Google Drive từ chối chunk upload",
      },
      { status: response.status }
    );
  } catch (error: any) {
    console.error("Chunk upload error:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          "Upload chunk thất bại",
      },
      { status: 500 }
    );
  }
}
