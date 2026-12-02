package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.api.AdminSystemFeeDtos;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.AdminSystemFeeRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("AdminSystemFeeServiceTest - UC72 & UC50 Versioned Fee Policies")
class AdminSystemFeeServiceTest {

    private AdminSystemFeeRepository repository;
    private Instant now;
    private AdminSystemFeeService service;

    @BeforeEach
    void setUp() {
        repository = mock(AdminSystemFeeRepository.class);
        now = Instant.parse("2026-12-02T03:00:00Z");
        service = new AdminSystemFeeService(repository, Clock.fixed(now, ZoneOffset.UTC));
    }

    @Test
    @DisplayName("createListingFeePolicy rejects non-future effectiveFrom and overlapping schedules")
    void createListingFeePolicy_negativePaths() {
        assertThatThrownBy(() -> service.createListingFeePolicy(1L, new AdminSystemFeeDtos.CreateListingFeePolicyRequest(
                "LISTING_V2", new BigDecimal("100000"), new BigDecimal("10000"), new BigDecimal("0.10"), now.minusSeconds(60)
        ))).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("tương lai");

        Instant future = now.plusSeconds(86400);
        when(repository.existsListingPolicyCode("LISTING_V2")).thenReturn(false);
        when(repository.findAllListingFeePolicies()).thenReturn(List.of(
                new AdminSystemFeeRepository.ListingFeePolicyRow(
                        2L, "LISTING_V3", new BigDecimal("100000"), new BigDecimal("10000"),
                        new BigDecimal("0.10"), future.plusSeconds(3600), null, 1L, "Admin"
                )
        ));

        assertThatThrownBy(() -> service.createListingFeePolicy(1L, new AdminSystemFeeDtos.CreateListingFeePolicyRequest(
                "LISTING_V2", new BigDecimal("100000"), new BigDecimal("10000"), new BigDecimal("0.10"), future
        ))).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Đã có phiên bản");
    }

    @Test
    @DisplayName("createListingFeePolicy closes active policy, inserts successor, writes UC77 audit & UC50 notification")
    void createListingFeePolicy_success() {
        Instant future = now.plusSeconds(86400);
        when(repository.existsListingPolicyCode("LISTING_V2")).thenReturn(false);
        when(repository.findAllListingFeePolicies()).thenReturn(List.of(
                new AdminSystemFeeRepository.ListingFeePolicyRow(
                        1L, "LISTING_INITIAL_V1", new BigDecimal("100000"), new BigDecimal("10000"),
                        new BigDecimal("0.10"), now.minusSeconds(86400), null, 1L, "Admin"
                )
        ));
        when(repository.insertListingFeePolicy(
                eq("LISTING_V2"), eq(new BigDecimal("150000")), eq(new BigDecimal("12000")),
                eq(new BigDecimal("0.08")), eq(future), eq(1L)
        )).thenReturn(9L);

        var created = service.createListingFeePolicy(1L, new AdminSystemFeeDtos.CreateListingFeePolicyRequest(
                "listing_v2", new BigDecimal("150000"), new BigDecimal("12000"), new BigDecimal("0.08"), future
        ));

        assertThat(created.policyId()).isEqualTo(9L);
        assertThat(created.policyCode()).isEqualTo("LISTING_V2");
        assertThat(created.phase()).isEqualTo("SCHEDULED");

        verify(repository).closeOpenListingFeePoliciesAt(future);
        verify(repository).recordAudit(eq(1L), eq("CREATE_LISTING_FEE_POLICY"), eq("LISTING_FEE_POLICY"), eq(9L), any(), any(), eq(now));
        verify(repository).sendFeeUpdatedAdminNotification(eq(1L), eq(9L), contains("LISTING_V2"), any(), eq(now));
    }

    @Test
    @DisplayName("createTransactionFeePolicy retires previous ACTIVE, increments version, and emits UC77 + UC50")
    void createTransactionFeePolicy_success() {
        when(repository.existsTransactionPolicyCode("SYS_V2")).thenReturn(false);
        when(repository.nextTransactionPolicyVersion()).thenReturn(2);
        when(repository.insertTransactionFeePolicy(
                eq("SYS_V2"), eq("Biểu phí Q4"), eq(BigDecimal.ZERO), eq(BigDecimal.ZERO),
                eq(new BigDecimal("0.03")), eq(new BigDecimal("1000")),
                any(), any(), any(), any(), eq(2), eq(now), eq(1L)
        )).thenReturn(15L);

        var created = service.createTransactionFeePolicy(1L, new AdminSystemFeeDtos.CreateTransactionFeePolicyRequest(
                "sys_v2", "Biểu phí Q4", BigDecimal.ZERO, BigDecimal.ZERO,
                new BigDecimal("0.03"), new BigDecimal("1000"), null, null, null, null
        ));

        assertThat(created.feePolicyId()).isEqualTo(15L);
        assertThat(created.version()).isEqualTo(2);
        assertThat(created.status()).isEqualTo("ACTIVE");

        verify(repository).retireActiveTransactionPolicies(now);
        verify(repository).recordAudit(eq(1L), eq("CREATE_TRANSACTION_FEE_POLICY"), eq("SYSTEM_FEE_POLICY"), eq(15L), any(), any(), eq(now));
        verify(repository).sendFeeUpdatedAdminNotification(eq(1L), eq(15L), contains("SYS_V2"), any(), eq(now));
    }
}
