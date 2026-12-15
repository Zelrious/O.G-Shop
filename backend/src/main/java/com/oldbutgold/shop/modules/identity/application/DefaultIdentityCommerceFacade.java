package com.oldbutgold.shop.modules.identity.application;

import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.AddressEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.AddressRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.EkycRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.SellerVerificationRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Component
@Transactional(readOnly = true)
public class DefaultIdentityCommerceFacade implements IdentityCommerceFacade {
    private final UserRepository userRepository;
    private final AddressRepository addressRepository;
    private final SellerVerificationRepository sellerVerificationRepository;
    private final EkycRepository ekycRepository;
    private final Clock clock;
    private final AccountAccessService accountAccess;

    public DefaultIdentityCommerceFacade(UserRepository userRepository,
                                        AddressRepository addressRepository,
                                        SellerVerificationRepository sellerVerificationRepository,
                                        EkycRepository ekycRepository,
                                        Clock clock, AccountAccessService accountAccess) {
        this.userRepository = userRepository;
        this.addressRepository = addressRepository;
        this.sellerVerificationRepository = sellerVerificationRepository;
        this.ekycRepository = ekycRepository;
        this.clock = clock;
        this.accountAccess = accountAccess;
    }

    private com.oldbutgold.shop.modules.identity.infrastructure.persistence.SellerEkycValidityRepository ekycValidity;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setEkycValidity(com.oldbutgold.shop.modules.identity.infrastructure.persistence.SellerEkycValidityRepository ekycValidity) {
        this.ekycValidity = ekycValidity;
    }

    @Override
    public boolean isUserVerified(long userId) {
        return ekycRepository.hasVerifiedProfile(userId);
    }
    @Override @Transactional(readOnly=true,noRollbackFor=RegistrationException.class)
    public void requirePurchaseAllowed(long buyerId,long sellerId,boolean requiresEkyc) {
        accountAccess.requireAllowed(buyerId,"BUY_ALL");
        if(accountAccess.restricted(sellerId,"NEW_TRANSACTIONS")) throw new RegistrationException("SELLER_UNAVAILABLE","Người bán hiện không nhận giao dịch mới. Vui lòng chọn sản phẩm khác.",409);
        // TASK-0158: Người bán hết hạn eKYC tạm ngưng bán mọi tin (cũ và mới) cho tới khi làm lại eKYC.
        if(ekycValidity!=null&&!ekycValidity.hasValidEkyc(sellerId)) throw new RegistrationException("SELLER_EKYC_EXPIRED","Người bán đang tạm ngưng bán để xác thực lại danh tính. Vui lòng quay lại sau hoặc chọn sản phẩm khác.",409);
        if(requiresEkyc) accountAccess.requireAllowed(buyerId,"BUY_EKYC");
    }

    @Override
    public Optional<UserSummary> getUserSummary(long userId) {
        return userRepository.findById(userId)
                .map(u -> new UserSummary(u.getId(), u.getFullName(), u.getEmail(), u.getPhoneNumber()));
    }

    @Override
    public Optional<AddressDto> getAddressById(long userId, long addressId) {
        return addressRepository.findByIdAndUserIdAndDeletedAtIsNull(addressId, userId)
                .map(this::toDto);
    }

    @Override
    public Optional<AddressDto> getDefaultAddress(long userId) {
        return addressRepository.findByUserIdAndIsDefaultTrueAndDeletedAtIsNull(userId)
                .map(this::toDto);
    }

    @Override
    public List<AddressDto> getUserAddresses(long userId) {
        return addressRepository.findByUserIdAndDeletedAtIsNullOrderByIsDefaultDescCreatedAtDesc(userId)
                .stream()
                .map(this::toDto)
                .toList();
    }

    @Override
    @Transactional
    public AddressDto createAddress(long userId, CreateAddressRequest request) {
        validateGhnCodes(request.ghnProvinceId(), request.ghnDistrictId(), request.ghnWardCode());

        Instant now = clock.instant();
        List<AddressEntity> existing = addressRepository.findByUserIdAndDeletedAtIsNullOrderByIsDefaultDescCreatedAtDesc(userId);
        boolean shouldBeDefault = request.isDefault() || existing.isEmpty();

        if (shouldBeDefault && !existing.isEmpty()) {
            addressRepository.findByUserIdAndIsDefaultTrueAndDeletedAtIsNull(userId)
                    .ifPresent(curr -> {
                        curr.setDefault(false);
                        addressRepository.save(curr);
                    });
        }

        AddressEntity entity = new AddressEntity(
                userId,
                request.recipientName().trim(),
                request.phoneNumber().trim(),
                request.province().trim(),
                request.district().trim(),
                request.ward().trim(),
                request.detailAddress().trim(),
                request.ghnProvinceId(),
                request.ghnDistrictId(),
                request.ghnWardCode() != null ? request.ghnWardCode().trim() : null,
                shouldBeDefault,
                now
        );
        AddressEntity saved = addressRepository.save(entity);
        return toDto(saved);
    }

    private static void validateGhnCodes(Integer provinceId, Integer districtId, String wardCode) {
        boolean anyProvided = provinceId != null || districtId != null || wardCode != null;
        if (!anyProvided) {
            return;
        }
        if (provinceId == null || provinceId <= 0) {
            throw new IllegalArgumentException("Mã tỉnh/thành GHN (ghnProvinceId) không hợp lệ.");
        }
        if (districtId == null || districtId <= 0) {
            throw new IllegalArgumentException("Mã quận/huyện GHN (ghnDistrictId) không hợp lệ.");
        }
        if (wardCode == null || wardCode.trim().isEmpty()) {
            throw new IllegalArgumentException("Mã phường/xã GHN (ghnWardCode) không được để trống.");
        }
    }

    private AddressDto toDto(AddressEntity e) {
        return new AddressDto(
                e.getId() != null ? e.getId() : 0L,
                e.getUserId(),
                e.getRecipientName(),
                e.getPhoneNumber(),
                e.getProvince(),
                e.getDistrict(),
                e.getWard(),
                e.getDetailAddress(),
                e.getGhnProvinceId(),
                e.getGhnDistrictId(),
                e.getGhnWardCode(),
                e.isDefault(),
                e.getCreatedAt()
        );
    }

    @Override
    @Transactional(readOnly = true)
    public void requireQuickAuthResult(long buyerId, java.util.UUID quickAuthResultId) {
        if (quickAuthResultId == null) {
            throw new IllegalArgumentException("Thao tác này yêu cầu xác thực nhanh khuôn mặt.");
        }
        var valid = ekycRepository.findValidQuickAuthResult(buyerId);
        if (valid.isEmpty() || !valid.get().resultId().equals(quickAuthResultId)) {
            throw new IllegalStateException("Kết quả xác thực khuôn mặt không hợp lệ hoặc đã hết hạn. Vui lòng quét lại khuôn mặt.");
        }
    }
}
