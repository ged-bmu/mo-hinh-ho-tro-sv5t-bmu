
import { supabase } from "./supabase";

export async function checkSubmissionAccess(yearId?: number) {
  // Kiểm tra người dùng
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      allowed: false,
      message: "Bạn chưa đăng nhập.",
    };
  }

  // Kiểm tra năm học
  if (!yearId) {
    return {
      allowed: false,
      message: "Chưa xác định được năm học.",
    };
  }

  // Kiểm tra năm học có tồn tại không
  const { data: academicYear, error } = await supabase
    .from("academic_years")
    .select("id")
    .eq("id", yearId)
    .maybeSingle();

  if (error || !academicYear) {
    console.error("Lỗi kiểm tra năm học:", error);

    return {
      allowed: false,
      message: "Không tìm thấy năm học này.",
    };
  }

  // Cho phép xem hồ sơ bất kể đã nộp hay đợt xét đã đóng.
  // Quyền chỉnh sửa sẽ được kiểm soát riêng theo submission_open.
  return {
    allowed: true,
    message: "",
  };
}
