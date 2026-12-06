package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.RecommendationSignalRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

@Service
public class DefaultRecommendationSignalFacade implements RecommendationSignalFacade {
    private final RecommendationSignalRepository repository;

    public DefaultRecommendationSignalFacade(RecommendationSignalRepository repository) {
        this.repository = repository;
    }

    @Override
    @Transactional(readOnly = true)
    public List<ProductTouch> cartProducts(long buyerId) {
        return repository.cartProducts(buyerId);
    }

    @Override
    @Transactional(readOnly = true)
    public List<ProductTouch> purchasedProducts(long buyerId, Instant since) {
        return repository.purchasedProducts(buyerId, since);
    }
}
