package com.oldbutgold.shop.shared.persistence;

/**
 * Từ khóa người dùng đưa vào LIKE/ILIKE phải được tìm đúng nghĩa đen (TASK-0154): '%' và '_' là ký tự đại diện,
 * '\' là ký tự thoát mặc định của PostgreSQL. Gọi hàm này trước khi ghép '%'||?||'%'.
 */
public final class SqlLikePatterns {
    private SqlLikePatterns() {}

    /** Thoát '\', '%', '_' bằng '\'. Giữ null để không đổi ngữ nghĩa SQL của nơi gọi. */
    public static String escape(String value) {
        if (value == null) return null;
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
}
