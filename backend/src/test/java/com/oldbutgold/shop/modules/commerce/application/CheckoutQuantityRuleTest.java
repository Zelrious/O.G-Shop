package com.oldbutgold.shop.modules.commerce.application;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** TASK-0156: số món của một lần mua ngay. */
class CheckoutQuantityRuleTest {

    @Test
    void defaultsToOneAndAllowsUpToAvailable() {
        assertThat(CheckoutService.checkoutQuantity(null, false, 0)).isEqualTo(1);
        assertThat(CheckoutService.checkoutQuantity(1, true, 5)).isEqualTo(1);
        assertThat(CheckoutService.checkoutQuantity(3, false, 3)).isEqualTo(3);
    }

    @Test
    void negotiatedPriceBuysExactlyOneItem() {
        assertThatThrownBy(() -> CheckoutService.checkoutQuantity(2, true, 5))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("1 món");
    }

    @Test
    void cannotBuyMoreThanAvailableOrLessThanOne() {
        assertThatThrownBy(() -> CheckoutService.checkoutQuantity(4, false, 3))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(e.getReason()).isEqualTo("Chỉ còn 3 món có thể mua.");
                });
        assertThatThrownBy(() -> CheckoutService.checkoutQuantity(2, false, 0))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getReason()).isEqualTo("Sản phẩm đã hết hàng."));
        assertThatThrownBy(() -> CheckoutService.checkoutQuantity(0, false, 3)).isInstanceOf(IllegalArgumentException.class);
    }
}
