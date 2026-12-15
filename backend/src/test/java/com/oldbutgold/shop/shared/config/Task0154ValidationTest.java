package com.oldbutgold.shop.shared.config;

import com.oldbutgold.shop.modules.communication.api.ChatDtos;
import com.oldbutgold.shop.modules.identity.api.ProfileDtos;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ConstraintViolation;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/** TASK-0154 #2 (regex SĐT) và #13 (thông báo tiếng Việt cho giá đề nghị). */
class Task0154ValidationTest {
    private final Validator validator = Validation.buildDefaultValidatorFactory().getValidator();

    @Test void phoneRegexRejectsPipeCharacterAndAcceptsMobilePrefixes() {
        assertThat(phoneViolations("0|12345678")).isNotEmpty();
        assertThat(phoneViolations("0123456789")).isNotEmpty();
        assertThat(phoneViolations("0912345678")).isEmpty();
        assertThat(phoneViolations("+84312345678")).isEmpty();
    }

    @Test void fractionalOfferPriceReportsVietnameseMessage() {
        var proposal = new ChatDtos.Proposal(UUID.randomUUID(), new BigDecimal("1.5"), null);
        Set<String> messages = validator.validate(proposal).stream()
                .map(ConstraintViolation::getMessage).collect(Collectors.toSet());
        assertThat(messages).containsExactly("Giá đề nghị phải là số nguyên đồng, tối đa 15 chữ số.");
        var decide = new ChatDtos.Decide(UUID.randomUUID(), ChatDtos.Decision.COUNTER, 0, new BigDecimal("0"), null);
        assertThat(validator.validate(decide)).extracting(ConstraintViolation::getMessage)
                .containsExactly("Giá đề nghị phải từ 1đ trở lên.");
    }

    /** Chỉ kiểm ràng buộc của trường phoneNumber trong yêu cầu cập nhật hồ sơ. */
    private Set<ConstraintViolation<ProfileDtos.UpdateProfileRequest>> phoneViolations(String phone) {
        return validator.validateValue(ProfileDtos.UpdateProfileRequest.class, "phoneNumber", phone);
    }
}
