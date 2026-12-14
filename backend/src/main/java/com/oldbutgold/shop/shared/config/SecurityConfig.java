package com.oldbutgold.shop.shared.config;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import com.nimbusds.jose.proc.SecurityContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.time.Clock;
import java.time.Duration;
import java.util.List;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            CorsConfigurationSource corsConfigurationSource,
            JwtAuthenticationConverter jwtAuthenticationConverter,
            com.oldbutgold.shop.modules.identity.application.AccountAccessService accountAccess,
            com.fasterxml.jackson.databind.ObjectMapper json
    ) throws Exception {
        return http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(cors -> cors.configurationSource(corsConfigurationSource))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .addFilterAfter(new com.oldbutgold.shop.modules.identity.infrastructure.security.AccountAccessFilter(accountAccess,json),
                    org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter.class)
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/error").permitAll()
                        .requestMatchers(HttpMethod.POST,
                                "/api/v1/auth/register",
                                "/api/v1/auth/register/verify",
                                "/api/v1/auth/register/resend",
                                "/api/v1/auth/register/cancel",
                                "/api/v1/auth/login",
                                "/api/v1/auth/login/verify",
                                "/api/v1/auth/password-reset",
                                "/api/v1/auth/password-reset/**",
                                "/api/v1/auth/challenge/**",
                                "/api/v1/auth/google",
                                "/api/v1/auth/google/**",
                                "/api/v1/auth/session",
                                "/api/v1/auth/logout",
                                "/api/v1/fulfillment/webhook").permitAll()
                        // Khách cũng xác nhận lượt hiển thị và lượt bấm ở khối "Sản phẩm tương tự".
                        .requestMatchers(HttpMethod.POST,
                                "/api/v1/catalog/recommendations/*/impressions",
                                "/api/v1/catalog/recommendations/*/clicks").permitAll()
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/auth/google/config",
                                "/api/v1/categories",
                                "/api/v1/products",
                                "/api/v1/products/**",
                                "/api/v1/public/sellers/**",
                                "/api/v1/media/**",
                                "/api/v1/payments/vnpay-ipn",
                                "/api/v1/shipping/master-data/**").permitAll()
                        .requestMatchers("/api/v1/admin/payments/**").hasAnyRole("ADMIN", "KTV")
                        .requestMatchers("/api/v1/admin/dashboard/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/cases/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/fulfillment/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/vouchers/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/ktv-accounts/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/audit-logs/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/system-fees/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/broadcasts/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/admin/alerts/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/ktv/disputes/**").hasAnyRole("KTV", "ADMIN")
                        .requestMatchers("/api/v1/ktv/users/**").hasRole("KTV")
                        .requestMatchers("/api/v1/ktv/ekyc/**").hasRole("KTV")
                        .requestMatchers("/api/v1/ktv/chat-moderation/**").hasRole("KTV")
                        .requestMatchers("/api/v1/ktv/**").hasRole("KTV")
                        .requestMatchers("/api/v1/commerce/vouchers/**").hasAnyRole("BUYER","SELLER")
                        .requestMatchers("/api/v1/commerce/cart", "/api/v1/commerce/cart/**").hasAnyRole("BUYER","SELLER")
                        // Màn người bán chỉ dành cho khách hàng; không đòi riêng SELLER vì role nằm trong JWT
                        // (sống 2 giờ) nên người bán vừa được duyệt sẽ bị chặn tới khi token làm mới.
                        // Dữ liệu vẫn lọc theo sellerId ở OrderManagementService.
                        .requestMatchers("/api/v1/commerce/seller/**").hasAnyRole("BUYER","SELLER")
                        .requestMatchers("/api/v1/account/**").hasAnyRole("BUYER","SELLER")
                        .requestMatchers("/api/v1/chat/**").hasAnyRole("BUYER","SELLER")
                        .requestMatchers("/api/v1/profile/security/2fa", "/api/v1/profile/security/2fa/**").hasAnyRole("BUYER", "SELLER")
                        .requestMatchers(HttpMethod.GET, "/api/v1/catalog/recommendations").hasRole("BUYER")
                        .requestMatchers(
                                "/api/v1/auth/me",
                                "/api/v1/profile",
                                "/api/v1/profile/**",
                                "/api/v1/ekyc",
                                "/api/v1/ekyc/**",
                                "/api/v1/seller-verification",
                                "/api/v1/seller-verification/**",
                                "/api/v1/seller",
                                "/api/v1/seller/**",
                                "/api/v1/moderation/**",
                                "/api/v1/notifications/**",
                                "/api/v1/commerce/**",
                                "/api/v1/payments/**",
                                "/api/v1/fulfillment/**",
                                "/api/v1/trustsafety/**").authenticated()

                        .anyRequest().denyAll())
                .oauth2ResourceServer(oauth2 -> oauth2
                        .jwt(jwt -> jwt.jwtAuthenticationConverter(jwtAuthenticationConverter)))
                .build();
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }

    @Bean
    SecretKey jwtSecretKey(AuthProperties properties) {
        return new SecretKeySpec(
                properties.jwtSigningKey().getBytes(java.nio.charset.StandardCharsets.UTF_8),
                "HmacSHA256"
        );
    }

    @Bean
    JwtEncoder jwtEncoder(SecretKey secretKey) {
        return new NimbusJwtEncoder(new ImmutableSecret<SecurityContext>(secretKey));
    }

    @Bean
    JwtDecoder jwtDecoder(SecretKey secretKey,
            com.oldbutgold.shop.modules.identity.infrastructure.security.CredentialVersionValidator versions) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(secretKey)
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                new JwtTimestampValidator(Duration.ZERO), new JwtIssuerValidator("og-shop"), versions));
        return decoder;
    }

    @Bean
    JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtGrantedAuthoritiesConverter authorities = new JwtGrantedAuthoritiesConverter();
        authorities.setAuthoritiesClaimName("roles");
        authorities.setAuthorityPrefix("ROLE_");
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(authorities);
        return converter;
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(AuthProperties properties) {
        CorsConfiguration configuration = new CorsConfiguration();
        List<String> origins = new java.util.ArrayList<>();
        if (properties.frontendOrigin() != null && !properties.frontendOrigin().isBlank()) {
            origins.add(properties.frontendOrigin());
        }
        for (String origin : List.of("http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173", "http://127.0.0.1:5174")) {
            if (!origins.contains(origin)) {
                origins.add(origin);
            }
        }
        configuration.setAllowedOrigins(origins);
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"));
        configuration.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Request-ID", "Accept"));
        configuration.setExposedHeaders(List.of("Retry-After"));
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", configuration);
        return source;
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
