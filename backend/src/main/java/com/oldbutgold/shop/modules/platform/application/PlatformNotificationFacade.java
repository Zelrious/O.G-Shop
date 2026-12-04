package com.oldbutgold.shop.modules.platform.application;

import com.fasterxml.jackson.annotation.JsonAlias;

import java.util.List;

/** Durable, private in-app notifications. No network work in the command transaction. */
public interface PlatformNotificationFacade {
    enum ReferenceType {
        PRODUCT,
        USER,
        CONVERSATION,
        VOUCHER,
        ORDER,
        CHAT_REPORT,
        CASE,
        FEE_POLICY,
        BROADCAST,
        ESCROW,
        NONE
    }

    enum Destination {
        SELLER_LISTING(ReferenceType.PRODUCT, "productId", "LISTING_NOTIFICATION"),
        KTV_MODERATION(ReferenceType.PRODUCT, "productId", "LISTING_NOTIFICATION"),
        PRODUCT_DETAIL(ReferenceType.PRODUCT, "productId", "LISTING_NOTIFICATION"),
        CART_ITEM(ReferenceType.PRODUCT, "productId", "CART_NOTIFICATION"),
        MARKETPLACE(ReferenceType.NONE, "referenceId", "CART_NOTIFICATION"),
        ACCOUNT_SELF(ReferenceType.USER, "userId", "ACCOUNT_NOTIFICATION"),
        KTV_ACCOUNT(ReferenceType.USER, "userId", "ACCOUNT_NOTIFICATION"),
        CONVERSATION(ReferenceType.CONVERSATION, "conversationId", "CHAT_NOTIFICATION"),
        VOUCHER_WALLET(ReferenceType.VOUCHER, "voucherId", "VOUCHER_NOTIFICATION"),
        ADMIN_VOUCHERS(ReferenceType.VOUCHER, "voucherId", "VOUCHER_NOTIFICATION"),
        KTV_VOUCHERS(ReferenceType.VOUCHER, "voucherId", "VOUCHER_NOTIFICATION"),
        ORDER_DETAIL(ReferenceType.ORDER, "orderId", "ORDER_NOTIFICATION"),
        KTV_ESCROW(ReferenceType.ORDER, "orderId", "ESCROW_NOTIFICATION"),
        KTV_CHAT_MODERATION(ReferenceType.CHAT_REPORT, "reportId", "CHAT_MODERATION_NOTIFICATION"),
        KTV_DISPUTES(ReferenceType.CASE, "caseId", "CASE_NOTIFICATION"),
        KTV_COMPLAINTS(ReferenceType.CASE, "caseId", "CASE_NOTIFICATION"),
        ADMIN_ESCALATED_CASES(ReferenceType.CASE, "caseId", "CASE_NOTIFICATION"),
        SYSTEM_COMPLAINTS(ReferenceType.CASE, "caseId", "CASE_NOTIFICATION"),
        ADMIN_SYSTEM_FEES(ReferenceType.FEE_POLICY, "policyId", "SYSTEM_FEE_NOTIFICATION"),
        ADMIN_BROADCAST(ReferenceType.BROADCAST, "dispatchId", "BROADCAST_NOTIFICATION");

        private final ReferenceType referenceType;
        private final String idField;
        private final String outboxEventType;

        Destination(ReferenceType referenceType, String idField, String outboxEventType) {
            this.referenceType = referenceType;
            this.idField = idField;
            this.outboxEventType = outboxEventType;
        }

        public ReferenceType referenceType() {
            return referenceType;
        }

        public String idField() {
            return idField;
        }

        public String outboxEventType() {
            return outboxEventType;
        }
    }

    record Notice(
            long recipientId,
            String type,
            String title,
            String content,
            Destination destination,
            @JsonAlias("productId") Long referenceId,
            long revision
    ) {}

    void enqueue(String eventKey, long referenceId, List<Notice> notices);
}
