package com.oldbutgold.shop.modules.identity.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.identity.api.TwoFactorSettingsDtos;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.AuthFlowRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@DirtiesContext
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("UC09 — Email 2FA Settings PostgreSQL & HTTP Acceptance")
class Uc09EmailTwoFactorSettingsPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("app.google.client-id", () -> "test-client.apps.googleusercontent.com");
    }

    @TestConfiguration
    static class TimeConfig {
        @Bean
        @Primary
        TestClock uc09TestClock() {
            return new TestClock();
        }
    }

    static class TestClock extends Clock {
        volatile Instant time = Instant.now();

        void reset() {
            time = Instant.now();
        }

        void advanceSeconds(long seconds) {
            time = time.plusSeconds(seconds);
        }

        @Override
        public Instant instant() {
            return time;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private AuthFlowService authFlowService;

    @Autowired
    private TwoFactorSettingsService twoFactorSettingsService;

    @MockitoSpyBean
    private AuthFlowRepository authFlowRepository;

    private volatile BiConsumer<String, Boolean> lockHook;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtEncoder jwtEncoder;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private TestClock clock;

    @MockitoBean
    private RegistrationEmailPort mail;

    @MockitoBean
    private GoogleIdentityPort google;

    private final Map<String, String> capturedCodes = new ConcurrentHashMap<>();
    private long ktvReviewerId;

    @BeforeEach
    void setup() {
        clock.reset();
        capturedCodes.clear();
        lockHook = null;
        doAnswer(inv -> {
            capturedCodes.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(mail).sendAuthCode(anyString(), anyString(), any(), anyString());
        doAnswer(inv -> {
            String key = inv.getArgument(0);
            BiConsumer<String, Boolean> hook = lockHook;
            if (hook != null) {
                hook.accept(key, false);
            }
            Object result = inv.callRealMethod();
            if (hook != null) {
                hook.accept(key, true);
            }
            return result;
        }).when(authFlowRepository).lock(anyString());
        ktvReviewerId = createUser("uc09_reviewer_" + UUID.randomUUID() + "@example.test", "KTV");
    }

    private long createUser(String email, String roleName) {
        String encoded = passwordEncoder.encode("Password123@");
        Long userId = jdbc.queryForObject("""
                INSERT INTO og_compat.users(email, password_hash, full_name, status, email_verified_at)
                VALUES (?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING user_id
                """, Long.class, email, encoded, "Test " + roleName);
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?", userId, roleName);
        return userId;
    }

    private UUID seedValidEkycAndFaceAuth(long userId, Instant expiresAt) {
        Long profileId = jdbc.queryForObject(
                "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id",
                Long.class, userId);
        String digest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
        jdbc.update(
                "INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                digest, userId, profileId);
        Long referenceAssetId = null;
        for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
            Long aid = jdbc.queryForObject(
                    "INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months') RETURNING asset_id",
                    Long.class, profileId, type, "private/uc09/" + UUID.randomUUID(), digest);
            if ("REFERENCE".equals(type)) {
                referenceAssetId = aid;
            }
        }
        jdbc.update(
                "UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?",
                digest, profileId);
        jdbc.update(
                "INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)",
                profileId, ktvReviewerId, "DEC-UC09-" + UUID.randomUUID());
        UUID sessionId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO og_compat.quick_auth_sessions(session_id, user_id, profile_id, reference_asset_id, expires_at, command_key)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '5 minutes', ?)
                """, sessionId, userId, profileId, referenceAssetId, "UC08-S:" + sessionId);
        jdbc.update("""
                INSERT INTO og_compat.quick_auth_attempts(attempt_id, session_id, result, command_key)
                VALUES (?, ?, 'MATCH', ?)
                """, UUID.randomUUID(), sessionId, "UC08-A:" + sessionId);
        UUID resultId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO og_compat.quick_auth_results(result_id, session_id, user_id, profile_id, reference_asset_id, matched_at, expires_at, command_key)
                SELECT ?, ?, ?, ?, ?, attempted_at, ?, ?
                FROM og_compat.quick_auth_attempts
                WHERE session_id = ? AND result = 'MATCH'
                """, resultId, sessionId, userId, profileId, referenceAssetId, Timestamp.from(expiresAt), "UC08-R:" + resultId, sessionId);
        return resultId;
    }

    private String bearerFor(long userId) {
        UserEntity user = userRepository.findById(userId).orElseThrow();
        List<String> roles = user.getRoles().stream().map(r -> r.getRoleName()).toList();
        Instant now = Instant.now();
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer("og-shop")
                .issuedAt(now)
                .expiresAt(now.plusSeconds(7200))
                .subject(String.valueOf(userId))
                .claim("email", user.getEmail())
                .claim("roles", roles)
                .claim("cv", user.getCredentialVersion())
                .build();
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).type("JWT").build();
        return "Bearer " + jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }

    private String wrongCode(String email) {
        return "000000".equals(capturedCodes.get(email)) ? "000001" : "000000";
    }

    @Test
    @DisplayName("1. Authorization: guest gets 401, KTV and Admin get 403 on all /api/v1/profile/security/2fa endpoints")
    void accessControl_onlyBuyerAndSellerAllowed() throws Exception {
        long ktvId = createUser("uc09_ktv_" + UUID.randomUUID() + "@example.test", "KTV");
        long adminId = createUser("uc09_admin_" + UUID.randomUUID() + "@example.test", "ADMIN");

        mockMvc.perform(get("/api/v1/profile/security/2fa")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isUnauthorized());

        for (long staffId : List.of(ktvId, adminId)) {
            String token = bearerFor(staffId);
            mockMvc.perform(get("/api/v1/profile/security/2fa").header("Authorization", token))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + UUID.randomUUID() + "\"}"))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + UUID.randomUUID()
                                    + "\",\"challengeId\":\"" + UUID.randomUUID() + "\",\"code\":\"123456\"}"))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post("/api/v1/profile/security/2fa/cancel")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"challengeId\":\"" + UUID.randomUUID() + "\"}"))
                    .andExpect(status().isForbidden());
        }
    }

    @Test
    @DisplayName("2. Buyer & Seller enable/disable 2FA with audit + DB persistence; password & Google login enforce 2FA only while enabled")
    void buyerAndSeller_enableDisable_andLoginEnforcementForPasswordAndGoogle() throws Exception {
        for (String role : List.of("BUYER", "SELLER")) {
            String email = "uc09_" + role.toLowerCase() + "_" + UUID.randomUUID() + "@example.test";
            long userId = createUser(email, role);
            UUID faceResultId = seedValidEkycAndFaceAuth(userId, clock.instant().plusSeconds(3600));
            String token = bearerFor(userId);
            String googleSub = "google-sub-" + UUID.randomUUID();
            authFlowRepository.linkGoogle(userId, googleSub);

            // Initial status: disabled, valid eKYC & face auth
            mockMvc.perform(get("/api/v1/profile/security/2fa").header("Authorization", token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.enabled").value(false))
                    .andExpect(jsonPath("$.hasValidEkyc").value(true))
                    .andExpect(jsonPath("$.hasValidFaceAuth").value(true))
                    .andExpect(jsonPath("$.validQuickAuthResultId").value(faceResultId.toString()));

            // Request OTP for ENABLE
            String otpRes = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceResultId + "\"}"))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.targetEnabled").value(true))
                    .andReturn().getResponse().getContentAsString();
            UUID enableChallengeId = UUID.fromString(objectMapper.readTree(otpRes).get("challengeId").asText());
            String enableCode = capturedCodes.get(email);
            assertThat(enableCode).isNotBlank();

            // Confirm ENABLE
            mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceResultId
                                    + "\",\"challengeId\":\"" + enableChallengeId + "\",\"code\":\"" + enableCode + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.enabled").value(true))
                    .andExpect(jsonPath("$.verifiedAt").isNotEmpty());

            // Verify PostgreSQL state + consumed OTP + ENABLE_EMAIL_2FA audit log
            assertThat(authFlowRepository.twoFactor(userId)).isTrue();
            assertThat(jdbc.queryForObject("SELECT state FROM public.auth_challenges WHERE challenge_id = ?", String.class, enableChallengeId))
                    .isEqualTo("CONSUMED");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM og_compat.audit_logs WHERE user_id = ? AND action = 'ENABLE_EMAIL_2FA' AND entity_type = 'USER_SECURITY_SETTINGS'",
                    Integer.class, userId)).isEqualTo(1);

            // Reusing consumed OTP must fail (400)
            mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceResultId
                                    + "\",\"challengeId\":\"" + enableChallengeId + "\",\"code\":\"" + enableCode + "\"}"))
                    .andExpect(status().isConflict());

            // Password login while enabled: 202 OTP_REQUIRED, NO Set-Cookie, NO accessToken until OTP verified
            capturedCodes.clear();
            String pwdLogin = mockMvc.perform(post("/api/v1/auth/login")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"" + email + "\",\"password\":\"Password123@\"}"))
                    .andExpect(status().isAccepted())
                    .andExpect(header().doesNotExist("Set-Cookie"))
                    .andExpect(jsonPath("$.accessToken").doesNotExist())
                    .andExpect(jsonPath("$.status").value("OTP_REQUIRED"))
                    .andReturn().getResponse().getContentAsString();
            UUID loginChallengeId = UUID.fromString(objectMapper.readTree(pwdLogin).get("challengeId").asText());
            String loginCode = capturedCodes.get(email);
            assertThat(loginCode).isNotBlank();

            mockMvc.perform(post("/api/v1/auth/login/verify")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"challengeId\":\"" + loginChallengeId + "\",\"code\":\"" + loginCode + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessToken").isNotEmpty());

            // Google login while enabled (integration via mocked GoogleIdentityPort): requires 2FA OTP before session
            clock.advanceSeconds(120);
            capturedCodes.clear();
            UUID nonce = authFlowService.googleNonce("127.0.0.1");
            when(google.verify("mock-google-id-token-" + userId, nonce))
                    .thenReturn(new AuthFlowService.GoogleProfile(googleSub, email, "Test " + role));
            String googleLogin = mockMvc.perform(post("/api/v1/auth/google")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"nonceId\":\"" + nonce + "\",\"credential\":\"mock-google-id-token-" + userId + "\"}"))
                    .andExpect(status().isAccepted())
                    .andExpect(header().doesNotExist("Set-Cookie"))
                    .andExpect(jsonPath("$.accessToken").doesNotExist())
                    .andExpect(jsonPath("$.status").value("OTP_REQUIRED"))
                    .andReturn().getResponse().getContentAsString();
            UUID googleChallengeId = UUID.fromString(objectMapper.readTree(googleLogin).get("challengeId").asText());
            String googleCode = capturedCodes.get(email);
            mockMvc.perform(post("/api/v1/auth/login/verify")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"challengeId\":\"" + googleChallengeId + "\",\"code\":\"" + googleCode + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessToken").isNotEmpty());

            // Request OTP for DISABLE and confirm DISABLE
            clock.advanceSeconds(120);
            capturedCodes.clear();
            String disOtpRes = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":false,\"quickAuthResultId\":\"" + faceResultId + "\"}"))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.targetEnabled").value(false))
                    .andReturn().getResponse().getContentAsString();
            UUID disableChallengeId = UUID.fromString(objectMapper.readTree(disOtpRes).get("challengeId").asText());
            String disableCode = capturedCodes.get(email);

            mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":false,\"quickAuthResultId\":\"" + faceResultId
                                    + "\",\"challengeId\":\"" + disableChallengeId + "\",\"code\":\"" + disableCode + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.enabled").value(false));

            assertThat(authFlowRepository.twoFactor(userId)).isFalse();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM og_compat.audit_logs WHERE user_id = ? AND action = 'DISABLE_EMAIL_2FA' AND entity_type = 'USER_SECURITY_SETTINGS'",
                    Integer.class, userId)).isEqualTo(1);

            // After disabling: Password login & Google login skip OTP and issue session immediately!
            mockMvc.perform(post("/api/v1/auth/login")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"" + email + "\",\"password\":\"Password123@\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessToken").isNotEmpty());

            UUID nonce2 = authFlowService.googleNonce("127.0.0.1");
            when(google.verify("mock-google-id-token-2-" + userId, nonce2))
                    .thenReturn(new AuthFlowService.GoogleProfile(googleSub, email, "Test " + role));
            mockMvc.perform(post("/api/v1/auth/google")
                            .header("Origin", "http://localhost:5173")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"nonceId\":\"" + nonce2 + "\",\"credential\":\"mock-google-id-token-2-" + userId + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessToken").isNotEmpty());
        }
    }

    @Test
    @DisplayName("3. Negative & abuse cases: missing eKYC, expired face auth, wrong OTP commits attempt_count, exhausted, expired, cross-user, wrong purpose, opposite action, resend cooldown, cancel")
    void negativeAndSecurityGuardCases_preserveStateAndCommitAttempts() throws Exception {
        // 3a. Missing eKYC -> 400 EKYC_REQUIRED
        String noKycEmail = "uc09_nokyc_" + UUID.randomUUID() + "@example.test";
        long noKycUser = createUser(noKycEmail, "BUYER");
        mockMvc.perform(get("/api/v1/profile/security/2fa").header("Authorization", bearerFor(noKycUser)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasValidEkyc").value(false))
                .andExpect(jsonPath("$.hasValidFaceAuth").value(false));
        mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", bearerFor(noKycUser))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("EKYC_REQUIRED"));

        // Setup Buyer A & Buyer B with valid eKYC & face auth
        String emailA = "uc09_a_" + UUID.randomUUID() + "@example.test";
        long userA = createUser(emailA, "BUYER");
        UUID faceA = seedValidEkycAndFaceAuth(userA, clock.instant().plusSeconds(3600));
        String tokenA = bearerFor(userA);

        String emailB = "uc09_b_" + UUID.randomUUID() + "@example.test";
        long userB = createUser(emailB, "BUYER");
        UUID faceB = seedValidEkycAndFaceAuth(userB, clock.instant().plusSeconds(3600));
        String tokenB = bearerFor(userB);

        // 3b. Wrong/unknown faceAuthResultId -> 400 FACE_AUTH_EXPIRED_OR_INVALID
        mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceB + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("FACE_AUTH_EXPIRED_OR_INVALID"));

        // 3c. Issue OTP for Buyer A (ENABLE) + test resend before cooldown (429) and after cooldown (202)
        String res1 = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        UUID challenge1 = UUID.fromString(objectMapper.readTree(res1).get("challengeId").asText());

        // Resend before cooldown -> 429 OTP_RESEND_TOO_SOON
        mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("OTP_RESEND_TOO_SOON"));

        // Resend after cooldown -> 202 new challenge, old challenge invalidated
        clock.advanceSeconds(65);
        String res2 = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        UUID challenge2 = UUID.fromString(objectMapper.readTree(res2).get("challengeId").asText());
        assertThat(challenge2).isNotEqualTo(challenge1);
        assertThat(jdbc.queryForObject("SELECT state FROM public.auth_challenges WHERE challenge_id = ?", String.class, challenge1))
                .isEqualTo("INVALIDATED");

        // 3d. Cross-account OTP: Buyer B tries Buyer A's challenge -> 400 OTP_UNAVAILABLE
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceB
                                + "\",\"challengeId\":\"" + challenge2 + "\",\"code\":\"" + capturedCodes.get(emailA) + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));

        // 3e. Wrong purpose OTP (bank-change SECURITY_SETTING without UC09 action) -> 400 OTP_ACTION_MISMATCH
        var bankChallenge = authFlowService.startSecuritySetting(userB, emailB, "127.0.0.1");
        String bankCode = capturedCodes.get(emailB);
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceB
                                + "\",\"challengeId\":\"" + bankChallenge.challengeId() + "\",\"code\":\"" + bankCode + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_ACTION_MISMATCH"));

        // 3f. Wrong OTP commits attempt_count in PostgreSQL even when API returns 400; max attempts -> 429
        int maxAttempts = jdbc.queryForObject("SELECT max_attempts FROM public.auth_challenges WHERE challenge_id = ?", Integer.class, challenge2);
        for (int i = 1; i <= maxAttempts; i++) {
            mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                            .header("Authorization", tokenA)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA
                                    + "\",\"challengeId\":\"" + challenge2 + "\",\"code\":\"" + wrongCode(emailA) + "\"}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("OTP_INVALID"));
            assertThat(jdbc.queryForObject("SELECT attempt_count FROM public.auth_challenges WHERE challenge_id = ?", Integer.class, challenge2))
                    .isEqualTo(i);
        }
        // Next try after exhausting maxAttempts -> 429 OTP_ATTEMPTS_EXHAUSTED (even with correct code!)
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA
                                + "\",\"challengeId\":\"" + challenge2 + "\",\"code\":\"" + capturedCodes.get(emailA) + "\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("OTP_ATTEMPTS_EXHAUSTED"));
        assertThat(authFlowRepository.twoFactor(userA)).isFalse();

        // 3g. Cancel OTP -> challenge invalidated, confirm rejected, state unchanged
        clock.advanceSeconds(65);
        String resCancel = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        UUID challengeCancel = UUID.fromString(objectMapper.readTree(resCancel).get("challengeId").asText());
        String cancelCode = capturedCodes.get(emailA);

        mockMvc.perform(post("/api/v1/profile/security/2fa/cancel")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + challengeCancel + "\"}"))
                .andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT state FROM public.auth_challenges WHERE challenge_id = ?", String.class, challengeCancel))
                .isEqualTo("INVALIDATED");
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA
                                + "\",\"challengeId\":\"" + challengeCancel + "\",\"code\":\"" + cancelCode + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));

        // 3h. Opposite action OTP: enable 2FA directly for Buyer B, issue DISABLE OTP, then try to confirm ENABLE -> rejected;
        // and issue ENABLE OTP for Buyer A, flip DB state to true, try to confirm DISABLE with ENABLE OTP -> 400 OTP_ACTION_MISMATCH!
        clock.advanceSeconds(65);
        String resOpp = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        UUID challengeEnableForA = UUID.fromString(objectMapper.readTree(resOpp).get("challengeId").asText());
        String codeEnableForA = capturedCodes.get(emailA);
        // Simulate state already enabled in DB, now try using the ENABLE OTP to DISABLE -> must be rejected as OTP_ACTION_MISMATCH!
        authFlowRepository.upsertTwoFactorSetting(userA, true, clock.instant());
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":false,\"quickAuthResultId\":\"" + faceA
                                + "\",\"challengeId\":\"" + challengeEnableForA + "\",\"code\":\"" + codeEnableForA + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_ACTION_MISMATCH"));
        assertThat(authFlowRepository.twoFactor(userA)).isTrue();

        // 3i. Expired OTP -> 400 OTP_EXPIRED; Expired Face Auth -> 400 FACE_AUTH_EXPIRED_OR_INVALID
        authFlowRepository.upsertTwoFactorSetting(userA, false, clock.instant());
        clock.advanceSeconds(65);
        String resExp = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        JsonNode expNode = objectMapper.readTree(resExp);
        UUID challengeExp = UUID.fromString(expNode.get("challengeId").asText());
        String codeExp = capturedCodes.get(emailA);

        // Advance past OTP expiry (15 min), while face auth (60 min) is still valid -> 400 OTP_EXPIRED
        clock.advanceSeconds(900);
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA
                                + "\",\"challengeId\":\"" + challengeExp + "\",\"code\":\"" + codeExp + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_EXPIRED"));

        // Advance past Face Auth expiry (60 min) -> 400 FACE_AUTH_EXPIRED_OR_INVALID
        clock.advanceSeconds(3600);
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceA
                                + "\",\"challengeId\":\"" + challengeExp + "\",\"code\":\"" + codeExp + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("FACE_AUTH_EXPIRED_OR_INVALID"));
        assertThat(authFlowRepository.twoFactor(userA)).isFalse();
    }

    @Test
    @DisplayName("4. OTP Isolation: UC09 open & consumed OTPs rejected by phone/bank flows; phone/bank OTPs rejected by UC09; legitimate flows succeed")
    void uc09Otp_isIsolatedFromPhoneAndBankFlows_openAndConsumed() throws Exception {
        String email = "uc09_iso_" + UUID.randomUUID() + "@example.test";
        long userId = createUser(email, "BUYER");
        // Seed existing phone & bank account so changing either requires OTP/face verification
        String origPhone = "090" + String.format("%07d", Math.abs(UUID.randomUUID().hashCode()) % 10_000_000);
        String newPhone = "091" + String.format("%07d", Math.abs(UUID.randomUUID().hashCode()) % 10_000_000);
        jdbc.update(
                "UPDATE og_compat.users SET phone_number = ?, bank_name = 'Vietcombank', bank_account_number = '0011223344', bank_account_holder = 'BUYER ORIG' WHERE user_id = ?",
                origPhone, userId);

        UUID faceId = seedValidEkycAndFaceAuth(userId, clock.instant().plusSeconds(3600));
        String token = bearerFor(userId);

        // 4a. Issue Bank OTP, Phone OTP, and UC09 OTP simultaneously — none may collide or invalidate another!
        String bankOtpRes = mockMvc.perform(post("/api/v1/profile/bank/otp-challenge")
                        .header("Authorization", token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        UUID bankChallengeId = UUID.fromString(objectMapper.readTree(bankOtpRes).get("challengeId").asText());
        String bankCode = capturedCodes.get(email);

        String phoneOtpRes = mockMvc.perform(post("/api/v1/profile/phone/otp-challenge")
                        .header("Authorization", token)
                        .param("newPhone", newPhone))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        UUID phoneChallengeId = UUID.fromString(objectMapper.readTree(phoneOtpRes).get("challengeId").asText());
        String phoneCode = capturedCodes.get(email);

        String uc09OtpRes = mockMvc.perform(post("/api/v1/profile/security/2fa/otp")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceId + "\"}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        UUID uc09ChallengeId = UUID.fromString(objectMapper.readTree(uc09OtpRes).get("challengeId").asText());
        String uc09Code = capturedCodes.get(email);

        assertThat(challengeState(bankChallengeId)).isEqualTo("OPEN");
        assertThat(challengeState(phoneChallengeId)).isEqualTo("OPEN");
        assertThat(challengeState(uc09ChallengeId)).isEqualTo("OPEN");

        // 4b. Generic auth resend/cancel must reject UC09 OTP without touching its OPEN state
        mockMvc.perform(post("/api/v1/auth/challenge/resend")
                        .header("Origin", "http://localhost:5173")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + uc09ChallengeId + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));
        mockMvc.perform(post("/api/v1/auth/challenge/cancel")
                        .header("Origin", "http://localhost:5173")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + uc09ChallengeId + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));
        assertThat(challengeState(uc09ChallengeId)).isEqualTo("OPEN");

        // UC09 cancel must reject Bank & Phone OTPs without touching their OPEN states
        mockMvc.perform(post("/api/v1/profile/security/2fa/cancel")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + bankChallengeId + "\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/profile/security/2fa/cancel")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + phoneChallengeId + "\"}"))
                .andExpect(status().isForbidden());
        assertThat(challengeState(bankChallengeId)).isEqualTo("OPEN");
        assertThat(challengeState(phoneChallengeId)).isEqualTo("OPEN");

        // 4c. OPEN UC09 OTP rejected by Phone verify, AuthFlowService.verify(SECURITY_SETTING), Phone update, and Bank update
        mockMvc.perform(post("/api/v1/profile/phone/verify")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"challengeId\":\"" + uc09ChallengeId + "\",\"code\":\"" + uc09Code + "\"}"))
                .andExpect(status().isBadRequest());
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> authFlowService.verify(uc09ChallengeId, uc09Code, "SECURITY_SETTING"))
                .isInstanceOf(RegistrationException.class)
                .extracting(e -> ((RegistrationException) e).code())
                .isEqualTo("OTP_UNAVAILABLE");
        mockMvc.perform(put("/api/v1/profile")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Test BUYER\",\"phoneNumber\":\"" + newPhone
                                + "\",\"challengeId\":\"" + uc09ChallengeId + "\",\"otpCode\":\"" + uc09Code + "\"}"))
                .andExpect(status().is4xxClientError());
        mockMvc.perform(put("/api/v1/profile/bank")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bankName\":\"Techcombank\",\"bankAccountNumber\":\"9988776655\",\"bankAccountHolder\":\"BUYER NEW\""
                                + ",\"challengeId\":\"" + uc09ChallengeId + "\",\"otpCode\":\"" + uc09Code + "\"}"))
                .andExpect(status().is4xxClientError());

        // Verify untouched state after open-UC09 rejections
        assertThat(authFlowRepository.twoFactor(userId)).isFalse();
        assertThat(jdbc.queryForObject("SELECT phone_number FROM og_compat.users WHERE user_id = ?", String.class, userId))
                .isEqualTo(origPhone);
        assertThat(jdbc.queryForObject("SELECT bank_account_number FROM og_compat.users WHERE user_id = ?", String.class, userId))
                .isEqualTo("0011223344");
        assertThat(challengeState(uc09ChallengeId)).isEqualTo("OPEN");

        // 4d. Reverse direction: OPEN Bank OTP & Phone OTP rejected by UC09 confirm
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceId
                                + "\",\"challengeId\":\"" + bankChallengeId + "\",\"code\":\"" + bankCode + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_ACTION_MISMATCH"));
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceId
                                + "\",\"challengeId\":\"" + phoneChallengeId + "\",\"code\":\"" + phoneCode + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));
        assertThat(authFlowRepository.twoFactor(userId)).isFalse();
        assertThat(challengeState(bankChallengeId)).isEqualTo("OPEN");
        assertThat(challengeState(phoneChallengeId)).isEqualTo("OPEN");

        // 4e. Consume UC09 OTP legitimately -> 2FA enabled & auth_data cleared
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":true,\"quickAuthResultId\":\"" + faceId
                                + "\",\"challengeId\":\"" + uc09ChallengeId + "\",\"code\":\"" + uc09Code + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true));
        assertThat(challengeState(uc09ChallengeId)).isEqualTo("CONSUMED");
        assertThat(jdbc.queryForObject("SELECT auth_data::text FROM public.auth_challenges WHERE challenge_id = ?", String.class, uc09ChallengeId))
                .isNull();

        // 4f. CONSUMED UC09 OTP must STILL be rejected by Phone update & Bank update (despite auth_data=NULL)
        mockMvc.perform(put("/api/v1/profile")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Test BUYER\",\"phoneNumber\":\"" + newPhone
                                + "\",\"challengeId\":\"" + uc09ChallengeId + "\"}"))
                .andExpect(status().is4xxClientError());
        mockMvc.perform(put("/api/v1/profile/bank")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bankName\":\"Techcombank\",\"bankAccountNumber\":\"9988776655\",\"bankAccountHolder\":\"BUYER NEW\""
                                + ",\"challengeId\":\"" + uc09ChallengeId + "\"}"))
                .andExpect(status().is4xxClientError());
        assertThat(jdbc.queryForObject("SELECT phone_number FROM og_compat.users WHERE user_id = ?", String.class, userId))
                .isEqualTo(origPhone);
        assertThat(jdbc.queryForObject("SELECT bank_account_number FROM og_compat.users WHERE user_id = ?", String.class, userId))
                .isEqualTo("0011223344");

        // 4g. Positive regression: legitimate Phone OTP & Bank OTP still succeed on their own flows!
        mockMvc.perform(put("/api/v1/profile")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Test BUYER\",\"phoneNumber\":\"" + newPhone
                                + "\",\"challengeId\":\"" + phoneChallengeId + "\",\"otpCode\":\"" + phoneCode + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.phoneNumber").value(newPhone));
        assertThat(challengeState(phoneChallengeId)).isEqualTo("CONSUMED");

        mockMvc.perform(put("/api/v1/profile/bank")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bankName\":\"Techcombank\",\"bankAccountNumber\":\"9988776655\",\"bankAccountHolder\":\"BUYER NEW\""
                                + ",\"challengeId\":\"" + bankChallengeId + "\",\"otpCode\":\"" + bankCode + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bankAccountNumberMasked").value("******6655"));
        assertThat(jdbc.queryForObject("SELECT bank_account_number FROM og_compat.users WHERE user_id = ?", String.class, userId))
                .isEqualTo("9988776655");
        assertThat(challengeState(bankChallengeId)).isEqualTo("CONSUMED");

        // Consumed Bank OTP also rejected if replayed in UC09 confirm
        mockMvc.perform(post("/api/v1/profile/security/2fa/confirm")
                        .header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetEnabled\":false,\"quickAuthResultId\":\"" + faceId
                                + "\",\"challengeId\":\"" + bankChallengeId + "\",\"code\":\"" + bankCode + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("OTP_UNAVAILABLE"));
        assertThat(authFlowRepository.twoFactor(userId)).isTrue();
    }

    @Test
    @DisplayName("5. Concurrency: overlapping UC09 confirmChange and password login serialize cleanly without deadlock (40P01)")
    void concurrentUc09AndPasswordLogin_noDeadlock_andReflectsCommitOrder() throws Exception {
        String email = "uc09_conc_" + UUID.randomUUID() + "@example.test";
        long userId = createUser(email, "BUYER");
        UUID faceId = seedValidEkycAndFaceAuth(userId, clock.instant().plusSeconds(3600));
        String emailLockKey = "email:" + email;

        // --- Scenario A: UC09 ENABLE acquires email lock first while password login overlaps concurrently ---
        var enableOtp = twoFactorSettingsService.requestOtp(userId, true, faceId, "127.0.0.1");
        String enableCode = capturedCodes.get(email);
        capturedCodes.clear();

        CountDownLatch uc09HoldsEmailLock = new CountDownLatch(1);
        CountDownLatch loginReachedEmailLock = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            lockHook = (key, after) -> {
                if (!emailLockKey.equals(key)) return;
                String tName = Thread.currentThread().getName();
                if (tName.equals("uc09-enable") && after) {
                    uc09HoldsEmailLock.countDown();
                    try {
                        assertThat(loginReachedEmailLock.await(5, TimeUnit.SECONDS)).isTrue();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new RuntimeException(e);
                    }
                } else if (tName.equals("pwd-login-a") && !after) {
                    loginReachedEmailLock.countDown();
                }
            };

            Future<TwoFactorSettingsDtos.TwoFactorStatusResponse> uc09Future = pool.submit(() -> {
                Thread.currentThread().setName("uc09-enable");
                return twoFactorSettingsService.confirmChange(userId, true, faceId, enableOtp.challengeId(), enableCode);
            });

            // Wait until UC09 transaction actually holds the PostgreSQL email advisory lock
            assertThat(uc09HoldsEmailLock.await(5, TimeUnit.SECONDS)).isTrue();

            Future<AuthFlowService.Result> loginFuture = pool.submit(() -> {
                Thread.currentThread().setName("pwd-login-a");
                return authFlowService.login(email, "Password123@", "127.0.0.2");
            });

            var uc09Res = uc09Future.get(10, TimeUnit.SECONDS);
            var loginRes = loginFuture.get(10, TimeUnit.SECONDS);
            lockHook = null;

            assertThat(uc09Res.enabled()).isTrue();
            assertThat(authFlowRepository.twoFactor(userId)).isTrue();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM og_compat.audit_logs WHERE user_id = ? AND action = 'ENABLE_EMAIL_2FA' AND entity_type = 'USER_SECURITY_SETTINGS'",
                    Integer.class, userId)).isEqualTo(1);

            // Because UC09 committed first, overlapping login MUST observe 2FA enabled and withhold session until OTP verified!
            assertThat(loginRes.session()).isNull();
            assertThat(loginRes.pending()).isNotNull();
            assertThat(loginRes.pending().purpose()).isEqualTo("LOGIN_EMAIL_2FA");
            String loginOtpCode = capturedCodes.get(email);
            assertThat(loginOtpCode).isNotBlank();
            var verifiedLogin = authFlowService.verify(loginRes.pending().challengeId(), loginOtpCode, "LOGIN_EMAIL_2FA");
            assertThat(verifiedLogin.session()).isNotNull();
            assertThat(verifiedLogin.session().accessToken()).isNotBlank();

            // --- Scenario B: Password login acquires email lock first while UC09 DISABLE overlaps concurrently ---
            clock.advanceSeconds(120);
            var disableOtp = twoFactorSettingsService.requestOtp(userId, false, faceId, "127.0.0.1");
            String disableCode = capturedCodes.get(email);
            capturedCodes.clear();

            CountDownLatch loginHoldsEmailLock = new CountDownLatch(1);
            CountDownLatch uc09ReachedEmailLock = new CountDownLatch(1);
            lockHook = (key, after) -> {
                if (!emailLockKey.equals(key)) return;
                String tName = Thread.currentThread().getName();
                if (tName.equals("pwd-login-b") && after) {
                    loginHoldsEmailLock.countDown();
                    try {
                        assertThat(uc09ReachedEmailLock.await(5, TimeUnit.SECONDS)).isTrue();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new RuntimeException(e);
                    }
                } else if (tName.equals("uc09-disable") && !after) {
                    uc09ReachedEmailLock.countDown();
                }
            };

            Future<AuthFlowService.Result> loginFirstFuture = pool.submit(() -> {
                Thread.currentThread().setName("pwd-login-b");
                return authFlowService.login(email, "Password123@", "127.0.0.3");
            });

            assertThat(loginHoldsEmailLock.await(5, TimeUnit.SECONDS)).isTrue();

            Future<TwoFactorSettingsDtos.TwoFactorStatusResponse> uc09DisableFuture = pool.submit(() -> {
                Thread.currentThread().setName("uc09-disable");
                return twoFactorSettingsService.confirmChange(userId, false, faceId, disableOtp.challengeId(), disableCode);
            });

            var loginFirstRes = loginFirstFuture.get(10, TimeUnit.SECONDS);
            var uc09DisableRes = uc09DisableFuture.get(10, TimeUnit.SECONDS);
            lockHook = null;

            // Login committed first while 2FA was still enabled -> required OTP
            assertThat(loginFirstRes.session()).isNull();
            assertThat(loginFirstRes.pending()).isNotNull();
            assertThat(loginFirstRes.pending().purpose()).isEqualTo("LOGIN_EMAIL_2FA");

            // UC09 disable committed second -> 2FA disabled + audit logged
            assertThat(uc09DisableRes.enabled()).isFalse();
            assertThat(authFlowRepository.twoFactor(userId)).isFalse();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM og_compat.audit_logs WHERE user_id = ? AND action = 'DISABLE_EMAIL_2FA' AND entity_type = 'USER_SECURITY_SETTINGS'",
                    Integer.class, userId)).isEqualTo(1);

            // Subsequent login observes disabled state and issues session immediately
            var directLogin = authFlowService.login(email, "Password123@", "127.0.0.4");
            assertThat(directLogin.session()).isNotNull();
            assertThat(directLogin.pending()).isNull();
        } finally {
            lockHook = null;
            pool.shutdownNow();
        }
    }

    private String challengeState(UUID challengeId) {
        return jdbc.queryForObject("SELECT state FROM public.auth_challenges WHERE challenge_id = ?", String.class, challengeId);
    }
}
