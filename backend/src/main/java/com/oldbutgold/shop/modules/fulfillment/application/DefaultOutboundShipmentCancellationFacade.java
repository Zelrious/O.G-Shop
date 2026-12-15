package com.oldbutgold.shop.modules.fulfillment.application;

import com.oldbutgold.shop.modules.fulfillment.infrastructure.client.GhnApiException;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.client.GhnClient;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.persistence.ShipmentEntity;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.persistence.ShipmentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;

/**
 * Hủy vận đơn chiều đi trước khi ĐVVC lấy hàng (UC82, TASK-0157).
 *
 * <p>Gọi GHN trong transaction đang khóa đơn và vận đơn: nếu GHN không xác nhận hủy thì ném lỗi để transaction
 * hủy đơn rollback, đơn giữ nguyên. Nếu GHN đã hủy mà DB rollback sau đó, vận đơn GHN không còn hiệu lực
 * nhưng đơn vẫn mở; Người bán tạo lại vận đơn hoặc Admin xử lý sự cố (đánh đổi đã chấp nhận vì không có
 * GHN thật để làm saga).</p>
 */
@Service
@Transactional(propagation = Propagation.MANDATORY)
public class DefaultOutboundShipmentCancellationFacade implements OutboundShipmentCancellationFacade {
    private static final Logger log = LoggerFactory.getLogger(DefaultOutboundShipmentCancellationFacade.class);
    static final String RAW_STATUS = "cancelled_before_pickup_uc82";

    private final ShipmentRepository shipmentRepository;
    private final GhnClient ghnClient;
    private final Clock clock;

    public DefaultOutboundShipmentCancellationFacade(ShipmentRepository shipmentRepository, GhnClient ghnClient, Clock clock) {
        this.shipmentRepository = shipmentRepository;
        this.ghnClient = ghnClient;
        this.clock = clock;
    }

    @Override
    public Outcome cancelBeforePickup(long orderId) {
        ShipmentEntity shipment = shipmentRepository.findByOrderIdForUpdate(orderId).orElse(null);
        if (shipment == null || ShipmentEntity.STATUS_FAILED.equals(shipment.getStatus())) {
            return Outcome.NO_ACTIVE_SHIPMENT;
        }
        if (!ShipmentEntity.STATUS_PENDING.equals(shipment.getStatus()) || shipment.getShippedAt() != null) {
            throw new ShipmentAlreadyPickedUpException(
                    "Hàng đã được bàn giao cho đơn vị vận chuyển nên không hủy trực tiếp được. "
                            + "Đơn sẽ được hủy và hoàn tiền khi hàng hoàn về, hoặc liên hệ hỗ trợ.");
        }

        boolean carrier = ShipmentEntity.DELIVERY_METHOD_CARRIER.equals(shipment.getDeliveryMethod());
        String code = shipment.getTrackingNumber();
        if (carrier && code != null && !code.isBlank()) {
            boolean ok;
            try {
                ok = ghnClient.cancelShippingOrder(code);
            } catch (GhnApiException e) {
                throw new CarrierCancellationFailedException(
                        "Chưa hủy được vận đơn " + code + " trên GHN: " + e.getMessage() + ". Vui lòng thử lại.", e);
            }
            if (!ok) {
                throw new CarrierCancellationFailedException(
                        "GHN không xác nhận hủy vận đơn " + code + ". Vui lòng thử lại sau.", null);
            }
        }

        Instant now = clock.instant();
        shipment.markFailed(RAW_STATUS, now);
        shipment.setAdminReviewRequired(false);
        shipment.setNextReconciliationAt(null);
        shipment.releaseClaim();
        shipmentRepository.saveAndFlush(shipment);
        log.info("UC82: đã hủy vận đơn chiều đi của đơn #{} trước khi lấy hàng (mã {}, phương thức {})",
                orderId, code, shipment.getDeliveryMethod());
        return Outcome.CANCELLED_BEFORE_PICKUP;
    }
}
