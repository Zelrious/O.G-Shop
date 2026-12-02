package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.api.AdminSystemFeeDtos;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.AdminSystemFeeRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
public class AdminSystemFeeService {

    private final AdminSystemFeeRepository repository;
    private final Clock clock;

    @Autowired
    public AdminSystemFeeService(AdminSystemFeeRepository repository) {
        this(repository, Clock.systemUTC());
    }

    public AdminSystemFeeService(AdminSystemFeeRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional(readOnly = true)
    public AdminSystemFeeDtos.SystemFeesOverviewResponse getOverview() {
        Instant now = clock.instant();
        List<AdminSystemFeeDtos.ListingFeePolicyResponse> listingPolicies = repository.findAllListingFeePolicies()
                .stream()
                .map(row -> toListingResponse(row, now))
                .toList();

        AdminSystemFeeDtos.ListingFeePolicyResponse activeListing = listingPolicies.stream()
                .filter(p -> "ACTIVE".equals(p.phase()))
                .findFirst()
                .orElse(listingPolicies.isEmpty() ? null : listingPolicies.getFirst());

        List<AdminSystemFeeDtos.TransactionFeePolicyResponse> txPolicies = repository.findAllTransactionFeePolicies()
                .stream()
                .map(this::toTransactionResponse)
                .toList();

        AdminSystemFeeDtos.TransactionFeePolicyResponse activeTx = txPolicies.stream()
                .filter(p -> "ACTIVE".equals(p.status()))
                .findFirst()
                .orElse(txPolicies.isEmpty() ? null : txPolicies.getFirst());

        return new AdminSystemFeeDtos.SystemFeesOverviewResponse(
                activeListing,
                listingPolicies,
                activeTx,
                txPolicies
        );
    }

    /**
     * UC72 (BR-UC72-03) + UC50:
     * Tạo phiên bản biểu phí đăng tin kế tiếp có thời điểm hiệu lực trong tương lai,
     * tuyệt đối không sửa/xóa bản ghi lịch sử (phù hợp trigger og_guard_fee_policy của V16).
     */
    @Transactional
    public AdminSystemFeeDtos.ListingFeePolicyResponse createListingFeePolicy(
            Long actorId,
            AdminSystemFeeDtos.CreateListingFeePolicyRequest request
    ) {
        Instant now = clock.instant();
        String code = request.policyCode().trim().toUpperCase(Locale.ROOT);
        if (code.isEmpty()) {
            throw new IllegalArgumentException("Mã biểu phí đăng tin không được để trống.");
        }
        if (request.thresholdAmount() == null || request.thresholdAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("Ngưỡng giá niêm yết phải lớn hơn 0.");
        }
        if (request.fixedBelow() == null || request.fixedBelow().compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("Mức phí cố định dưới ngưỡng phải >= 0.");
        }
        if (request.rateAtOrAbove() == null
                || request.rateAtOrAbove().compareTo(BigDecimal.ZERO) < 0
                || request.rateAtOrAbove().compareTo(BigDecimal.ONE) > 0) {
            throw new IllegalArgumentException("Tỷ lệ phí từ ngưỡng trở lên phải nằm trong đoạn [0, 1].");
        }
        if (request.effectiveFrom() == null || !request.effectiveFrom().isAfter(now)) {
            throw new IllegalArgumentException(
                    "Thời điểm hiệu lực của biểu phí đăng tin mới phải nằm trong tương lai (BR-UC72-03)."
            );
        }
        if (repository.existsListingPolicyCode(code)) {
            throw new IllegalStateException("Mã biểu phí đăng tin đã tồn tại: " + code);
        }

        // Kiểm tra không chồng lấp với các phiên bản đã lên lịch sau mốc effectiveFrom
        List<AdminSystemFeeRepository.ListingFeePolicyRow> existing = repository.findAllListingFeePolicies();
        boolean hasScheduledAfter = existing.stream()
                .anyMatch(p -> !p.effectiveFrom().isBefore(request.effectiveFrom()));
        if (hasScheduledAfter) {
            throw new IllegalStateException(
                    "Đã có phiên bản biểu phí đăng tin có hiệu lực từ hoặc sau thời điểm " + request.effectiveFrom()
            );
        }

        repository.closeOpenListingFeePoliciesAt(request.effectiveFrom());
        Long policyId = repository.insertListingFeePolicy(
                code,
                request.thresholdAmount(),
                request.fixedBelow(),
                request.rateAtOrAbove(),
                request.effectiveFrom(),
                actorId
        );

        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("policyCode", code);
        newValues.put("thresholdAmount", request.thresholdAmount());
        newValues.put("fixedBelow", request.fixedBelow());
        newValues.put("rateAtOrAbove", request.rateAtOrAbove());
        newValues.put("effectiveFrom", request.effectiveFrom().toString());
        repository.recordAudit(actorId, "CREATE_LISTING_FEE_POLICY", "LISTING_FEE_POLICY", policyId, Map.of(), newValues, now);

        // UC50: Thông báo xác nhận cho Admin đã cập nhật biểu phí
        String ratePct = request.rateAtOrAbove().multiply(BigDecimal.valueOf(100)).stripTrailingZeros().toPlainString();
        repository.sendFeeUpdatedAdminNotification(
                actorId,
                policyId,
                "Đã ban hành biểu phí đăng tin mới: " + code,
                "Biểu phí đăng tin " + code + " (dưới " + request.thresholdAmount().toPlainString()
                        + " VNĐ thu " + request.fixedBelow().toPlainString() + " VNĐ; từ ngưỡng trở lên thu "
                        + ratePct + "%) sẽ có hiệu lực từ " + request.effectiveFrom() + ". Phí lịch sử của tin cũ được giữ nguyên.",
                now
        );

        return new AdminSystemFeeDtos.ListingFeePolicyResponse(
                policyId,
                code,
                request.thresholdAmount(),
                request.fixedBelow(),
                request.rateAtOrAbove(),
                request.effectiveFrom(),
                null,
                actorId,
                null,
                "SCHEDULED"
        );
    }

    /**
     * Ban hành phiên bản biểu phí giao dịch đơn hàng mới (system_fee_policies) + Audit UC77 + Thông báo UC50.
     */
    @Transactional
    public AdminSystemFeeDtos.TransactionFeePolicyResponse createTransactionFeePolicy(
            Long actorId,
            AdminSystemFeeDtos.CreateTransactionFeePolicyRequest request
    ) {
        Instant now = clock.instant();
        String code = request.policyCode().trim().toUpperCase(Locale.ROOT);
        String name = request.policyName().trim();
        if (code.isEmpty() || name.isEmpty()) {
            throw new IllegalArgumentException("Mã và tên biểu phí giao dịch không được để trống.");
        }
        validateFeeRate(request.buyerFeeRate(), "Tỷ lệ phí người mua");
        validateFeeRate(request.sellerFeeRate(), "Tỷ lệ phí người bán");
        validateNonNegative(request.buyerFixedFee(), "Phí cố định người mua");
        validateNonNegative(request.sellerFixedFee(), "Phí cố định người bán");
        validateMinMax(request.minimumBuyerFee(), request.maximumBuyerFee(), "người mua");
        validateMinMax(request.minimumSellerFee(), request.maximumSellerFee(), "người bán");

        if (repository.existsTransactionPolicyCode(code)) {
            throw new IllegalStateException("Mã biểu phí giao dịch đã tồn tại: " + code);
        }

        int nextVersion = repository.nextTransactionPolicyVersion();
        repository.retireActiveTransactionPolicies(now);
        Long feePolicyId = repository.insertTransactionFeePolicy(
                code,
                name,
                request.buyerFeeRate(),
                request.buyerFixedFee(),
                request.sellerFeeRate(),
                request.sellerFixedFee(),
                request.minimumBuyerFee(),
                request.maximumBuyerFee(),
                request.minimumSellerFee(),
                request.maximumSellerFee(),
                nextVersion,
                now,
                actorId
        );

        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("policyCode", code);
        newValues.put("policyName", name);
        newValues.put("version", nextVersion);
        newValues.put("buyerFeeRate", request.buyerFeeRate());
        newValues.put("buyerFixedFee", request.buyerFixedFee());
        newValues.put("sellerFeeRate", request.sellerFeeRate());
        newValues.put("sellerFixedFee", request.sellerFixedFee());
        repository.recordAudit(actorId, "CREATE_TRANSACTION_FEE_POLICY", "SYSTEM_FEE_POLICY", feePolicyId, Map.of(), newValues, now);

        String sellerPct = request.sellerFeeRate().multiply(BigDecimal.valueOf(100)).stripTrailingZeros().toPlainString();
        String buyerPct = request.buyerFeeRate().multiply(BigDecimal.valueOf(100)).stripTrailingZeros().toPlainString();
        repository.sendFeeUpdatedAdminNotification(
                actorId,
                feePolicyId,
                "Đã kích hoạt biểu phí giao dịch phiên bản v" + nextVersion + " (" + code + ")",
                "Biểu phí giao dịch " + name + " (Phí người mua: " + buyerPct + "% + " + request.buyerFixedFee().toPlainString()
                        + " VNĐ; Phí người bán: " + sellerPct + "% + " + request.sellerFixedFee().toPlainString()
                        + " VNĐ) có hiệu lực từ " + now + ". Không thay đổi phí của đơn hàng đã tạo trước đó.",
                now
        );

        return new AdminSystemFeeDtos.TransactionFeePolicyResponse(
                feePolicyId,
                code,
                name,
                request.buyerFeeRate(),
                request.buyerFixedFee(),
                request.sellerFeeRate(),
                request.sellerFixedFee(),
                request.minimumBuyerFee(),
                request.maximumBuyerFee(),
                request.minimumSellerFee(),
                request.maximumSellerFee(),
                "VND",
                "ACTIVE",
                nextVersion,
                now,
                null,
                now,
                actorId,
                null
        );
    }

    private AdminSystemFeeDtos.ListingFeePolicyResponse toListingResponse(
            AdminSystemFeeRepository.ListingFeePolicyRow row,
            Instant now
    ) {
        String phase;
        if (row.effectiveFrom().isAfter(now)) {
            phase = "SCHEDULED";
        } else if (row.effectiveUntil() != null && !row.effectiveUntil().isAfter(now)) {
            phase = "EXPIRED";
        } else {
            phase = "ACTIVE";
        }
        return new AdminSystemFeeDtos.ListingFeePolicyResponse(
                row.policyId(),
                row.policyCode(),
                row.thresholdAmount(),
                row.fixedBelow(),
                row.rateAtOrAbove(),
                row.effectiveFrom(),
                row.effectiveUntil(),
                row.createdBy(),
                row.createdByName(),
                phase
        );
    }

    private AdminSystemFeeDtos.TransactionFeePolicyResponse toTransactionResponse(
            AdminSystemFeeRepository.TransactionFeePolicyRow row
    ) {
        return new AdminSystemFeeDtos.TransactionFeePolicyResponse(
                row.feePolicyId(),
                row.policyCode(),
                row.policyName(),
                row.buyerFeeRate(),
                row.buyerFixedFee(),
                row.sellerFeeRate(),
                row.sellerFixedFee(),
                row.minimumBuyerFee(),
                row.maximumBuyerFee(),
                row.minimumSellerFee(),
                row.maximumSellerFee(),
                row.currency(),
                row.status(),
                row.version(),
                row.effectiveFrom(),
                row.effectiveTo(),
                row.createdAt(),
                row.createdBy(),
                row.createdByName()
        );
    }

    private void validateFeeRate(BigDecimal rate, String label) {
        if (rate == null || rate.compareTo(BigDecimal.ZERO) < 0 || rate.compareTo(BigDecimal.ONE) > 0) {
            throw new IllegalArgumentException(label + " phải nằm trong đoạn [0, 1].");
        }
    }

    private void validateNonNegative(BigDecimal value, String label) {
        if (value == null || value.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException(label + " phải >= 0.");
        }
    }

    private void validateMinMax(BigDecimal min, BigDecimal max, String roleLabel) {
        if (min != null && min.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("Phí tối thiểu " + roleLabel + " phải >= 0.");
        }
        if (max != null && max.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("Phí tối đa " + roleLabel + " phải >= 0.");
        }
        if (min != null && max != null && min.compareTo(max) > 0) {
            throw new IllegalArgumentException("Phí tối thiểu " + roleLabel + " không được lớn hơn phí tối đa.");
        }
    }
}
