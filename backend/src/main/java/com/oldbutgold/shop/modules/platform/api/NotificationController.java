package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/notifications")
public class NotificationController {
    private final NotificationService service;

    public NotificationController(NotificationService service) {
        this.service = service;
    }

    @GetMapping
    public NotificationDtos.Page list(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return service.list(Long.parseLong(jwt.getSubject()), page, size);
    }

    @GetMapping("/{id}")
    public NotificationDtos.Item getDetail(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable long id
    ) {
        return service.getDetail(Long.parseLong(jwt.getSubject()), id);
    }

    @GetMapping("/{id}/target")
    public NotificationDtos.TargetResolution resolveTarget(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable long id
    ) {
        return service.resolveTarget(Long.parseLong(jwt.getSubject()), id);
    }

    @PostMapping("/read-all")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void markAllRead(@AuthenticationPrincipal Jwt jwt) {
        service.markAllRead(Long.parseLong(jwt.getSubject()));
    }

    @PostMapping("/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void markRead(@AuthenticationPrincipal Jwt jwt, @PathVariable long id) {
        service.markRead(Long.parseLong(jwt.getSubject()), id);
    }
}
