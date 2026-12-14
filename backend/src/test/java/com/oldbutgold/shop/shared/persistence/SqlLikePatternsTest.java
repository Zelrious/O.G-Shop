package com.oldbutgold.shop.shared.persistence;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** TASK-0154 #6: từ khóa chứa %, _ hoặc \ được tìm đúng nghĩa đen. */
class SqlLikePatternsTest {
    @Test void escapesWildcardsAndEscapeCharacter() {
        assertThat(SqlLikePatterns.escape("%")).isEqualTo("\\%");
        assertThat(SqlLikePatterns.escape("_")).isEqualTo("\\_");
        assertThat(SqlLikePatterns.escape("50%_off\\x")).isEqualTo("50\\%\\_off\\\\x");
        assertThat(SqlLikePatterns.escape("đồng hồ cổ")).isEqualTo("đồng hồ cổ");
        assertThat(SqlLikePatterns.escape(null)).isNull();
    }
}
