package com.oldbutgold.shop.modules.fulfillment.application;

/**
 * UC82 (TASK-0157): commerce gọi trước khi hủy một đơn Người bán đã tiếp nhận. Không phụ thuộc module commerce
 * để tránh vòng phụ thuộc bean.
 */
public interface OutboundShipmentCancellationFacade {

    enum Outcome {
        /** Đơn chưa có vận đơn chiều đi (hoặc vận đơn đã kết thúc thất bại trước đó). */
        NO_ACTIVE_SHIPMENT,
        /** Vận đơn chưa lấy hàng đã được hủy (gọi GHN nếu là vận đơn GHN). */
        CANCELLED_BEFORE_PICKUP
    }

    /**
     * Hủy vận đơn chiều đi khi ĐVVC chưa lấy hàng. Phải chạy trong transaction đã khóa đơn.
     *
     * @throws ShipmentAlreadyPickedUpException khi hàng đã được lấy/đang giao/đã giao
     * @throws CarrierCancellationFailedException khi GHN không xác nhận hủy
     */
    Outcome cancelBeforePickup(long orderId);

    class ShipmentAlreadyPickedUpException extends RuntimeException {
        public ShipmentAlreadyPickedUpException(String message) { super(message); }
    }

    class CarrierCancellationFailedException extends RuntimeException {
        public CarrierCancellationFailedException(String message, Throwable cause) { super(message, cause); }
    }
}
