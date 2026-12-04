package com.oldbutgold.shop.modules.commerce.api;

import com.oldbutgold.shop.modules.commerce.api.CartDtos.*;
import com.oldbutgold.shop.modules.commerce.application.CartService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/commerce/cart")
public class CartController {

    private final CartService cartService;

    public CartController(CartService cartService) {
        this.cartService = cartService;
    }

    @GetMapping
    public ResponseEntity<CartResponse> getCart(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok(cartService.getCart(extractUserId(jwt)));
    }

    @PostMapping("/items")
    public ResponseEntity<CartResponse> addItem(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AddCartItemRequest request
    ) {
        return ResponseEntity.ok(cartService.addItem(extractUserId(jwt), request));
    }

    @PutMapping("/items/{productId}")
    public ResponseEntity<CartResponse> updateItemQuantity(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable long productId,
            @Valid @RequestBody UpdateCartItemQuantityRequest request
    ) {
        return ResponseEntity.ok(cartService.updateItemQuantity(extractUserId(jwt), productId, request));
    }

    @DeleteMapping("/items/{productId}")
    public ResponseEntity<CartResponse> removeItem(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable long productId,
            @RequestParam(required = false) String commandKey
    ) {
        return ResponseEntity.ok(cartService.removeItem(extractUserId(jwt), productId, commandKey));
    }

    @DeleteMapping
    public ResponseEntity<CartResponse> clearCart(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String commandKey
    ) {
        return ResponseEntity.ok(cartService.clearCart(extractUserId(jwt), commandKey));
    }

    @PostMapping("/import")
    public ResponseEntity<ImportCartResponse> importLocalCart(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody ImportCartRequest request
    ) {
        return ResponseEntity.ok(cartService.importLocalItems(extractUserId(jwt), request));
    }

    private static long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập để sử dụng giỏ hàng.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}

