package com.oldbutgold.shop.modules.payment.application;

import com.oldbutgold.shop.modules.commerce.application.OrderManagementService;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.modules.payment.api.KtvEscrowDtos.EscrowMonitorStatus;
import com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseDtos;
import com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseService;
import com.oldbutgold.shop.modules.trustsafety.infrastructure.persistence.ReturnReasonCode;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doReturn;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("PR3 KTV Escrow Monitor PostgreSQL Acceptance (UC71)")
class Pr3KtvEscrowMonitorPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    }

    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private TransactionTemplate transactionTemplate;
    @Autowired private MockMvc mockMvc;
    @Autowired private KtvEscrowService ktvEscrowService;
    @Autowired private OrderManagementService orderManagementService;
    @Autowired private OrderRepository orderRepository;
    @Autowired private ReturnCaseService returnCaseService;
    @Autowired private com.oldbutgold.shop.modules.commerce.application.GroupCheckoutService groupCheckoutService;
    @Autowired private com.oldbutgold.shop.modules.commerce.application.VoucherService voucherService;
    @Autowired private GroupPaymentService groupPaymentService;

    @MockitoSpyBean
    private Clock clock;

    private Long buyerId;
    private Long sellerId;
    private Long seller2Id;
    private Long ktvId;
    private Long adminId;
    private Long productId;
    private Long product2Id;
    private Long revisionId;
    private Long canonicalRewardPolicyId;

    @BeforeAll
    void setUpActors() {
        buyerId = createUser("pr3_buyer");
        sellerId = createUser("pr3_seller");
        seller2Id = createUser("pr3_seller2");
        ktvId = createUser("pr3_ktv");
        adminId = createUser("pr3_admin");
        grantRole(buyerId, "BUYER");
        grantRole(ktvId, "KTV");
        grantRole(adminId, "ADMIN");
        jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", buyerId);
        canonicalRewardPolicyId = jdbcTemplate.queryForObject("SELECT public.og_provision_canonical_reward_policy(?)", Long.class, adminId);
        provisionSellerAndProduct();
        provisionSecondSellerAndProduct();
    }

    @BeforeEach
    void resetClock() {
        doReturn(Instant.now()).when(clock).instant();
    }

    @Test
    @DisplayName("Ca 1: Valid delivery within 72h window shows exact held amount and 72h deadline")
    void case1_deliveredWithin72h_showsHeldAndDeadline() throws Exception {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        doReturn(now).when(clock).instant();
        Instant deliveredAt = now.minus(Duration.ofHours(70));
        var fx = createDeliveredOrderInGroup(UUID.randomUUID(), deliveredAt, new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

        var detail = ktvEscrowService.getEscrowOrderDetail(fx.orderId());
        assertThat(detail.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.HELD);
        assertThat(detail.order().holdReasonCode()).isEqualTo("WITHIN_72H_WINDOW");
        assertThat(detail.order().buyerPaidGoodsVnd()).isEqualTo(250000L);
        assertThat(detail.order().platformGoodsSubsidyVnd()).isZero();
        assertThat(detail.order().heldAmountVnd()).isEqualTo(250000L);
        assertThat(detail.order().releasedSimulatedAmountVnd()).isZero();
        assertThat(detail.order().releaseDeadlineAt()).isEqualTo(deliveredAt.plus(Duration.ofHours(72)));

        mockMvc.perform(get("/api/v1/ktv/escrow/{orderId}", fx.orderId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.escrowStatus").value("HELD"))
                .andExpect(jsonPath("$.order.holdReasonCode").value("WITHIN_72H_WINDOW"))
                .andExpect(jsonPath("$.order.heldAmountVnd").value(250000));
    }

    @Test
    @DisplayName("Ca 2: Open return case blocks disbursement past 72h across repeated job runs; order stays DELIVERED")
    void case2_openReturnCaseBlocksDisbursementPast72h() {
        Instant baseNow = Instant.now();
        Instant deliveredAt = baseNow.minus(Duration.ofHours(48));
        var fx = createDeliveredOrderInGroup(UUID.randomUUID(), deliveredAt, new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

        var createdCase = returnCaseService.createReturnRequest(
                buyerId,
                fx.orderId(),
                new ReturnCaseDtos.CreateReturnRequest(
                        ReturnReasonCode.DAMAGED_OR_DEFECTIVE,
                        "Sản phẩm lỗi nút bấm",
                        List.of(
                                new ReturnCaseDtos.EvidenceItemDto("IMAGE", "ret/i1", null, "a".repeat(64), 100L, null),
                                new ReturnCaseDtos.EvidenceItemDto("VIDEO", "ret/v1", null, "b".repeat(64), 200L, 12)
                        ),
                        "PR3_RET_" + UUID.randomUUID()
                )
        );

        // Advance clock past 72h and run overdue disbursement job TWICE while case is open
        Instant past72h = deliveredAt.plus(Duration.ofHours(73));
        doReturn(past72h).when(clock).instant();
        orderManagementService.reconcileOverdueDeliveries();
        orderManagementService.reconcileOverdueDeliveries();

        OrderEntity order = orderRepository.findById(fx.orderId()).orElseThrow();
        assertThat(order.getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        assertThat(order.getCompletedAt()).isNull();

        Integer releaseOps = jdbcTemplate.queryForObject("""
                SELECT count(*) FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                WHERE ofc.order_id = ? AND so.operation_type = 'RELEASE_SELLER' AND so.cause_type = 'COMPLETION'
                """, Integer.class, fx.orderId());
        assertThat(releaseOps).isZero();

        var detail = ktvEscrowService.getEscrowOrderDetail(fx.orderId());
        assertThat(detail.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.BLOCKED_BY_CASE);
        assertThat(detail.order().heldAmountVnd()).isEqualTo(250000L);
        assertThat(detail.order().releasedSimulatedAmountVnd()).isZero();
        assertThat(detail.order().hasOpenBlockingCase()).isTrue();
        assertThat(detail.order().openCaseId()).isEqualTo(createdCase.caseId());
        assertThat(detail.relatedCases()).anyMatch(c -> c.caseId() == createdCase.caseId());
    }

    @Test
    @DisplayName("Ca 3: Eligible order past 72h is simulated-disbursed once; repeated job does not double disburse")
    void case3_eligiblePast72h_disbursedOnceIdempotently() {
        Instant now = Instant.now();
        doReturn(now).when(clock).instant();
        Instant deliveredAt = now.minus(Duration.ofHours(73));
        var fx = createDeliveredOrderInGroup(UUID.randomUUID(), deliveredAt, new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

        var before = ktvEscrowService.getEscrowOrderDetail(fx.orderId());
        assertThat(before.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.HELD);
        assertThat(before.order().heldAmountVnd()).isEqualTo(250000L);
        assertThat(before.order().releasedSimulatedAmountVnd()).isZero();

        orderManagementService.reconcileOverdueDeliveries();
        orderManagementService.reconcileOverdueDeliveries(); // idempotent re-run

        var after = ktvEscrowService.getEscrowOrderDetail(fx.orderId());
        assertThat(after.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.RELEASED);
        assertThat(after.order().heldAmountVnd()).isZero();
        assertThat(after.order().releasedSimulatedAmountVnd()).isEqualTo(250000L);
        assertThat(after.order().hasReleaseDecision()).isTrue();
        assertThat(after.order().releaseConfirmed()).isTrue();
        assertThat(after.settlementOperations()).hasSize(1);
        assertThat(after.settlementOperations()).allMatch(op -> "RELEASE_SELLER".equals(op.operationType()) && "CONFIRMED".equals(op.state()));
    }

    @Test
    @DisplayName("Ca 4: Distinguishes PENDING_CONFIRMATION, SETTLEMENT_FAILED, and REFUNDED; unconfirmed never counted as released")
    void case4_pendingFailedAndRefundedDistinguished() {
        Instant now = Instant.now();
        doReturn(now).when(clock).instant();
        Instant deliveredPast72 = now.minus(Duration.ofHours(74));

        // 4a. PENDING_CONFIRMATION (REQUESTED operation, NOT confirmed)
        var pendingFx = createDeliveredOrderInGroup(UUID.randomUUID(), deliveredPast72, new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
        jdbcTemplate.update("""
                INSERT INTO og_compat.settlement_operations(operation_id, component_id, operation_type, amount, cause_type, recipient_user_id, state, command_key)
                VALUES (?, ?, 'RELEASE_SELLER', 250000.00, 'COMPLETION', ?, 'REQUESTED', ?)
                """, UUID.randomUUID(), pendingFx.cashComponentId(), sellerId, "PR3_PEND_" + UUID.randomUUID());

        var pendingDetail = ktvEscrowService.getEscrowOrderDetail(pendingFx.orderId());
        assertThat(pendingDetail.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.PENDING_CONFIRMATION);
        assertThat(pendingDetail.order().hasReleaseDecision()).isTrue();
        assertThat(pendingDetail.order().releaseConfirmed()).isFalse();
        assertThat(pendingDetail.order().releasedSimulatedAmountVnd()).isZero();
        assertThat(pendingDetail.order().pendingConfirmationAmountVnd()).isEqualTo(250000L);
        assertThat(pendingDetail.order().heldAmountVnd()).isEqualTo(250000L);

        // 4b. SETTLEMENT_FAILED (FAILED operation)
        var failedFx = createDeliveredOrderInGroup(UUID.randomUUID(), deliveredPast72, new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
        UUID failOpId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO og_compat.settlement_operations(operation_id, component_id, operation_type, amount, cause_type, recipient_user_id, state, command_key)
                VALUES (?, ?, 'RELEASE_SELLER', 250000.00, 'COMPLETION', ?, 'REQUESTED', ?)
                """, failOpId, failedFx.cashComponentId(), sellerId, "PR3_FAIL_" + UUID.randomUUID());
        jdbcTemplate.update("UPDATE og_compat.settlement_operations SET state = 'FAILED', failure_reason = 'Mock gateway timeout' WHERE operation_id = ?", failOpId);

        var failedDetail = ktvEscrowService.getEscrowOrderDetail(failedFx.orderId());
        assertThat(failedDetail.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.SETTLEMENT_FAILED);
        assertThat(failedDetail.order().failedOperationAmountVnd()).isEqualTo(250000L);
        assertThat(failedDetail.order().releasedSimulatedAmountVnd()).isZero();
        assertThat(failedDetail.order().heldAmountVnd()).isEqualTo(250000L);

        // 4c. REFUNDED (CONFIRMED REFUND_BUYER on cancelled order)
        var refundFx = createCancelledRefundedOrder(new BigDecimal("250000.00"));
        var refundDetail = ktvEscrowService.getEscrowOrderDetail(refundFx.orderId());
        assertThat(refundDetail.order().escrowStatus()).isEqualTo(EscrowMonitorStatus.REFUNDED);
        assertThat(refundDetail.order().refundedAmountVnd()).isEqualTo(250000L);
        assertThat(refundDetail.order().releasedSimulatedAmountVnd()).isZero();
        assertThat(refundDetail.order().heldAmountVnd()).isZero();
    }

    @Test
    @DisplayName("Ca 5: Multi-order checkout group with real voucher & coins shows per-order split and sums each component once")
    void case5_multiOrderGroupWithVoucherAndPoints_noDoubleCounting() {
        Instant now = Instant.now();
        doReturn(now).when(clock).instant();

        // Seed 20,000 coins + 40,000 VND voucher for buyer
        if (jdbcTemplate.queryForObject("SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?", Long.class, buyerId) == 0) {
            jdbcTemplate.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?)", buyerId);
        }
        jdbcTemplate.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, policy_id, entry_type, points_delta, actor_id, reason, command_key)
                VALUES (?, ?, ?, 'CORRECTION', 20000, ?, 'PR3 seed coins', ?)
                """, UUID.randomUUID(), buyerId, canonicalRewardPolicyId, adminId, "PR3_SEED_" + UUID.randomUUID());

        String code = "PR3V_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase();
        var campaign = voucherService.save(adminId, null, new com.oldbutgold.shop.modules.commerce.api.VoucherDtos.Save(
                UUID.randomUUID(), 0L, code, "PR3 Voucher", "PR3 test", "ORDER_DISCOUNT", "FIXED_AMOUNT",
                new BigDecimal("40000"), new BigDecimal("40000"), BigDecimal.ZERO, "CHECKOUT", List.of(),
                10, now.minusSeconds(600), now.plusSeconds(3600), true, true
        ));
        voucherService.claim(buyerId, campaign.id(), new com.oldbutgold.shop.modules.commerce.api.VoucherDtos.Claim(UUID.randomUUID(), campaign.version()));

        // Create 2-order checkout group (2 sellers -> 2 orders in 1 group) with voucher (40k) + coins (20k)
        String canonicalPolicyCode = jdbcTemplate.queryForObject(
                "SELECT policy_code FROM og_compat.reward_policies WHERE policy_id = ?",
                String.class, canonicalRewardPolicyId
        );
        groupCheckoutService.setConfiguredCanonicalPolicyCode(canonicalPolicyCode);
        groupCheckoutService.setConfiguredMaxRedemptionPercentage("50");
        groupCheckoutService.setCapPoApproved(true);
        com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutResponse confirmRes;
        try {
            confirmRes = groupCheckoutService.checkout(buyerId, new com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutRequest(
                    "PR3_CK_" + UUID.randomUUID(),
                    new com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.ShippingAddressDto(
                            "Buyer", "0900000000", "P", "D", "W", "A"
                    ),
                    "SELF_PICKUP", null, "BANK_TRANSFER_MOCK",
                    code, 20000L,
                    List.of(
                            new com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutItemRequest(productId, 1, null, true, new BigDecimal("250000")),
                            new com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutItemRequest(product2Id, 1, null, true, new BigDecimal("250000"))
                    )
            ));
        } finally {
            groupCheckoutService.setCapPoApproved(false);
            groupCheckoutService.setConfiguredCanonicalPolicyCode("");
        }
        UUID sharedGroupId = confirmRes.groupId();
        assertThat(confirmRes.orders()).hasSize(2);

        // Confirm mock payment for the checkout group
        groupPaymentService.processGroupMockPayment(
                buyerId,
                new GroupPaymentDtos.GroupMockPaymentRequest(sharedGroupId, "SUCCESS"),
                "127.0.0.1"
        );

        long order1Id = confirmRes.orders().get(0).orderId();
        long order2Id = confirmRes.orders().get(1).orderId();

        var list = ktvEscrowService.listEscrowOrders(sharedGroupId.toString(), "ALL", 0, 20);
        assertThat(list.items()).hasSize(2);
        assertThat(list.summary().totalOrdersCount()).isEqualTo(2L);

        var detail1 = ktvEscrowService.getEscrowOrderDetail(order1Id);
        var detail2 = ktvEscrowService.getEscrowOrderDetail(order2Id);

        assertThat(detail1.siblingOrderIds()).containsExactly(order2Id);
        assertThat(detail2.siblingOrderIds()).containsExactly(order1Id);

        // Total voucher + points across the 2 orders MUST equal 40,000 + 20,000 = 60,000
        assertThat(detail1.order().voucherSubsidyVnd() + detail2.order().voucherSubsidyVnd()).isEqualTo(40000L);
        assertThat(detail1.order().pointsSubsidyVnd() + detail2.order().pointsSubsidyVnd()).isEqualTo(20000L);
        assertThat(detail1.order().platformGoodsSubsidyVnd() + detail2.order().platformGoodsSubsidyVnd()).isEqualTo(60000L);
        assertThat(detail1.order().buyerPaidGoodsVnd() + detail2.order().buyerPaidGoodsVnd()).isEqualTo(440000L);
        // Total held across list MUST equal exact sum of each order's heldAmountVnd (counted once!)
        assertThat(list.summary().totalHeldAmountVnd()).isEqualTo(detail1.order().heldAmountVnd() + detail2.order().heldAmountVnd());
        assertThat(list.summary().totalHeldAmountVnd()).isEqualTo(500000L);
    }

    @Test
    @DisplayName("Ca 6: RBAC (KTV=200, Buyer/Seller/Admin=403, unauth=401) + search, filter, pagination, empty state")
    void case6_rbacAndSearchFilterPaginationEmpty() throws Exception {
        Instant now = Instant.now();
        doReturn(now).when(clock).instant();
        var fx = createDeliveredOrderInGroup(UUID.randomUUID(), now.minus(Duration.ofHours(10)), new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

        // Unauthenticated -> 401
        mockMvc.perform(get("/api/v1/ktv/escrow")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/ktv/escrow/{id}", fx.orderId())).andExpect(status().isUnauthorized());

        // Buyer, Seller, Admin -> 403
        for (String role : List.of("ROLE_BUYER", "ROLE_SELLER", "ROLE_ADMIN")) {
            mockMvc.perform(get("/api/v1/ktv/escrow")
                            .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority(role))))
                    .andExpect(status().isForbidden());
            mockMvc.perform(get("/api/v1/ktv/escrow/{id}", fx.orderId())
                            .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority(role))))
                    .andExpect(status().isForbidden());
        }

        // KTV -> 200 on list, search by ORD-{id}, pagination, empty search, and detail
        mockMvc.perform(get("/api/v1/ktv/escrow")
                        .param("query", "ORD-" + fx.orderId())
                        .param("status", "HELD")
                        .param("page", "0")
                        .param("size", "1")
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].orderId").value(fx.orderId()));

        mockMvc.perform(get("/api/v1/ktv/escrow")
                        .param("query", "NON_EXISTENT_ORDER_99999999")
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0))
                .andExpect(jsonPath("$.totalElements").value(0));

        mockMvc.perform(get("/api/v1/ktv/escrow/{id}", fx.orderId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.orderId").value(fx.orderId()));
    }

    @Test
    @DisplayName("Ca 7: KTV order/case/system-issue detail HTTP RBAC, 404, multi-case order, and Buyer/Seller order detail regression")
    void case7_ktvNavigationEndpointsRbacAndBuyerSellerRegression() throws Exception {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        doReturn(now).when(clock).instant();
        var fx = createDeliveredOrderInGroup(UUID.randomUUID(), now.minus(Duration.ofHours(20)),
                new BigDecimal("250000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

        // 1. Create a RETURN case on the order
        var returnCase = returnCaseService.createReturnRequest(
                buyerId,
                fx.orderId(),
                new ReturnCaseDtos.CreateReturnRequest(
                        ReturnReasonCode.DAMAGED_OR_DEFECTIVE,
                        "Lỗi sản phẩm test điều hướng KTV",
                        List.of(
                                new ReturnCaseDtos.EvidenceItemDto("IMAGE", "ret/nav-i1", null, "a".repeat(64), 100L, null),
                                new ReturnCaseDtos.EvidenceItemDto("VIDEO", "ret/nav-v1", null, "b".repeat(64), 200L, 10)
                        ),
                        "PR3_NAV_RET_" + UUID.randomUUID()
                )
        );

        // 2. Create a SYSTEM_ISSUE case linked to the SAME order (multi-case order!)
        Long systemIssueId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.cases(case_type, order_id, created_by, state, description, command_key)
                VALUES ('SYSTEM_ISSUE', ?, ?, 'OPEN', 'Khiếu nại sự cố thanh toán gắn đơn test PR3', ?)
                RETURNING case_id
                """, Long.class, fx.orderId(), buyerId, "PR3_NAV_SYS_" + UUID.randomUUID());

        // 3. Escrow detail returns BOTH cases (RETURN + SYSTEM_ISSUE) and openCaseSource = CASE
        mockMvc.perform(get("/api/v1/ktv/escrow/{orderId}", fx.orderId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.orderId").value(fx.orderId()))
                .andExpect(jsonPath("$.order.openCaseId").value(returnCase.caseId()))
                .andExpect(jsonPath("$.order.openCaseSource").value("CASE"))
                .andExpect(jsonPath("$.relatedCases.length()").value(2));

        // 4. KTV can read RETURN case detail via /api/v1/ktv/cases/{caseId}
        mockMvc.perform(get("/api/v1/ktv/cases/{caseId}", returnCase.caseId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.caseId").value(returnCase.caseId()))
                .andExpect(jsonPath("$.caseType").value("RETURN"))
                .andExpect(jsonPath("$.orderId").value(fx.orderId()));

        // 5. KTV can read SYSTEM_ISSUE detail via /api/v1/ktv/system-issues/{caseId}
        mockMvc.perform(get("/api/v1/ktv/system-issues/{caseId}", systemIssueId)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.caseId").value(systemIssueId))
                .andExpect(jsonPath("$.caseType").value("SYSTEM_ISSUE"))
                .andExpect(jsonPath("$.orderId").value(fx.orderId()));

        // 6. Non-existent order/case/system-issue -> 404 for KTV
        for (String path : List.of("/api/v1/ktv/escrow/999999999", "/api/v1/ktv/cases/999999999", "/api/v1/ktv/system-issues/999999999")) {
            mockMvc.perform(get(path)
                            .with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                    .andExpect(status().isNotFound());
        }

        // 7. RBAC: Unauthenticated -> 401; Buyer/Seller -> 403 on KTV endpoints
        for (String path : List.of(
                "/api/v1/ktv/escrow/" + fx.orderId(),
                "/api/v1/ktv/cases/" + returnCase.caseId(),
                "/api/v1/ktv/system-issues/" + systemIssueId
        )) {
            mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
            mockMvc.perform(get(path)
                            .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                    .andExpect(status().isForbidden());
            mockMvc.perform(get(path)
                            .with(jwt().jwt(t -> t.subject(String.valueOf(sellerId))).authorities(new SimpleGrantedAuthority("ROLE_SELLER"))))
                    .andExpect(status().isForbidden());
        }

        // 8. Assigned SYSTEM_ISSUE -> another KTV gets 403
        Long otherKtvId = createUser("pr3_ktv_other");
        grantRole(otherKtvId, "KTV");
        jdbcTemplate.update("UPDATE og_compat.cases SET assigned_to = ?, state = 'REVIEWING' WHERE case_id = ?", ktvId, systemIssueId);
        mockMvc.perform(get("/api/v1/ktv/system-issues/{caseId}", systemIssueId)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(otherKtvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                .andExpect(status().isForbidden());

        // 9. Regression: Buyer & Seller still access their own order detail routes normally
        mockMvc.perform(get("/api/v1/commerce/orders/{orderId}/detail", fx.orderId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orderId").value(fx.orderId()));
        mockMvc.perform(get("/api/v1/commerce/seller/orders/{orderId}/detail", fx.orderId())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(sellerId))).authorities(new SimpleGrantedAuthority("ROLE_SELLER"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orderId").value(fx.orderId()));
    }

    // ---- Helpers ----

    private record OrderFx(Long orderId, UUID groupId, UUID cashComponentId, UUID subsidyComponentId) {}

    private Long createUser(String prefix) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', ?, 'ACTIVE') RETURNING user_id",
                Long.class, prefix + "_" + UUID.randomUUID() + "@example.test", "User " + prefix
        );
    }

    private void grantRole(Long userId, String roleName) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.user_roles(user_id, role_id)
                SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?
                ON CONFLICT DO NOTHING
                """, userId, roleName);
    }

    private void provisionSellerAndProduct() {
        transactionTemplate.executeWithoutResult(st -> {
            grantRole(sellerId, "BUYER");
            grantRole(sellerId, "SELLER");
            jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", sellerId);
            Long catId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);

            Long ekycId = jdbcTemplate.queryForObject("INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id", Long.class, sellerId);
            String digest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbcTemplate.update("INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)", digest, sellerId, ekycId);
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbcTemplate.update("INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')", ekycId, type, "p/" + type, digest);
            }
            jdbcTemplate.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", digest, ekycId);
            jdbcTemplate.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)", ekycId, ktvId, "PR3_EKYC_" + UUID.randomUUID());

            Long addrId = jdbcTemplate.queryForObject("INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller', '0900000000', 'P', 'D', 'W', 'A') RETURNING address_id", Long.class, sellerId);
            Long spId = jdbcTemplate.queryForObject("INSERT INTO og_compat.seller_profiles(user_id, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"Mock\",\"account_number\":\"FAKE\",\"account_holder\":\"Seller\"}'::jsonb) RETURNING seller_profile_id", Long.class, sellerId, ekycId, addrId);
            jdbcTemplate.update("INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)", spId, ktvId, "PR3_SPD_" + UUID.randomUUID());

            BigDecimal price = new BigDecimal("250000.00");
            productId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, requires_buyer_ekyc, delivery_options)
                    VALUES (?, ?, 'PR3 Escrow Product', 'Test product', ?, 'GOOD', 'UC83', 50, true, false, '["CARRIER","SELF_PICKUP"]'::jsonb) RETURNING product_id
                    """, Long.class, sellerId, catId, price);
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", productId, catId);

            revisionId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot)
                    VALUES (?, 1, 'UC83', ?, 50, true, '["CARRIER","SELF_PICKUP"]'::jsonb, '{}'::jsonb) RETURNING revision_id
                    """, Long.class, productId, price);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'p/i', repeat('a',64), 100, 10, 0)", revisionId);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'p/v', repeat('a',64), 100, 10, 1)", revisionId);
            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state='SUBMITTED', submitted_at=CURRENT_TIMESTAMP WHERE revision_id=?", revisionId);
            jdbcTemplate.update("UPDATE og_compat.products SET status='PENDING', current_revision_id=? WHERE product_id=?", revisionId, productId);
            Long decId = jdbcTemplate.queryForObject("INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', (SELECT version FROM og_compat.products WHERE product_id=?), ?) RETURNING decision_id", Long.class, productId, revisionId, ktvId, productId, "PR3_MD_" + UUID.randomUUID());
            Long assessId = jdbcTemplate.queryForObject("INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id", Long.class, productId, revisionId, decId, "PR3_LFA_" + UUID.randomUUID());
            BigDecimal due = jdbcTemplate.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id=?", BigDecimal.class, assessId);
            if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
                UUID chg = UUID.randomUUID();
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)", chg, assessId, due, "PR3_CHG_" + UUID.randomUUID());
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", UUID.randomUUID(), chg, "PR3_LFR_" + UUID.randomUUID(), due);
            }
            jdbcTemplate.update("UPDATE og_compat.products SET status='ACTIVE', public_revision_id=?, listed_price=?, quantity_total=50, quantity_available=50 WHERE product_id=?", revisionId, price, productId);
        });
    }

    private void provisionSecondSellerAndProduct() {
        transactionTemplate.executeWithoutResult(st -> {
            grantRole(seller2Id, "BUYER");
            grantRole(seller2Id, "SELLER");
            jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", seller2Id);
            Long catId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);

            Long ekycId = jdbcTemplate.queryForObject("INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id", Long.class, seller2Id);
            String digest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbcTemplate.update("INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)", digest, seller2Id, ekycId);
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbcTemplate.update("INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')", ekycId, type, "p/" + type, digest);
            }
            jdbcTemplate.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", digest, ekycId);
            jdbcTemplate.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)", ekycId, ktvId, "PR3_EKYC2_" + UUID.randomUUID());

            Long addrId = jdbcTemplate.queryForObject("INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller2', '0900000001', 'P', 'D', 'W', 'A') RETURNING address_id", Long.class, seller2Id);
            Long spId = jdbcTemplate.queryForObject("INSERT INTO og_compat.seller_profiles(user_id, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"Mock\",\"account_number\":\"FAKE2\",\"account_holder\":\"Seller2\"}'::jsonb) RETURNING seller_profile_id", Long.class, seller2Id, ekycId, addrId);
            jdbcTemplate.update("INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)", spId, ktvId, "PR3_SPD2_" + UUID.randomUUID());

            BigDecimal price = new BigDecimal("250000.00");
            product2Id = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, requires_buyer_ekyc, delivery_options)
                    VALUES (?, ?, 'PR3 Escrow Product 2', 'Test product 2', ?, 'GOOD', 'UC83', 50, true, false, '["CARRIER","SELF_PICKUP"]'::jsonb) RETURNING product_id
                    """, Long.class, seller2Id, catId, price);
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", product2Id, catId);

            Long rev2 = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot)
                    VALUES (?, 1, 'UC83', ?, 50, true, '["CARRIER","SELF_PICKUP"]'::jsonb, '{}'::jsonb) RETURNING revision_id
                    """, Long.class, product2Id, price);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'p/i', repeat('a',64), 100, 10, 0)", rev2);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'p/v', repeat('a',64), 100, 10, 1)", rev2);
            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state='SUBMITTED', submitted_at=CURRENT_TIMESTAMP WHERE revision_id=?", rev2);
            jdbcTemplate.update("UPDATE og_compat.products SET status='PENDING', current_revision_id=? WHERE product_id=?", rev2, product2Id);
            Long decId = jdbcTemplate.queryForObject("INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', (SELECT version FROM og_compat.products WHERE product_id=?), ?) RETURNING decision_id", Long.class, product2Id, rev2, ktvId, product2Id, "PR3_MD2_" + UUID.randomUUID());
            Long assessId = jdbcTemplate.queryForObject("INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id", Long.class, product2Id, rev2, decId, "PR3_LFA2_" + UUID.randomUUID());
            BigDecimal due = jdbcTemplate.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id=?", BigDecimal.class, assessId);
            if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
                UUID chg = UUID.randomUUID();
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)", chg, assessId, due, "PR3_CHG2_" + UUID.randomUUID());
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", UUID.randomUUID(), chg, "PR3_LFR2_" + UUID.randomUUID(), due);
            }
            jdbcTemplate.update("UPDATE og_compat.products SET status='ACTIVE', public_revision_id=?, listed_price=?, quantity_total=50, quantity_available=50 WHERE product_id=?", rev2, price, product2Id);
        });
    }

    private OrderFx createDeliveredOrderInGroup(UUID gid, Instant validDeliveredAt, BigDecimal goodsCash, BigDecimal subsidy, BigDecimal voucherDiscount, BigDecimal pointsDiscount) {
        return transactionTemplate.execute(st -> {
            BigDecimal subtotal = new BigDecimal("250000.00");
            jdbcTemplate.update("""
                    INSERT INTO og_compat.checkout_groups(group_id, buyer_id, command_key, request_digest, address_snapshot, delivery_method, payment_method, expected_total, payment_due_at)
                    VALUES (?, ?, ?, repeat('a', 64), '{"recipient_name":"Buyer","phone_number":"0900000000","province":"P","district":"D","ward":"W","detail_address":"A"}'::jsonb, 'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, CURRENT_TIMESTAMP + INTERVAL '1 hour')
                    """, gid, buyerId, "PR3_CG_" + UUID.randomUUID(), goodsCash);
            Long oid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                        shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        subtotal, total_amount, buyer_system_fee, seller_system_fee, seller_proceeds,
                        payment_due_at, workflow_model, return_allowed, delivery_method, handover_day, voucher_discount_amount, points_discount_amount
                    ) VALUES (
                        ?, ?, ?, ?, 'Buyer', '0900000000', 'P', 'D', 'W', 'A',
                        ?, ?, 0, 0, ?,
                        CURRENT_TIMESTAMP + INTERVAL '1 hour', 'UC83', true, 'SELF_PICKUP', CURRENT_DATE, ?, ?
                    ) RETURNING order_id
                    """, Long.class, gid, gid, buyerId, sellerId, subtotal, goodsCash, subtotal, voucherDiscount, pointsDiscount);
            Long iid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.order_items(
                        order_id, product_id, product_title, quantity, listed_price, agreed_price,
                        buyer_system_fee, seller_system_fee, buyer_line_total, seller_line_proceeds,
                        workflow_model, product_revision_id, return_allowed, voucher_allocation, points_allocation
                    ) VALUES (?, ?, 'PR3 Escrow Product', 1, ?, ?, 0, 0, ?, ?, 'UC83', ?, true, ?, ?) RETURNING order_item_id
                    """, Long.class, oid, productId, subtotal, subtotal, goodsCash, subtotal, revisionId, voucherDiscount, pointsDiscount);
            UUID resId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.inventory_reservations(reservation_id, order_item_id, product_id, quantity, expires_at, command_key) VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)", resId, iid, productId, "PR3_RES_" + UUID.randomUUID());

            UUID intentId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_intents(intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key) VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)", intentId, gid, goodsCash, "PR3_PI_" + UUID.randomUUID());
            Long attId = jdbcTemplate.queryForObject("INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider) VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id", Long.class, intentId, "PR3_TXN_" + UUID.randomUUID(), goodsCash);
            UUID confId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_confirmations(confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount) VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", confId, intentId, attId, "PR3_PROV_" + UUID.randomUUID(), goodsCash);
            UUID allocId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount) VALUES (?, ?, ?, ?, ?)", allocId, intentId, confId, oid, goodsCash);

            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'PAID_HELD', paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?), seller_accept_due_at = (SELECT confirmed_at + INTERVAL '2 days' FROM og_compat.payment_confirmations WHERE confirmation_id = ?) WHERE order_id = ?", confId, confId, oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'FUNDED' WHERE reservation_id = ?", resId);
            jdbcTemplate.update("UPDATE og_compat.checkout_groups SET state = 'PAID' WHERE group_id = ?", gid);

            UUID cashCompId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.order_fund_components(component_id, order_id, allocation_id, component_type, confirmed_amount) VALUES (?, ?, ?, 'GOODS_CASH', ?)", cashCompId, oid, allocId, goodsCash);
            UUID subCompId = null;
            if (subsidy != null && subsidy.compareTo(BigDecimal.ZERO) > 0) {
                subCompId = UUID.randomUUID();
                jdbcTemplate.update("INSERT INTO og_compat.order_fund_components(component_id, order_id, component_type, confirmed_amount, funding_reference) VALUES (?, ?, 'PLATFORM_GOODS_SUBSIDY', ?, ?)", subCompId, oid, subsidy, "PR3_SUB_" + UUID.randomUUID());
            }

            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'SELLER_CONFIRMED' WHERE order_id = ?", oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'CONSUMED' WHERE reservation_id = ?", resId);

            Instant initiatedAt = Instant.now().minus(Duration.ofHours(96));
            Long shipId = jdbcTemplate.queryForObject("INSERT INTO og_compat.shipments(order_id, carrier, status, workflow_model, delivery_method, fee_snapshot, fee_payer, initiated_at) VALUES (?, 'SELF_PICKUP', 'PENDING', 'UC83', 'SELF_PICKUP', 0, 'BUYER', ?) RETURNING shipment_id", Long.class, oid, Timestamp.from(initiatedAt));
            jdbcTemplate.update("INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key) VALUES (?, ?, 'BUYER', ?, 'SUCCESS', ?, ?), (?, ?, 'SELLER', ?, 'SUCCESS', ?, ?)",
                    UUID.randomUUID(), shipId, buyerId, Timestamp.from(validDeliveredAt), "PR3_HCB_" + UUID.randomUUID(),
                    UUID.randomUUID(), shipId, sellerId, Timestamp.from(validDeliveredAt), "PR3_HCS_" + UUID.randomUUID());
            jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, shipId);
            jdbcTemplate.update("UPDATE public.shipments SET valid_delivery_at = ?, status = 'DELIVERED', delivered_at = ?, shipped_at = COALESCE(shipped_at, initiated_at) WHERE shipment_id = ?",
                    Timestamp.from(validDeliveredAt), Timestamp.from(validDeliveredAt), shipId);

            return new OrderFx(oid, gid, cashCompId, subCompId);
        });
    }

    private OrderFx createCancelledRefundedOrder(BigDecimal goodsCash) {
        return transactionTemplate.execute(st -> {
            UUID gid = UUID.randomUUID();
            BigDecimal subtotal = new BigDecimal("250000.00");
            jdbcTemplate.update("""
                    INSERT INTO og_compat.checkout_groups(group_id, buyer_id, command_key, request_digest, address_snapshot, delivery_method, payment_method, expected_total, payment_due_at)
                    VALUES (?, ?, ?, repeat('a', 64), '{"recipient_name":"Buyer","phone_number":"0900000000","province":"P","district":"D","ward":"W","detail_address":"A"}'::jsonb, 'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, CURRENT_TIMESTAMP + INTERVAL '1 hour')
                    """, gid, buyerId, "PR3_CG_" + UUID.randomUUID(), goodsCash);
            Long oid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                        shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        subtotal, total_amount, buyer_system_fee, seller_system_fee, seller_proceeds,
                        payment_due_at, workflow_model, return_allowed, delivery_method, handover_day, voucher_discount_amount
                    ) VALUES (?, ?, ?, ?, 'Buyer', '0900000000', 'P', 'D', 'W', 'A', ?, ?, 0, 0, ?, CURRENT_TIMESTAMP + INTERVAL '1 hour', 'UC83', true, 'SELF_PICKUP', CURRENT_DATE, 0) RETURNING order_id
                    """, Long.class, gid, gid, buyerId, sellerId, subtotal, goodsCash, subtotal);
            Long iid = jdbcTemplate.queryForObject("INSERT INTO og_compat.order_items(order_id, product_id, product_title, quantity, listed_price, agreed_price, buyer_system_fee, seller_system_fee, buyer_line_total, seller_line_proceeds, workflow_model, product_revision_id, return_allowed, voucher_allocation) VALUES (?, ?, 'PR3 Cancelled Product', 1, ?, ?, 0, 0, ?, ?, 'UC83', ?, true, 0) RETURNING order_item_id", Long.class, oid, productId, subtotal, subtotal, goodsCash, subtotal, revisionId);
            UUID resId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.inventory_reservations(reservation_id, order_item_id, product_id, quantity, expires_at, command_key) VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)", resId, iid, productId, "PR3_RES_" + UUID.randomUUID());

            UUID intentId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_intents(intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key) VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)", intentId, gid, goodsCash, "PR3_PI_" + UUID.randomUUID());
            Long attId = jdbcTemplate.queryForObject("INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider) VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id", Long.class, intentId, "PR3_TXN_" + UUID.randomUUID(), goodsCash);
            UUID confId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_confirmations(confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount) VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", confId, intentId, attId, "PR3_PROV_" + UUID.randomUUID(), goodsCash);
            UUID allocId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount) VALUES (?, ?, ?, ?, ?)", allocId, intentId, confId, oid, goodsCash);

            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'PAID_HELD', paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?), seller_accept_due_at = (SELECT confirmed_at + INTERVAL '2 days' FROM og_compat.payment_confirmations WHERE confirmation_id = ?) WHERE order_id = ?", confId, confId, oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'FUNDED' WHERE reservation_id = ?", resId);
            jdbcTemplate.update("UPDATE og_compat.checkout_groups SET state = 'PAID' WHERE group_id = ?", gid);

            UUID cashCompId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.order_fund_components(component_id, order_id, allocation_id, component_type, confirmed_amount) VALUES (?, ?, ?, 'GOODS_CASH', ?)", cashCompId, oid, allocId, goodsCash);

            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = 'Buyer cancel before accept' WHERE order_id = ?", oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'RELEASED' WHERE reservation_id = ?", resId);

            UUID refOpId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.settlement_operations(operation_id, component_id, operation_type, amount, cause_type, recipient_user_id, state, command_key) VALUES (?, ?, 'REFUND_BUYER', ?, 'CANCELLATION', ?, 'REQUESTED', ?)",
                    refOpId, cashCompId, goodsCash, buyerId, "PR3_REF_" + UUID.randomUUID());
            jdbcTemplate.update("UPDATE og_compat.settlement_operations SET state = 'CONFIRMED', confirmed_at = CURRENT_TIMESTAMP, provider = 'SIMULATED_REFUND', provider_operation_id = ? WHERE operation_id = ?",
                    "SIM_REF_" + UUID.randomUUID(), refOpId);
            return new OrderFx(oid, gid, cashCompId, null);
        });
    }
}

