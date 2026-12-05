package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CartSellableQuantityTest {

    private static ProductEntity product(String workflowModel, String status, Integer quantityAvailable) {
        ProductEntity p = mock(ProductEntity.class);
        when(p.getWorkflowModel()).thenReturn(workflowModel);
        when(p.getStatus()).thenReturn(status);
        when(p.getQuantityAvailable()).thenReturn(quantityAvailable);
        return p;
    }

    @Test
    @DisplayName("TASK-0137: an active LEGACY_V14 listing is one item even if its counters say 10")
    void legacyActiveIsOneItem() {
        assertThat(CartService.sellableQuantity(product("LEGACY_V14", "ACTIVE", 10))).isEqualTo(1);
    }

    @Test
    @DisplayName("TASK-0137: a reserved or sold LEGACY_V14 listing has nothing left, whatever its counters say")
    void legacyReservedOrSoldIsZero() {
        assertThat(CartService.sellableQuantity(product("LEGACY_V14", "RESERVED", 10))).isZero();
        assertThat(CartService.sellableQuantity(product("LEGACY_V14", "SOLD", 10))).isZero();
    }

    @Test
    @DisplayName("TASK-0137: UC83 listings keep using their real quantity counters")
    void uc83UsesCounters() {
        assertThat(CartService.sellableQuantity(product("UC83", "ACTIVE", 3))).isEqualTo(3);
        assertThat(CartService.sellableQuantity(product("UC83", "ACTIVE", null))).isZero();
    }
}
