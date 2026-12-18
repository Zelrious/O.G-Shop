package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.NotificationRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Set;

@Service
public class NotificationService implements PlatformNotificationFacade {
    private static final String STATUS_ALLOWED = "ALLOWED";
    private static final String STATUS_NOT_FOUND = "NOT_FOUND";
    private static final String STATUS_FORBIDDEN = "FORBIDDEN";
    private static final String STATUS_UNSUPPORTED = "UNSUPPORTED";
    private static final String STATUS_MISSING_REFERENCE = "MISSING_REFERENCE";
    private static final String STATUS_REQUIRES_EKYC = "REQUIRES_EKYC";

    private final NotificationRepository repository;
    private final NegotiatedCheckoutFacade negotiatedCheckoutFacade;

    public NotificationService(NotificationRepository repository) {
        this(repository, null);
    }

    @Autowired
    public NotificationService(
            NotificationRepository repository,
            @Autowired(required = false) @Lazy NegotiatedCheckoutFacade negotiatedCheckoutFacade
    ) {
        this.repository = repository;
        this.negotiatedCheckoutFacade = negotiatedCheckoutFacade;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueue(String eventKey, long referenceId, List<Notice> notices) {
        repository.enqueue(eventKey, referenceId, notices);
    }

    @Transactional
    public int dispatchBatch() {
        return repository.dispatchBatch();
    }

    @Transactional(readOnly = true)
    public NotificationDtos.Page list(long userId, int page, int size) {
        int p = Math.max(0, page);
        int s = Math.min(50, Math.max(1, size));
        return new NotificationDtos.Page(
                repository.list(userId, p, s),
                p,
                s,
                repository.count(userId, false),
                repository.count(userId, true)
        );
    }

    @Transactional(readOnly = true)
    public NotificationDtos.Item getDetail(long userId, long notificationId) {
        return repository.findByIdForUser(userId, notificationId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy thông báo."));
    }

    @Transactional
    public void markRead(long userId, long id) {
        if (!repository.markRead(userId, id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy thông báo.");
        }
    }

    @Transactional
    public void markAllRead(long userId) {
        repository.markAllRead(userId);
    }

    /**
     * UC60 read-only destination validation: verifies ownership, role/eKYC prerequisites,
     * and target existence without mutating any business state.
     */
    @Transactional(readOnly = true)
    public NotificationDtos.TargetResolution resolveTarget(long userId, long notificationId) {
        NotificationDtos.Item item = repository.findByIdForUser(userId, notificationId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy thông báo."));

        Set<String> roles = repository.findUserRoles(userId);
        String fallbackPath = notificationsHomePath(roles);
        String destination = normalize(item.destination());
        String type = normalize(item.type());

        if (destination == null) {
            return resolveLegacyWithoutDestination(item, roles, fallbackPath, type);
        }

        return switch (destination) {
            case "KTV_CHAT_MODERATION" -> resolveKtvChatModeration(item, roles, fallbackPath);
            case "KTV_ESCROW" -> resolveKtvEscrow(item, roles, fallbackPath);
            case "PRODUCT_DETAIL" -> resolveProductDetail(item, userId, roles, fallbackPath);
            case "MARKETPLACE" -> allowed(item, "MARKETPLACE", "NONE", null, "/marketplace", fallbackPath);
            case "CART_ITEM" -> resolveCartItem(item, userId, roles, fallbackPath);
            case "ADMIN_BROADCAST" -> allowed(
                    item,
                    "ADMIN_BROADCAST",
                    "BROADCAST",
                    null,
                    fallbackPath + "?notificationId=" + item.id(),
                    fallbackPath
            );
            case "SELLER_LISTING" -> resolveSellerListing(item, userId, roles, fallbackPath);
            case "KTV_MODERATION" -> resolveKtvModeration(item, roles, fallbackPath);
            case "ORDER_DETAIL" -> resolveOrderDetail(item, userId, roles, fallbackPath, type);
            case "ADMIN_SYSTEM_FEES" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "FEE_POLICY",
                    item.policyId(),
                    roles.contains("ADMIN"),
                    "/admin/system-fees",
                    fallbackPath,
                    "Bạn không có quyền quản trị để mở cấu hình phí nền tảng."
            );
            case "KTV_DISPUTES" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "CASE",
                    item.caseId(),
                    roles.contains("KTV"),
                    "/ktv/disputes",
                    fallbackPath,
                    "Bạn không có quyền KTV để mở hàng chờ khiếu nại đơn hàng."
            );
            case "KTV_COMPLAINTS" -> resolveKtvComplaints(item, roles, fallbackPath);
            case "ADMIN_ESCALATED_CASES" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "CASE",
                    item.caseId(),
                    roles.contains("ADMIN"),
                    "/admin/escalated-cases",
                    fallbackPath,
                    "Bạn không có quyền quản trị để mở hồ sơ leo thang."
            );
            case "SYSTEM_COMPLAINTS" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "CASE",
                    item.caseId(),
                    isCustomer(roles),
                    "/system-complaints",
                    fallbackPath,
                    "Tài khoản hiện tại không hỗ trợ mở mục phản ánh sự cố hệ thống."
            );
            case "CONVERSATION" -> resolveConversation(item, userId, roles, fallbackPath);
            case "VOUCHER_WALLET" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "VOUCHER",
                    item.voucherId(),
                    isCustomerOnly(roles),
                    "/vouchers",
                    fallbackPath,
                    "Tài khoản hiện tại không có ví voucher khách hàng."
            );
            case "ADMIN_VOUCHERS" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "VOUCHER",
                    item.voucherId(),
                    roles.contains("ADMIN"),
                    "/admin/vouchers",
                    fallbackPath,
                    "Bạn không có quyền quản trị để mở quản lý voucher."
            );
            case "KTV_VOUCHERS" -> resolveRoleOnlyTarget(
                    item,
                    destination,
                    "VOUCHER",
                    item.voucherId(),
                    roles.contains("KTV"),
                    "/ktv/vouchers",
                    fallbackPath,
                    "Bạn không có quyền KTV để mở màn hình voucher KTV."
            );
            case "ACCOUNT_SELF" -> resolveAccountSelf(item, roles, fallbackPath, type);
            case "KTV_ACCOUNT" -> resolveKtvAccount(item, roles, fallbackPath, type);
            default -> blocked(
                    item,
                    STATUS_UNSUPPORTED,
                    destination,
                    item.referenceType(),
                    item.referenceId(),
                    fallbackPath,
                    null,
                    "Thông báo này chưa có màn hình đích phù hợp. Bạn có thể xem lại trong danh sách thông báo."
            );
        };
    }

    private NotificationDtos.TargetResolution resolveKtvChatModeration(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!roles.contains("KTV")) {
            return blocked(item, STATUS_FORBIDDEN, "KTV_CHAT_MODERATION", "CHAT_REPORT", item.reportId(),
                    fallbackPath, null, "Bạn không có quyền KTV để mở hồ sơ kiểm duyệt tin nhắn này.");
        }
        if (item.reportId() == null || item.reportId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "KTV_CHAT_MODERATION", "CHAT_REPORT", null,
                    fallbackPath, null, "Thông báo thiếu mã hồ sơ kiểm duyệt tin nhắn nên không thể mở trực tiếp.");
        }
        if (!repository.chatReportExists(item.reportId())) {
            return blocked(item, STATUS_NOT_FOUND, "KTV_CHAT_MODERATION", "CHAT_REPORT", item.reportId(),
                    fallbackPath, null, "Hồ sơ kiểm duyệt tin nhắn không còn tồn tại hoặc đã bị gỡ.");
        }
        return allowed(
                item,
                "KTV_CHAT_MODERATION",
                "CHAT_REPORT",
                item.reportId(),
                "/ktv/chat-moderation?reportId=" + item.reportId(),
                fallbackPath
        );
    }

    private NotificationDtos.TargetResolution resolveKtvEscrow(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!roles.contains("KTV")) {
            return blocked(item, STATUS_FORBIDDEN, "KTV_ESCROW", "ORDER", item.orderId(),
                    fallbackPath, null, "Màn hình giám sát tiền giữ chỉ dành cho Kiểm Tra Viên (KTV).");
        }
        if (item.orderId() == null || item.orderId() <= 0) {
            return allowed(item, "KTV_ESCROW", "ESCROW", null, "/ktv/escrow", fallbackPath);
        }
        if (repository.findOrderAccessInfo(item.orderId()).isEmpty()) {
            return blocked(item, STATUS_NOT_FOUND, "KTV_ESCROW", "ORDER", item.orderId(),
                    fallbackPath, null, "Đơn hàng trong thông báo tiền giữ không còn tồn tại.");
        }
        return allowed(
                item,
                "KTV_ESCROW",
                "ORDER",
                item.orderId(),
                "/ktv/escrow/orders/" + item.orderId(),
                fallbackPath
        );
    }

    private NotificationDtos.TargetResolution resolveProductDetail(
            NotificationDtos.Item item,
            long userId,
            Set<String> roles,
            String fallbackPath
    ) {
        if ("CART_ADD_UNAVAILABLE".equals(item.type())) {
            var resolved = resolveProductDetailAccess(item, userId, roles, "/marketplace");
            if (!STATUS_ALLOWED.equals(resolved.status())) {
                return blocked(item, resolved.status(), "PRODUCT_DETAIL", "PRODUCT", item.productId(),
                        "/marketplace", "/marketplace", "Mặt hàng hiện không còn công khai hoặc bạn không còn quyền xem. Bạn có thể tìm mặt hàng khác.");
            }
            if (!repository.isPublicProduct(item.productId())) {
                return blocked(item, STATUS_NOT_FOUND, "PRODUCT_DETAIL", "PRODUCT", item.productId(),
                        "/marketplace", "/marketplace", "Mặt hàng hiện chưa mở bán. Bạn có thể tìm mặt hàng khác.");
            }
            return resolved;
        }
        return resolveProductDetailAccess(item, userId, roles, fallbackPath);
    }

    private NotificationDtos.TargetResolution resolveProductDetailAccess(
            NotificationDtos.Item item, long userId, Set<String> roles, String fallbackPath
    ) {
        if (item.productId() == null || item.productId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "PRODUCT_DETAIL", "PRODUCT", null,
                    fallbackPath, null, "Thông báo thiếu mã tin sản phẩm nên không thể mở.");
        }
        var infoOpt = repository.findProductAccessInfo(item.productId());
        if (infoOpt.isEmpty() || infoOpt.get().deleted() || !"ACTIVE".equalsIgnoreCase(infoOpt.get().status())) {
            return blocked(item, STATUS_NOT_FOUND, "PRODUCT_DETAIL", "PRODUCT", item.productId(),
                    fallbackPath, null, "Tin sản phẩm không còn tồn tại, đã bị ẩn hoặc đã bị gỡ.");
        }
        var info = infoOpt.get();
        if (info.sellerId() != userId && negotiatedCheckoutFacade != null) {
            try {
                Set<Long> blockedSellers = negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(userId);
                if (blockedSellers == null || blockedSellers.contains(info.sellerId())) {
                    return blocked(item, STATUS_NOT_FOUND, "PRODUCT_DETAIL", "PRODUCT", item.productId(),
                            fallbackPath, null, "Tin sản phẩm hiện không khả dụng để xem.");
                }
            } catch (RuntimeException ex) {
                return blocked(item, STATUS_NOT_FOUND, "PRODUCT_DETAIL", "PRODUCT", item.productId(),
                        fallbackPath, null, "Chưa thể kiểm tra phạm vi hiển thị của tin sản phẩm lúc này.");
            }
        }
        return allowed(item, "PRODUCT_DETAIL", "PRODUCT", item.productId(), "/products/" + item.productId(), fallbackPath);
    }

    private NotificationDtos.TargetResolution resolveCartItem(
            NotificationDtos.Item item,
            long userId,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!isCustomer(roles)) {
            return blocked(item, STATUS_FORBIDDEN, "CART_ITEM", "PRODUCT", item.productId(),
                    fallbackPath, null, "Tài khoản hiện tại không hỗ trợ giỏ hàng mua sắm.");
        }
        if (item.productId() == null || item.productId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "CART_ITEM", "PRODUCT", null,
                    "/cart", "/cart", "Thông báo thiếu mã sản phẩm. Bạn có thể quay lại giỏ hàng để kiểm tra.");
        }
        var infoOpt = repository.findProductAccessInfo(item.productId());
        if (infoOpt.isEmpty() || infoOpt.get().deleted() || !"ACTIVE".equalsIgnoreCase(infoOpt.get().status())) {
            return blocked(item, STATUS_NOT_FOUND, "CART_ITEM", "PRODUCT", item.productId(),
                    "/cart", "/cart",
                    "Tin sản phẩm đã bị ẩn, gỡ hoặc không còn mở bán. Bạn có thể quay lại giỏ hàng để xem lại hoặc gỡ món này.");
        }
        var info = infoOpt.get();
        if (info.sellerId() != userId && negotiatedCheckoutFacade != null) {
            try {
                Set<Long> blockedSellers = negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(userId);
                if (blockedSellers == null || blockedSellers.contains(info.sellerId())) {
                    return blocked(item, STATUS_NOT_FOUND, "CART_ITEM", "PRODUCT", item.productId(),
                            "/cart", "/cart",
                            "Sản phẩm không còn khả dụng để xem hoặc mua do hạn chế chặn giữa hai tài khoản. Bạn có thể quay lại giỏ hàng để gỡ món này.");
                }
            } catch (RuntimeException ex) {
                return blocked(item, STATUS_NOT_FOUND, "CART_ITEM", "PRODUCT", item.productId(),
                        "/cart", "/cart",
                        "Chưa thể kiểm tra quyền xem tin sản phẩm lúc này. Bạn có thể quay lại giỏ hàng.");
            }
        }
        return allowed(item, "CART_ITEM", "PRODUCT", item.productId(), "/cart?highlightProductId=" + item.productId(), "/cart");
    }

    private NotificationDtos.TargetResolution resolveSellerListing(
            NotificationDtos.Item item,
            long userId,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!repository.isSellerActive(userId)) {
            if (roles.contains("BUYER") && !roles.contains("KTV") && !roles.contains("ADMIN")) {
                return blocked(
                        item,
                        STATUS_REQUIRES_EKYC,
                        "SELLER_LISTING",
                        "PRODUCT",
                        item.productId(),
                        fallbackPath,
                        "/seller-verification?resumeNotificationId=" + item.id(),
                        "Bạn cần hoàn tất xác minh danh tính (eKYC) và có quyền Người bán đang hoạt động để mở quản lý tin đăng và phí đăng."
                );
            }
            return blocked(item, STATUS_FORBIDDEN, "SELLER_LISTING", "PRODUCT", item.productId(),
                    fallbackPath, null, "Bạn không có quyền Người bán để mở tin đăng này.");
        }
        if (item.productId() == null || item.productId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "SELLER_LISTING", "PRODUCT", null,
                    fallbackPath, null, "Thông báo tin đăng thiếu mã sản phẩm nên không thể mở.");
        }
        var infoOpt = repository.findProductAccessInfo(item.productId());
        if (infoOpt.isEmpty() || infoOpt.get().deleted()) {
            return blocked(item, STATUS_NOT_FOUND, "SELLER_LISTING", "PRODUCT", item.productId(),
                    fallbackPath, null, "Tin đăng không còn tồn tại hoặc đã bị xóa.");
        }
        if (infoOpt.get().sellerId() != userId) {
            return blocked(item, STATUS_FORBIDDEN, "SELLER_LISTING", "PRODUCT", item.productId(),
                    fallbackPath, null, "Bạn không phải Người bán của tin đăng này.");
        }
        return allowed(
                item,
                "SELLER_LISTING",
                "PRODUCT",
                item.productId(),
                "/seller/listings/" + item.productId() + "/review",
                fallbackPath
        );
    }

    private NotificationDtos.TargetResolution resolveKtvModeration(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!roles.contains("KTV") && !roles.contains("ADMIN")) {
            return blocked(item, STATUS_FORBIDDEN, "KTV_MODERATION", "PRODUCT", item.productId(),
                    fallbackPath, null, "Bạn không có quyền kiểm duyệt để mở tin đăng này.");
        }
        if (item.productId() == null || item.productId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "KTV_MODERATION", "PRODUCT", null,
                    fallbackPath, null, "Thông báo kiểm duyệt thiếu mã sản phẩm nên không thể mở.");
        }
        var infoOpt = repository.findProductAccessInfo(item.productId());
        if (infoOpt.isEmpty() || infoOpt.get().deleted()) {
            return blocked(item, STATUS_NOT_FOUND, "KTV_MODERATION", "PRODUCT", item.productId(),
                    fallbackPath, null, "Tin đăng cần kiểm duyệt không còn tồn tại hoặc đã bị xóa.");
        }
        return allowed(
                item,
                "KTV_MODERATION",
                "PRODUCT",
                item.productId(),
                "/ktv/moderation?productId=" + item.productId(),
                fallbackPath
        );
    }

    private NotificationDtos.TargetResolution resolveOrderDetail(
            NotificationDtos.Item item,
            long userId,
            Set<String> roles,
            String fallbackPath,
            String type
    ) {
        if (item.orderId() == null || item.orderId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "ORDER_DETAIL", "ORDER", null,
                    fallbackPath, null, "Thông báo đơn hàng thiếu mã đơn nên không thể mở.");
        }
        var orderOpt = repository.findOrderAccessInfo(item.orderId());
        if (orderOpt.isEmpty()) {
            return blocked(item, STATUS_NOT_FOUND, "ORDER_DETAIL", "ORDER", item.orderId(),
                    fallbackPath, null, "Đơn hàng không còn tồn tại hoặc đã bị gỡ.");
        }
        var order = orderOpt.get();
        boolean isReviewNotice = "ORDER_REVIEW_RECEIVED".equals(type) || "ORDER_REVIEW_UPDATED".equals(type);
        String suffix = isReviewNotice ? "#order-reviews" : "";

        if (order.sellerId() == userId) {
            if (!repository.isSellerActive(userId)) {
                return blocked(
                        item,
                        STATUS_REQUIRES_EKYC,
                        "ORDER_DETAIL",
                        "ORDER",
                        item.orderId(),
                        fallbackPath,
                        "/seller-verification?resumeNotificationId=" + item.id(),
                        "Bạn cần hoàn tất xác minh danh tính (eKYC) Người bán để mở chi tiết đơn bán này."
                );
            }
            return allowed(item, "ORDER_DETAIL", "ORDER", item.orderId(), "/seller/orders/" + item.orderId() + suffix, fallbackPath);
        }
        if (order.buyerId() == userId) {
            if (!isCustomer(roles)) {
                return blocked(item, STATUS_FORBIDDEN, "ORDER_DETAIL", "ORDER", item.orderId(),
                        fallbackPath, null, "Tài khoản hiện tại không có quyền mở đơn mua này.");
            }
            return allowed(item, "ORDER_DETAIL", "ORDER", item.orderId(), "/orders/" + item.orderId() + suffix, fallbackPath);
        }
        return blocked(item, STATUS_FORBIDDEN, "ORDER_DETAIL", "ORDER", item.orderId(),
                fallbackPath, null, "Bạn không phải người mua hoặc người bán của đơn hàng này.");
    }

    private NotificationDtos.TargetResolution resolveKtvComplaints(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!roles.contains("KTV")) {
            return blocked(item, STATUS_FORBIDDEN, "KTV_COMPLAINTS", "CASE", item.caseId(),
                    fallbackPath, null, "Bạn không có quyền KTV để mở danh sách khiếu nại.");
        }
        if (item.caseId() != null && item.caseId() > 0) {
            if (!repository.caseExists(item.caseId())) {
                return blocked(item, STATUS_NOT_FOUND, "KTV_COMPLAINTS", "CASE", item.caseId(),
                        fallbackPath, null, "Hồ sơ khiếu nại không còn tồn tại.");
            }
            return allowed(item, "KTV_COMPLAINTS", "CASE", item.caseId(), "/ktv/complaints/" + item.caseId(), fallbackPath);
        }
        return allowed(item, "KTV_COMPLAINTS", "CASE", null, "/ktv/complaints", fallbackPath);
    }

    private NotificationDtos.TargetResolution resolveConversation(
            NotificationDtos.Item item,
            long userId,
            Set<String> roles,
            String fallbackPath
    ) {
        if (!isCustomerOnly(roles)) {
            return blocked(item, STATUS_FORBIDDEN, "CONVERSATION", "CONVERSATION", item.conversationId(),
                    fallbackPath, null, "Tài khoản hiện tại không có quyền mở hội thoại khách hàng này.");
        }
        if (item.conversationId() == null || item.conversationId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "CONVERSATION", "CONVERSATION", null,
                    fallbackPath, null, "Thông báo hội thoại thiếu mã hội thoại nên không thể mở.");
        }
        if (!repository.conversationExists(item.conversationId())) {
            return blocked(item, STATUS_NOT_FOUND, "CONVERSATION", "CONVERSATION", item.conversationId(),
                    fallbackPath, null, "Hội thoại không còn tồn tại.");
        }
        if (!repository.isConversationParticipant(item.conversationId(), userId)) {
            return blocked(item, STATUS_FORBIDDEN, "CONVERSATION", "CONVERSATION", item.conversationId(),
                    fallbackPath, null, "Bạn không phải thành viên của hội thoại này.");
        }
        return allowed(
                item,
                "CONVERSATION",
                "CONVERSATION",
                item.conversationId(),
                "/messages?conversationId=" + item.conversationId(),
                fallbackPath
        );
    }

    private NotificationDtos.TargetResolution resolveAccountSelf(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath,
            String type
    ) {
        if ("EKYC_SUBMITTED".equals(type) || "EKYC_REJECTED".equals(type)
                || "EKYC_EXPIRING".equals(type) || "EKYC_EXPIRED".equals(type)) {
            return allowed(item, "ACCOUNT_SELF", "USER", item.userId(), "/seller-verification", fallbackPath);
        }
        if ("EKYC_APPROVED".equals(type)) {
            return allowed(item, "ACCOUNT_SELF", "USER", item.userId(), "/profile", fallbackPath);
        }
        if (!isCustomer(roles)) {
            return blocked(item, STATUS_FORBIDDEN, "ACCOUNT_SELF", "USER", item.userId(),
                    fallbackPath, null, "Tài khoản hiện tại không có màn hình trạng thái khách hàng.");
        }
        return allowed(item, "ACCOUNT_SELF", "USER", item.userId(), "/account/status", fallbackPath);
    }

    private NotificationDtos.TargetResolution resolveKtvAccount(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath,
            String type
    ) {
        if (!roles.contains("KTV")) {
            return blocked(item, STATUS_FORBIDDEN, "KTV_ACCOUNT", "USER", item.userId(),
                    fallbackPath, null, "Bạn không có quyền KTV để mở quản lý tài khoản người dùng.");
        }
        if ("EKYC_PENDING_KTV".equals(type)) {
            return allowed(item, "KTV_ACCOUNT", "USER", item.userId(), "/ktv/kyc", fallbackPath);
        }
        if (item.userId() == null || item.userId() <= 0) {
            return blocked(item, STATUS_MISSING_REFERENCE, "KTV_ACCOUNT", "USER", null,
                    fallbackPath, null, "Thông báo tài khoản thiếu mã người dùng nên không thể mở.");
        }
        if (!repository.userExists(item.userId())) {
            return blocked(item, STATUS_NOT_FOUND, "KTV_ACCOUNT", "USER", item.userId(),
                    fallbackPath, null, "Tài khoản người dùng không còn tồn tại.");
        }
        return allowed(item, "KTV_ACCOUNT", "USER", item.userId(), "/ktv/users?userId=" + item.userId(), fallbackPath);
    }

    private NotificationDtos.TargetResolution resolveLegacyWithoutDestination(
            NotificationDtos.Item item,
            Set<String> roles,
            String fallbackPath,
            String type
    ) {
        if ("DISPUTE_BUYER".equals(type) && isCustomer(roles)) {
            return allowed(item, "ORDER_DETAIL", "ORDER", item.orderId(), "/orders", fallbackPath);
        }
        if ("DISPUTE_SELLER".equals(type)) {
            if (!roles.contains("SELLER")) {
                return blocked(item, STATUS_FORBIDDEN, "ORDER_DETAIL", "ORDER", item.orderId(),
                        fallbackPath, null, "Bạn không có quyền Người bán để mở đơn hàng này.");
            }
            return allowed(item, "ORDER_DETAIL", "ORDER", item.orderId(), "/seller/orders", fallbackPath);
        }
        if ("EKYC_PENDING_KTV".equals(type) && roles.contains("KTV")) {
            return allowed(item, "KTV_ACCOUNT", "USER", item.userId(), "/ktv/kyc", fallbackPath);
        }
        if ("EKYC_SUBMITTED".equals(type) || "EKYC_REJECTED".equals(type)
                || "EKYC_EXPIRING".equals(type) || "EKYC_EXPIRED".equals(type)) {
            return allowed(item, "ACCOUNT_SELF", "USER", item.userId(), "/seller-verification", fallbackPath);
        }
        if ("EKYC_APPROVED".equals(type)) {
            return allowed(item, "ACCOUNT_SELF", "USER", item.userId(), "/profile", fallbackPath);
        }
        return blocked(
                item,
                STATUS_UNSUPPORTED,
                null,
                item.referenceType(),
                item.referenceId(),
                fallbackPath,
                null,
                "Thông báo này chưa có màn hình đích phù hợp. Bạn có thể xem lại trong danh sách thông báo."
        );
    }

    private NotificationDtos.TargetResolution resolveRoleOnlyTarget(
            NotificationDtos.Item item,
            String destination,
            String referenceType,
            Long referenceId,
            boolean permitted,
            String targetPath,
            String fallbackPath,
            String forbiddenReason
    ) {
        if (!permitted) {
            return blocked(item, STATUS_FORBIDDEN, destination, referenceType, referenceId,
                    fallbackPath, null, forbiddenReason);
        }
        return allowed(item, destination, referenceType, referenceId, targetPath, fallbackPath);
    }

    private static NotificationDtos.TargetResolution allowed(
            NotificationDtos.Item item,
            String destination,
            String referenceType,
            Long referenceId,
            String targetPath,
            String fallbackPath
    ) {
        return new NotificationDtos.TargetResolution(
                item.id(),
                STATUS_ALLOWED,
                destination,
                referenceType,
                referenceId,
                targetPath,
                fallbackPath,
                null,
                null
        );
    }

    private static NotificationDtos.TargetResolution blocked(
            NotificationDtos.Item item,
            String status,
            String destination,
            String referenceType,
            Long referenceId,
            String fallbackPath,
            String nextStepPath,
            String reason
    ) {
        return new NotificationDtos.TargetResolution(
                item.id(),
                status,
                destination,
                referenceType,
                referenceId,
                null,
                fallbackPath,
                nextStepPath,
                reason
        );
    }

    private static String notificationsHomePath(Set<String> roles) {
        if (roles.contains("KTV")) return "/ktv/notifications";
        if (roles.contains("ADMIN")) return "/admin/notifications";
        return "/notifications";
    }

    private static boolean isCustomer(Set<String> roles) {
        return roles.contains("BUYER") || roles.contains("SELLER");
    }

    private static boolean isCustomerOnly(Set<String> roles) {
        return isCustomer(roles) && !roles.contains("KTV") && !roles.contains("ADMIN");
    }

    private static String normalize(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
