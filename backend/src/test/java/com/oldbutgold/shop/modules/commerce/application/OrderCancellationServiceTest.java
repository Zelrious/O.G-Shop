package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.catalog.application.CatalogCommerceFacade;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade.CancellationRefundResult;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class OrderCancellationServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-09T10:00:00Z");
    private static final long BUYER = 10L, SELLER = 20L, ORDER = 1L, PRODUCT = 50L;

    private OrderRepository orders;
    private OrderItemRepository items;
    private CatalogCommerceFacade catalog;
    private OrderCancellationRefundFacade refunds;
    private OrderNotificationFacade notices;
    private OrderCancellationService service;

    @BeforeEach
    void setUp() {
        orders = mock(OrderRepository.class);
        items = mock(OrderItemRepository.class);
        catalog = mock(CatalogCommerceFacade.class);
        refunds = mock(OrderCancellationRefundFacade.class);
        notices = mock(OrderNotificationFacade.class);
        TransactionTemplate tx = mock(TransactionTemplate.class);
        when(tx.execute(any())).thenAnswer(inv -> ((TransactionCallback<?>) inv.getArgument(0)).doInTransaction(null));
        service = new OrderCancellationService(orders, items, catalog, refunds, tx, Clock.fixed(NOW, ZoneOffset.UTC));
        service.setOrderNotifications(notices);
        OrderItemEntity item = mock(OrderItemEntity.class);
        when(item.getProductId()).thenReturn(PRODUCT);
        when(items.findByOrderId(ORDER)).thenReturn(List.of(item));
        when(refunds.refundCancelledOrder(ORDER)).thenReturn(new CancellationRefundResult(new BigDecimal("120000"), 500L, false));
    }

    private OrderEntity paidOrder(Instant paidAt) throws Exception {
        OrderEntity o = new OrderEntity(UUID.randomUUID(), BUYER, SELLER, null, "A", "0901234567", "HCM", "Q1", "P1", "1 Le Loi",
                new BigDecimal("120000"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, new BigDecimal("120000"),
                BigDecimal.ZERO, BigDecimal.ZERO, "PLATFORM", new BigDecimal("120000"), paidAt.plusSeconds(3600), paidAt);
        Field id = OrderEntity.class.getDeclaredField("id");
        id.setAccessible(true);
        id.set(o, ORDER);
        o.markPaidHeld(paidAt);
        when(orders.findByIdForUpdate(ORDER)).thenReturn(Optional.of(o));
        return o;
    }

    @Test
    @DisplayName("Người mua hủy: ghi CANCELLED + flush trước khi hoàn, nhả hàng, báo UC39 và UC40")
    void buyerCancelFlushesThenRefundsReleasesAndNotifies() throws Exception {
        OrderEntity o = paidOrder(NOW.minusSeconds(600));

        var res = service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.BUYER, BUYER, "  Đổi ý  ");

        assertThat(res.status()).isEqualTo("CANCELLED");
        assertThat(res.message()).contains("Đã hoàn 120.000 đ").contains("500 xu");
        assertThat(o.getCancellationReason()).isEqualTo("Đổi ý");
        var order = inOrder(orders, refunds, catalog);
        order.verify(orders).saveAndFlush(o);
        order.verify(refunds).refundCancelledOrder(ORDER);
        order.verify(catalog).releaseProductReservation(eq(PRODUCT), eq(ORDER), any());
        verify(notices).statusChanged(ORDER, "CANCELLED", "Đổi ý");
        verify(notices).refundConfirmed(ORDER, "UC82-CANCEL", new BigDecimal("120000"), 500L);
    }

    @Test
    @DisplayName("Đơn đã hủy: trả kết quả cũ, không hoàn/nhả/báo lần hai")
    void alreadyCancelledIsReplay() throws Exception {
        OrderEntity o = paidOrder(NOW.minusSeconds(600));
        o.cancel("trước đó", NOW);

        var res = service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.BUYER, BUYER, null);

        assertThat(res.message()).contains("trước đó");
        verifyNoInteractions(refunds, catalog, notices);
    }

    @Test
    @DisplayName("Người lạ bị từ chối; Người bán phải nêu lý do; đã tiếp nhận thì 409")
    void negativePaths() throws Exception {
        OrderEntity o = paidOrder(NOW.minusSeconds(600));
        assertThatThrownBy(() -> service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.BUYER, 99L, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.SELLER, BUYER, "x"))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.SELLER, SELLER, " "))
                .isInstanceOf(IllegalArgumentException.class);
        o.confirmBySeller(NOW);
        assertThatThrownBy(() -> service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.BUYER, BUYER, null))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
        verify(refunds, never()).refundCancelledOrder(anyLong());
        assertThatThrownBy(() -> service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.SYSTEM, null, null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("Người bán từ chối: lý do có tiền tố, thông điệp từ chối")
    void sellerRejectPrefixesReason() throws Exception {
        OrderEntity o = paidOrder(NOW.minusSeconds(600));
        var res = service.cancelPaidOrder(ORDER, OrderCancellationService.Actor.SELLER, SELLER, "Hết hàng");
        assertThat(res.message()).startsWith("Đã từ chối nhận đơn.");
        assertThat(o.getCancellationReason()).isEqualTo("Người bán từ chối nhận đơn: Hết hàng");
    }

    @Test
    @DisplayName("Quét quá hạn: chỉ hủy khi đã quá hạn kiểm lại dưới khóa; đơn chưa tới hạn bị bỏ qua")
    void overdueScanRechecksUnderLock() throws Exception {
        when(orders.findOverdueSellerAcceptOrderIds(eq(NOW), any())).thenReturn(List.of(ORDER));

        OrderEntity notYet = paidOrder(NOW.minus(Duration.ofDays(1))); // hạn còn 1 ngày
        assertThat(service.cancelOverdueSellerAcceptance()).isZero();
        assertThat(notYet.getStatus()).isEqualTo("PAID_HELD");
        verifyNoInteractions(refunds);

        OrderEntity overdue = paidOrder(NOW.minus(Duration.ofDays(3)));
        assertThat(service.cancelOverdueSellerAcceptance()).isEqualTo(1);
        assertThat(overdue.getStatus()).isEqualTo("CANCELLED");
        assertThat(overdue.getCancellationReason()).contains("quá 2 ngày");
    }

    @Test
    @DisplayName("Quét quá hạn: một đơn lỗi không chặn lượt quét")
    void overdueScanSurvivesFailure() throws Exception {
        when(orders.findOverdueSellerAcceptOrderIds(eq(NOW), any())).thenReturn(List.of(ORDER));
        paidOrder(NOW.minus(Duration.ofDays(3)));
        when(refunds.refundCancelledOrder(ORDER)).thenThrow(new IllegalStateException("boom"));
        assertThat(service.cancelOverdueSellerAcceptance()).isZero();
    }
}
