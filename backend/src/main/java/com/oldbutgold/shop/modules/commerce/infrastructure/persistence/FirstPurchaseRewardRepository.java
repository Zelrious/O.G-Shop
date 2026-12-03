package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * UC22 BR-UC22-01 & BR-UC22-07:
 * Awards +3,000 xu once per buyer account upon the first validly completed purchase order.
 *
 * <p>Requires the caller to run inside an active transaction AFTER the order status has been
 * flushed to {@code COMPLETED} in the database (enforced by {@code og_apply_reward_entry}).
 */
@Repository
public class FirstPurchaseRewardRepository {
    private static final Logger log = LoggerFactory.getLogger(FirstPurchaseRewardRepository.class);

    public static final long FIRST_PURCHASE_REWARD_COINS = 3000L;
    public static final String DEFAULT_CANONICAL_POLICY_CODE = "REWARD_CHECKOUT_STANDARD";

    private final JdbcTemplate jdbc;

    @Value("${app.reward.canonical-policy-code:REWARD_CHECKOUT_STANDARD}")
    private String configuredPolicyCode = DEFAULT_CANONICAL_POLICY_CODE;

    public FirstPurchaseRewardRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void setConfiguredPolicyCode(String configuredPolicyCode) {
        this.configuredPolicyCode = configuredPolicyCode;
    }

    /**
     * Grants +3,000 xu via {@code CREDIT_COMPLETION} if and only if this buyer has never received
     * a {@code CREDIT_COMPLETION} entry before.
     *
     * @return {@code true} if +3,000 xu was newly credited; {@code false} if already rewarded,
     *         unsupported database dialect (H2 unit test), or canonical policy not provisioned.
     */
    public boolean grantIfEligible(long buyerId, long orderId) {
        if (jdbc == null || !isPostgreSql()) {
            return false;
        }

        // Serialize concurrent order completions for the same buyer so the once-per-account rule holds.
        List<Long> lockedUsers = jdbc.queryForList(
                "SELECT user_id FROM public.users WHERE user_id = ? FOR UPDATE",
                Long.class,
                buyerId
        );
        if (lockedUsers.isEmpty()) {
            return false;
        }

        Long alreadyCredited = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE user_id = ? AND entry_type = 'CREDIT_COMPLETION'",
                Long.class,
                buyerId
        );
        if (alreadyCredited != null && alreadyCredited > 0L) {
            return false;
        }

        Long policyId = resolvePolicyId();
        if (policyId == null) {
            log.warn("Skipped UC22 first-purchase reward for buyer #{} order #{}: no reward policy provisioned in og_compat.reward_policies.",
                    buyerId, orderId);
            return false;
        }

        Long accountCount = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?",
                Long.class,
                buyerId
        );
        if (accountCount == null || accountCount == 0L) {
            jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?)", buyerId);
        }

        String commandKey = "FIRST_PURCHASE:" + buyerId;
        Long existingByKey = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE command_key = ?",
                Long.class,
                commandKey
        );
        if (existingByKey != null && existingByKey > 0L) {
            return false;
        }

        jdbc.update("""
                INSERT INTO og_compat.reward_ledger(
                    entry_id, user_id, policy_id, entry_type, points_delta, order_id, reason, command_key
                ) VALUES (?, ?, ?, 'CREDIT_COMPLETION', ?, ?, ?, ?)
                """,
                UUID.randomUUID(),
                buyerId,
                policyId,
                FIRST_PURCHASE_REWARD_COINS,
                orderId,
                "UC22: Thưởng mua hàng lần đầu hoàn tất đơn #" + orderId,
                commandKey
        );
        log.info("UC22 BR-UC22-07: Credited +{} xu (CREDIT_COMPLETION) to buyer #{} for first completed order #{}.",
                FIRST_PURCHASE_REWARD_COINS, buyerId, orderId);
        return true;
    }

    private Long resolvePolicyId() {
        String code = resolveCanonicalCode();
        List<Long> preferred = jdbc.queryForList(
                "SELECT policy_id FROM og_compat.reward_policies WHERE policy_code = ? ORDER BY policy_id ASC LIMIT 1",
                Long.class,
                code
        );
        if (!preferred.isEmpty()) {
            return preferred.getFirst();
        }
        List<Long> fallback = jdbc.queryForList(
                "SELECT policy_id FROM og_compat.reward_policies ORDER BY policy_id ASC LIMIT 1",
                Long.class
        );
        return fallback.isEmpty() ? null : fallback.getFirst();
    }

    private String resolveCanonicalCode() {
        String env = System.getenv("REWARD_CANONICAL_POLICY_CODE");
        if (env != null && !env.isBlank()) {
            return env.trim();
        }
        String sysProp = System.getProperty("app.reward.canonical-policy-code");
        if (sysProp != null && !sysProp.isBlank()) {
            return sysProp.trim();
        }
        if (configuredPolicyCode != null && !configuredPolicyCode.isBlank()) {
            return configuredPolicyCode.trim();
        }
        return DEFAULT_CANONICAL_POLICY_CODE;
    }

    private boolean isPostgreSql() {
        try {
            Boolean pg = jdbc.execute((ConnectionCallback<Boolean>) con -> {
                if (con == null || con.getMetaData() == null) {
                    return false;
                }
                String name = con.getMetaData().getDatabaseProductName();
                return name != null && name.toLowerCase(Locale.ROOT).contains("postgresql");
            });
            return Boolean.TRUE.equals(pg);
        } catch (Exception ex) {
            return false;
        }
    }
}
