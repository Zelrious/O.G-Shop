package com.oldbutgold.shop.modules.identity.application;

import org.springframework.security.authentication.BadCredentialsException;

/**
 * Sai email hoặc mật khẩu khi đăng nhập (BR-UC03-01). Tách khỏi lỗi hết phiên để trả thông báo chung,
 * không làm lộ tài khoản có tồn tại hay không.
 */
public class InvalidLoginCredentialsException extends BadCredentialsException {
    public InvalidLoginCredentialsException() {
        super("Invalid credentials");
    }
}
