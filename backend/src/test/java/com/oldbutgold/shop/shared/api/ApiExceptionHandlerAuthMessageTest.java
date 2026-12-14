package com.oldbutgold.shop.shared.api;

import com.oldbutgold.shop.modules.identity.application.InvalidLoginCredentialsException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.BadCredentialsException;

import static org.assertj.core.api.Assertions.assertThat;

/** TASK-0154 #1: sai mật khẩu đăng nhập có thông báo chung (BR-UC03-01), khác lỗi hết phiên. */
class ApiExceptionHandlerAuthMessageTest {
    private final ApiExceptionHandler handler = new ApiExceptionHandler();

    @Test void wrongLoginCredentialsUseGenericLoginMessage() {
        var result = handler.invalidLogin(new InvalidLoginCredentialsException(), new MockHttpServletRequest());
        assertThat(result.getStatusCode().value()).isEqualTo(401);
        assertThat(result.getBody().code()).isEqualTo("AUTHENTICATION_FAILED");
        assertThat(result.getBody().message()).isEqualTo("Email hoặc mật khẩu không đúng.");
    }

    @Test void unavailableSessionKeepsSessionMessage() {
        var result = handler.unauthorized(new BadCredentialsException("Session is unavailable"), new MockHttpServletRequest());
        assertThat(result.getStatusCode().value()).isEqualTo(401);
        assertThat(result.getBody().message()).isEqualTo("Phiên đăng nhập không hợp lệ.");
    }
}
