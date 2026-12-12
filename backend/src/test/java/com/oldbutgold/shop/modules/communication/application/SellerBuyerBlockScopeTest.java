package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade;
import com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade;
import com.oldbutgold.shop.modules.communication.api.ChatDtos;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository;
import com.oldbutgold.shop.modules.identity.application.ConversationIdentityFacade;
import com.oldbutgold.shop.modules.platform.application.InteractionAuditFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.trustsafety.application.ConversationEvidenceFacade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.springframework.security.access.AccessDeniedException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class SellerBuyerBlockScopeTest {

    private final Instant now = Instant.parse("2026-11-24T10:00:00Z");
    private final Clock clock = Clock.fixed(now, ZoneOffset.UTC);

    @Test
    @DisplayName("CHAT-only block blocks sending messages but allows purchasing and checkout")
    void chatOnlyBlock_blocksChatAllowsPurchase() {
        var repo = mock(ChatRepository.class);
        var commerce = mock(ConversationCommerceFacade.class);
        var identity = mock(ConversationIdentityFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), commerce,
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, mock(InteractionAuditFacade.class), mock(TextModerator.class)
        );
        var facade = new DefaultNegotiatedCheckoutFacade(chat, repo, mock(OfferRepository.class), mock(PlatformNotificationFacade.class));

        var thread = new ChatRepository.Thread(10L, 1L, 2L, 50L, "Item", null, now, "ACTIVE");
        var product = new ConversationCatalogFacade.Product(50L, 2L, "Item", BigDecimal.valueOf(100000), null, "ACTIVE", 1L, 1L, 1, true, false, false, 1L);

        when(identity.customer(1L)).thenReturn(new ConversationIdentityFacade.Person(1L, "Buyer", false, true));
        when(identity.customer(2L)).thenReturn(new ConversationIdentityFacade.Person(2L, "Seller", true, true));
        when(repo.blockedForChat(1L, 2L)).thenReturn(true);
        when(repo.blockedForPurchase(1L, 2L)).thenReturn(false);
        when(commerce.openObligations(1L, 2L, 50L)).thenReturn(false);

        assertThatThrownBy(() -> chat.requireSending(1L, thread))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("SELLER_BUYER_BLOCKED"));

        assertThatCode(() -> chat.requirePurchase(thread, product)).doesNotThrowAnyException();
        assertThatCode(() -> facade.requireNotBlocked(1L, 2L)).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("PURCHASE-only block allows sending messages but blocks purchasing and checkout")
    void purchaseOnlyBlock_allowsChatBlocksPurchase() {
        var repo = mock(ChatRepository.class);
        var commerce = mock(ConversationCommerceFacade.class);
        var identity = mock(ConversationIdentityFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), commerce,
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, mock(InteractionAuditFacade.class), mock(TextModerator.class)
        );
        var facade = new DefaultNegotiatedCheckoutFacade(chat, repo, mock(OfferRepository.class), mock(PlatformNotificationFacade.class));

        var thread = new ChatRepository.Thread(10L, 1L, 2L, 50L, "Item", null, now, "ACTIVE");
        var product = new ConversationCatalogFacade.Product(50L, 2L, "Item", BigDecimal.valueOf(100000), null, "ACTIVE", 1L, 1L, 1, true, false, false, 1L);

        when(identity.customer(1L)).thenReturn(new ConversationIdentityFacade.Person(1L, "Buyer", false, true));
        when(identity.customer(2L)).thenReturn(new ConversationIdentityFacade.Person(2L, "Seller", true, true));
        when(repo.blockedForChat(1L, 2L)).thenReturn(false);
        when(repo.blockedForPurchase(1L, 2L)).thenReturn(true);

        assertThatCode(() -> chat.requireSending(1L, thread)).doesNotThrowAnyException();

        assertThatThrownBy(() -> chat.requirePurchase(thread, product))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("SELLER_BUYER_BLOCKED"));

        assertThatThrownBy(() -> facade.requireNotBlocked(1L, 2L))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("SELLER_BUYER_BLOCKED"));
    }

    @Test
    @DisplayName("ChatService.block updates scope when changing an existing block from CHAT to PURCHASE")
    void block_updatesExistingBlockScope() {
        var repo = mock(ChatRepository.class);
        var identity = mock(ConversationIdentityFacade.class);
        var audit = mock(InteractionAuditFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), mock(ConversationCommerceFacade.class),
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, audit, mock(TextModerator.class)
        );

        when(identity.customer(1L)).thenReturn(new ConversationIdentityFacade.Person(1L, "Buyer", false, true));
        when(repo.ownBlockScope(2L, 1L)).thenReturn(Optional.of("CHAT"));
        when(repo.blocks(2L)).thenReturn(List.of(new ChatDtos.Block(1L, "Buyer", now, "Spam", "CHAT")));

        chat.block(2L, new ChatDtos.BlockInput(1L, "Spam", true, ChatDtos.BlockScope.PURCHASE));

        verify(repo).block(2L, 1L, "Spam", true, "PURCHASE");
        verify(audit).blockChanged(2L, 1L, true, true, "Spam");
    }

    @Test
    @DisplayName("Pure BUYER can manage block list, search users, and block a SELLER bidirectionally")
    void buyerCanManageOwnBlocksAndBlockSeller() {
        var repo = mock(ChatRepository.class);
        var identity = mock(ConversationIdentityFacade.class);
        var audit = mock(InteractionAuditFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), mock(ConversationCommerceFacade.class),
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, audit, mock(TextModerator.class)
        );

        when(identity.customer(10L)).thenReturn(new ConversationIdentityFacade.Person(10L, "Pure Buyer", false, true));
        when(identity.customer(20L)).thenReturn(new ConversationIdentityFacade.Person(20L, "Shop B", true, true));
        when(repo.ownBlockScope(10L, 20L)).thenReturn(Optional.empty());
        when(repo.blocks(10L)).thenReturn(List.of());
        when(repo.searchBuyers(10L, "Shop")).thenReturn(List.of(java.util.Map.of("userId", 20L, "name", "Shop B")));

        assertThat(chat.blocks(10L)).isEmpty();
        assertThat(chat.searchBuyers(10L, "Shop")).hasSize(1);

        chat.block(10L, new ChatDtos.BlockInput(20L, "Không muốn thấy shop này", true, ChatDtos.BlockScope.PURCHASE));

        verify(identity).requireBlockManager(10L);
        verify(identity).lockPair(10L, 20L);
        verify(repo).block(10L, 20L, "Không muốn thấy shop này", true, "PURCHASE");
        verify(audit).blockChanged(10L, 20L, false, true, "Không muốn thấy shop này");
    }

    @Test
    @DisplayName("Actor can still create own independent block even when peer already blocked actor")
    void block_whenPeerAlreadyBlockedMe_stillCreatesMyIndependentBlock() {
        var repo = mock(ChatRepository.class);
        var identity = mock(ConversationIdentityFacade.class);
        var audit = mock(InteractionAuditFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), mock(ConversationCommerceFacade.class),
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, audit, mock(TextModerator.class)
        );

        when(identity.customer(1L)).thenReturn(new ConversationIdentityFacade.Person(1L, "Buyer", false, true));
        when(identity.customer(2L)).thenReturn(new ConversationIdentityFacade.Person(2L, "Seller", true, true));
        // Peer (2) blocked actor (1), so bidirectional blocked(1,2) is true, but actor's ownBlockScope(1,2) is empty
        when(repo.blocked(1L, 2L)).thenReturn(true);
        when(repo.ownBlockScope(1L, 2L)).thenReturn(Optional.empty());
        when(repo.blocks(1L)).thenReturn(List.of());

        chat.block(1L, new ChatDtos.BlockInput(2L, "Mutual", true, ChatDtos.BlockScope.ALL));

        verify(repo).block(1L, 2L, "Mutual", true, "ALL");
        verify(audit).blockChanged(1L, 2L, false, true, "Mutual");
    }

    @Test
    @DisplayName("Block rejects self-block and staff (KTV/ADMIN) targets with 400 BLOCK_TARGET_INVALID")
    void block_rejectsSelfAndStaffTarget() {
        var repo = mock(ChatRepository.class);
        var identity = mock(ConversationIdentityFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), mock(ConversationCommerceFacade.class),
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, mock(InteractionAuditFacade.class), mock(TextModerator.class)
        );

        assertThatThrownBy(() -> chat.block(1L, new ChatDtos.BlockInput(1L, null, true, ChatDtos.BlockScope.ALL)))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("BLOCK_TARGET_INVALID"));

        when(identity.customer(99L)).thenThrow(new AccessDeniedException("Staff not customer"));
        assertThatThrownBy(() -> chat.block(1L, new ChatDtos.BlockInput(99L, null, true, ChatDtos.BlockScope.ALL)))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("BLOCK_TARGET_INVALID"));
        verify(repo, never()).block(anyLong(), anyLong(), any(), anyBoolean(), any());
    }

    @Test
    @DisplayName("Conversation summary separates blockedByMe/myBlockScope from blockedByPeer")
    void summary_exposesBlockedByMeAndBlockedByPeerSeparately() {
        var repo = mock(ChatRepository.class);
        var identity = mock(ConversationIdentityFacade.class);
        var chat = new ChatService(
            repo, mock(OfferRepository.class), mock(ConversationCatalogFacade.class), mock(ConversationCommerceFacade.class),
            identity, mock(PlatformNotificationFacade.class), mock(ConversationEvidenceFacade.class),
            clock, mock(InteractionAuditFacade.class), mock(TextModerator.class)
        );
        var thread = new ChatRepository.Thread(10L, 1L, 2L, 50L, "Item", null, now, "ACTIVE");

        when(identity.displayName(2L)).thenReturn("Seller B");
        when(repo.ownBlockScope(1L, 2L)).thenReturn(Optional.empty());
        when(repo.ownBlockScope(2L, 1L)).thenReturn(Optional.of("ALL"));
        when(repo.preview(10L, 1L)).thenReturn("Hi");
        when(repo.unread(1L, 10L)).thenReturn(0L);

        var summary = chat.summary(1L, thread);
        assertThat(summary.blocked()).isTrue();
        assertThat(summary.blockedByMe()).isFalse();
        assertThat(summary.myBlockScope()).isNull();
        assertThat(summary.blockedByPeer()).isTrue();

        when(repo.ownBlockScope(1L, 2L)).thenReturn(Optional.of("CHAT"));
        var mutual = chat.summary(1L, thread);
        assertThat(mutual.blocked()).isTrue();
        assertThat(mutual.blockedByMe()).isTrue();
        assertThat(mutual.myBlockScope()).isEqualTo("CHAT");
        assertThat(mutual.blockedByPeer()).isTrue();
    }

    @Test
    @DisplayName("DefaultNegotiatedCheckoutFacade.isPurchaseBlockedBetween delegates bidirectionally to ChatRepository")
    void facade_isPurchaseBlockedBetweenDelegatesBidirectionally() {
        var repo = mock(ChatRepository.class);
        var facade = new DefaultNegotiatedCheckoutFacade(
            mock(ChatService.class), repo, mock(OfferRepository.class), mock(PlatformNotificationFacade.class)
        );
        when(repo.blockedForPurchase(1L, 2L)).thenReturn(true);
        when(repo.blockedForPurchase(1L, 3L)).thenReturn(false);

        assertThat(facade.isPurchaseBlockedBetween(1L, 2L)).isTrue();
        assertThat(facade.isPurchaseBlockedBetween(1L, 3L)).isFalse();
    }
}
