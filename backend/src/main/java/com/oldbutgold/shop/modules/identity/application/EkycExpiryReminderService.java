package com.oldbutgold.shop.modules.identity.application;

import com.oldbutgold.shop.modules.identity.infrastructure.persistence.SellerEkycValidityRepository;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;

/**
 * TASK-0158: nhắc Người bán làm lại eKYC trước khi tham chiếu hết hạn (14 ngày, 3 ngày) và khi đã hết hạn. Mỗi mốc gửi
 * đúng một lần cho mỗi hồ sơ eKYC (khóa sự kiện thông báo theo mốc + hồ sơ, chống trùng ở outbox).
 */
@Service
public class EkycExpiryReminderService {

    static final Duration FIRST_REMINDER = Duration.ofDays(14);
    static final Duration FINAL_REMINDER = Duration.ofDays(3);
    /** Hồ sơ hết hạn quá lâu trước đó không gửi lại thông báo "đã hết hạn". */
    static final Duration EXPIRED_LOOKBACK = Duration.ofDays(30);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd/MM/yyyy").withZone(ZoneId.of("Asia/Ho_Chi_Minh"));

    private final SellerEkycValidityRepository validity;
    private final PlatformNotificationFacade notifications;
    private final Clock clock;

    public EkycExpiryReminderService(SellerEkycValidityRepository validity, PlatformNotificationFacade notifications, Clock clock) {
        this.validity = validity;
        this.notifications = notifications;
        this.clock = clock;
    }

    /** Quét và xếp hàng thông báo; trả số hồ sơ đã xét. */
    @Transactional
    public int scan() {
        Instant now = clock.instant();
        List<SellerEkycValidityRepository.ExpiringReference> refs =
                validity.sellerReferencesExpiringBetween(now.minus(EXPIRED_LOOKBACK), now.plus(FIRST_REMINDER));
        for (var ref : refs) {
            String date = DATE.format(ref.expiresAt());
            String key;
            String type;
            String title;
            String content;
            if (!ref.expiresAt().isAfter(now)) {
                key = "ekyc-expired:" + ref.profileId();
                type = "EKYC_EXPIRED";
                title = "Xác thực danh tính (eKYC) đã hết hạn";
                content = "eKYC của bạn đã hết hạn ngày " + date + ". Tin đăng đang tạm ngưng bán và bạn chưa đăng được tin mới. "
                        + "Hãy làm lại eKYC với đúng CCCD đã đăng ký; sau khi KTV duyệt, tin sẽ tự hiện lại trên chợ.";
            } else if (Duration.between(now, ref.expiresAt()).compareTo(FINAL_REMINDER) <= 0) {
                key = "ekyc-expiring-3:" + ref.profileId();
                type = "EKYC_EXPIRING";
                title = "eKYC sắp hết hạn";
                content = "eKYC của bạn hết hạn ngày " + date + ". Sau ngày này tin đăng sẽ tạm ngưng bán. Hãy làm lại eKYC ngay để không bị gián đoạn.";
            } else {
                key = "ekyc-expiring-14:" + ref.profileId();
                type = "EKYC_EXPIRING";
                title = "eKYC sắp hết hạn";
                content = "eKYC của bạn hết hạn ngày " + date + ". Hãy làm lại eKYC trước ngày này để tin đăng không bị tạm ngưng bán.";
            }
            notifications.enqueue(key, ref.userId(), List.of(new PlatformNotificationFacade.Notice(
                    ref.userId(), type, title, content, PlatformNotificationFacade.Destination.ACCOUNT_SELF, ref.userId(), 1)));
        }
        return refs.size();
    }
}
