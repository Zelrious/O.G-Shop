package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.platform.api.PublicSellerDtos.*;
import com.oldbutgold.shop.modules.platform.application.PublicSellerProfileService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/public/sellers")
public class PublicSellerProfileController {

    private final PublicSellerProfileService service;

    public PublicSellerProfileController(PublicSellerProfileService service) {
        this.service = service;
    }

    public ResponseEntity<?> getPublicProfile(long sellerId) {
        return respond(service.getPublicProfile(sellerId, null));
    }

    @GetMapping("/{sellerId}")
    public ResponseEntity<?> getPublicProfile(
            @PathVariable long sellerId,
            Authentication authentication
    ) {
        return respond(service.getPublicProfile(sellerId, extractViewerId(authentication)));
    }

    public ResponseEntity<?> getPublicProducts(long sellerId, int page, int size, String sort) {
        return respond(service.getPublicProducts(sellerId, page, size, sort, null));
    }

    @GetMapping("/{sellerId}/products")
    public ResponseEntity<?> getPublicProducts(
            @PathVariable long sellerId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "12") int size,
            @RequestParam(defaultValue = "newest") String sort,
            Authentication authentication
    ) {
        return respond(service.getPublicProducts(sellerId, page, size, sort, extractViewerId(authentication)));
    }

    public ResponseEntity<?> getPublicReviews(long sellerId, int page, int size, Integer rating) {
        return respond(service.getPublicReviews(sellerId, page, size, rating, null));
    }

    @GetMapping("/{sellerId}/reviews")
    public ResponseEntity<?> getPublicReviews(
            @PathVariable long sellerId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "10") int size,
            @RequestParam(required = false) Integer rating,
            Authentication authentication
    ) {
        return respond(service.getPublicReviews(sellerId, page, size, rating, extractViewerId(authentication)));
    }

    private static <T> ResponseEntity<?> respond(java.util.Optional<T> bodyOpt) {
        return bodyOpt
                .<ResponseEntity<?>>map(body -> ResponseEntity.ok()
                        .cacheControl(CacheControl.noStore().mustRevalidate())
                        .body(body))
                .orElseGet(PublicSellerProfileController::notFound);
    }

    private static Long extractViewerId(Authentication authentication) {
        if (authentication == null
                || !authentication.isAuthenticated()
                || authentication instanceof AnonymousAuthenticationToken) {
            return null;
        }
        Object principal = authentication.getPrincipal();
        if (principal instanceof Jwt jwt) {
            return extractViewerId(jwt);
        }
        String name = authentication.getName();
        if (name == null || name.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(name);
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static Long extractViewerId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null || jwt.getSubject().isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(jwt.getSubject());
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static ResponseEntity<Map<String, Object>> notFound() {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .cacheControl(CacheControl.noStore())
                .body(Map.of(
                        "code", "SELLER_PROFILE_NOT_FOUND",
                        "message", "Hồ sơ người bán không tồn tại hoặc hiện không khả dụng.",
                        "requestId", UUID.randomUUID().toString(),
                        "fieldErrors", List.of()
                ));
    }
}

