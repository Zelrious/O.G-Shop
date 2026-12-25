package com.oldbutgold.shop.modules.communication.application;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.commerce.application.CheckoutService;
import com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.*;
import com.oldbutgold.shop.modules.identity.application.AccountManagementService;
import com.oldbutgold.shop.modules.identity.api.AccountManagementDtos.*;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.NotificationRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.media.ChatMediaStorage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest @AutoConfigureMockMvc @ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named="OGSHOP_CHAT_TEST_DB_URL",matches=".+")
class ChatOfferPostgresTest {
    @DynamicPropertySource static void database(DynamicPropertyRegistry p) {
        String url=System.getenv("OGSHOP_CHAT_TEST_DB_URL");
        if(!url.matches("jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/ogshop_chat_test"))throw new IllegalStateException("Dedicated chat test DB required");
        p.add("spring.datasource.url",()->url);p.add("spring.datasource.username",()->System.getenv("OGSHOP_TEST_DB_USER"));p.add("spring.datasource.password",()->System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        p.add("spring.datasource.hikari.connection-init-sql",()->"SET search_path TO og_compat,public");p.add("spring.flyway.enabled",com.oldbutgold.shop.shared.PostgresTestSafetyGuard::isFlywayOptInEnabled);p.add("spring.jpa.hibernate.ddl-auto",()->"validate");
        p.add("app.chat.upload-dir",()->"target/chat-test-private");p.add("app.cloudinary.url",()->"");p.add("app.cloudinary.cloud-name",()->"");
    }
    @Autowired ChatService chat;@Autowired OfferService offers;@Autowired ChatMediaService media;@Autowired CheckoutService checkout;
    @Autowired AccountManagementService governance;@Autowired NotificationService notifications;@Autowired JdbcTemplate j;@Autowired PlatformTransactionManager manager;@Autowired MockMvc mvc;
    @MockitoSpyBean NotificationRepository outbox;@MockitoSpyBean ChatMediaStorage storage;
    long buyer,seller,other,ktv,product,conversation,address;
    long id(String sql,Object... args){return j.queryForObject(sql,Long.class,args);}
    long user(String... roles){long id=id("INSERT INTO og_compat.users(email,password_hash,full_name) VALUES(?,'{noop}chat-test-1234','Chat QA') RETURNING user_id",UUID.randomUUID()+"@example.invalid");for(String role:roles)j.update("INSERT INTO og_compat.user_roles(user_id,role_id) SELECT ?,role_id FROM og_compat.roles WHERE role_name=?",id,role);return id;}
    @BeforeEach void setup(){reset(outbox,storage);buyer=user("BUYER");seller=user("SELLER");other=user("BUYER");ktv=user("KTV");
        product=new TransactionTemplate(manager).execute(s->{long p=id("INSERT INTO og_compat.products(seller_id,category_id,title,description,listed_price,condition,status,workflow_model) VALUES(?,(SELECT min(category_id) FROM og_compat.categories),'Chat camera','QA fixture',100000,'GOOD','ACTIVE','LEGACY_V14') RETURNING product_id",seller);j.update("INSERT INTO og_compat.product_categories(product_id,category_id) SELECT ?,min(category_id) FROM og_compat.categories",p);
            // TASK-0152 #10: tin chỉ bán được khi có phiên bản công khai (helper cần chạy trong giao dịch).
            com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture.publish(j,p);return p;});
        address=id("INSERT INTO og_compat.addresses(user_id,recipient_name,phone_number,province,district,ward,detail_address,is_default,ghn_province_id,ghn_district_id,ghn_ward_code) VALUES(?,'QA','0900000000','P','D','W','A',true,201,1442,'20101') RETURNING address_id",buyer);
        id("INSERT INTO og_compat.addresses(user_id,recipient_name,phone_number,province,district,ward,detail_address,is_default,ghn_province_id,ghn_district_id,ghn_ward_code) VALUES(?,'Seller QA','0900000001','P','D','W','A',true,201,1442,'20101') RETURNING address_id",seller);
        conversation=chat.start(buyer,new Start(product,null)).conversation().id();
    }
    @AfterEach void finish(){reset(outbox,storage);}
    Offer propose(){return offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("80000"),null));}
    Decide decide(Decision action,long version){return new Decide(UUID.randomUUID(),action,version,null,null);}
    void restrict(Scope scope){governance.command(ktv,buyer,new Command(Action.RESTRICT,0L,UUID.randomUUID().toString(),"QA restriction",scope,null,null,null,null,null,2,null));}
    /** BuyNowRequest bắt buộc commandKey từ commit 393a54e (UC83); mỗi lệnh đặt hàng một khóa mới, retry dùng lại cùng đối tượng. */
    BuyNowRequest buy(long addr,String voucher,Long offer){return new BuyNowRequest(product,addr,null,voucher,offer,0L,"CHAT-"+UUID.randomUUID(),null);}
    MockMultipartFile image(){return new MockMultipartFile("file","qa.png","image/png",Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII="));}
    @Test void reusesThreadAndProtectsParticipantAndStaff()throws Exception{assertThat(chat.start(buyer,new Start(product,null)).conversation().id()).isEqualTo(conversation);assertThatThrownBy(()->chat.detail(other,conversation,null,50)).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->chat.start(ktv,new Start(product,null))).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);assertThatThrownBy(()->chat.start(seller,new Start(product,null))).isInstanceOf(CommunicationException.class);mvc.perform(get("/api/v1/chat/conversations/"+conversation).with(jwt().jwt(t->t.subject(""+other)).authorities(new SimpleGrantedAuthority("ROLE_BUYER")))).andExpect(status().isNotFound());mvc.perform(get("/api/v1/chat/conversations").with(jwt().jwt(t->t.subject(""+ktv)).authorities(new SimpleGrantedAuthority("ROLE_KTV")))).andExpect(status().isForbidden());}
    @Test void messageRetryAndCursorAreMonotonic(){UUID key=UUID.randomUUID();var first=chat.send(buyer,conversation,new Send(key,"Hello",null));assertThat(chat.send(buyer,conversation,new Send(key,"Hello",null)).id()).isEqualTo(first.id());assertThatThrownBy(()->chat.send(buyer,conversation,new Send(key,"Different",null))).isInstanceOf(CommunicationException.class);var second=chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Second",first.id()));assertThat(chat.list(seller,"",0,20).unread()).isEqualTo(2);chat.read(seller,conversation,second.id());chat.read(seller,conversation,first.id());assertThat(chat.detail(buyer,conversation,null,50).peerReadMessageId()).isEqualTo(second.id());assertThat(chat.list(seller,"",0,20).unread()).isZero();}
    @Test void conversationSearchTreatsLikeWildcardsLiterally(){
        // TASK-0154: trước đây q="%" hoặc "_" khớp mọi hội thoại.
        assertThat(chat.list(buyer,"",0,20).total()).isPositive();
        assertThat(chat.list(buyer,"%",0,20).total()).isZero();
        assertThat(chat.list(buyer,"_",0,20).total()).isZero();
        assertThat(chat.list(buyer,"%",0,20).items()).isEmpty();
    }
    /** Hội thoại mới của {@code buyer} với một Người bán khác, dùng cho thứ tự và giới hạn ghim. */
    long anotherConversation(){
        long owner=user("SELLER");
        long item=new TransactionTemplate(manager).execute(s->{long p=id("INSERT INTO og_compat.products(seller_id,category_id,title,description,listed_price,condition,status,workflow_model) VALUES(?,(SELECT min(category_id) FROM og_compat.categories),'Chat camera','QA fixture',100000,'GOOD','ACTIVE','LEGACY_V14') RETURNING product_id",owner);j.update("INSERT INTO og_compat.product_categories(product_id,category_id) SELECT ?,min(category_id) FROM og_compat.categories",p);
            com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture.publish(j,p);return p;});
        return chat.start(buyer,new Start(item,null)).conversation().id();
    }
    List<Long> listed(long actor){return chat.list(actor,"",0,50).items().stream().map(Conversation::id).toList();}
    @Test void clearingHidesHistoryForOneSideOnlyAndNewMessageBringsItBack(){
        chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Tin cu cua Buyer",null));
        chat.send(seller,conversation,new Send(UUID.randomUUID(),"Tin cu cua Seller",null));
        chat.pin(buyer,conversation,true);
        assertThat(chat.detail(buyer,conversation,null,50).conversation().unread()).isEqualTo(1);
        chat.clear(buyer,conversation);
        assertThat(listed(buyer)).doesNotContain(conversation);assertThat(chat.list(buyer,"",0,50).total()).isZero();assertThat(chat.list(buyer,"",0,50).unread()).isZero();
        var empty=chat.detail(buyer,conversation,null,50);assertThat(empty.messages().items()).isEmpty();assertThat(empty.conversation().preview()).isEmpty();assertThat(empty.conversation().pinned()).isFalse();
        assertThat(listed(seller)).contains(conversation);assertThat(chat.detail(seller,conversation,null,50).messages().items()).extracting(Message::content).contains("Tin cu cua Buyer","Tin cu cua Seller");
        assertThat(id("SELECT count(*) FROM og_compat.messages WHERE conversation_id=? AND deleted_at IS NULL",conversation)).isGreaterThanOrEqualTo(2);
        chat.send(seller,conversation,new Send(UUID.randomUUID(),"Tin moi",null));
        assertThat(listed(buyer)).contains(conversation);var back=chat.detail(buyer,conversation,null,50);
        assertThat(back.messages().items()).extracting(Message::content).containsExactly("Tin moi");assertThat(back.messages().nextBefore()).isNull();assertThat(back.conversation().unread()).isEqualTo(1);
    }
    @Test void clearingAnEmptyConversationHidesItUntilTheFirstMessage(){
        chat.clear(buyer,conversation);assertThat(listed(buyer)).isEmpty();
        chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Hello",null));assertThat(listed(buyer)).containsExactly(conversation);
    }
    @Test void clearedConversationCannotTakeAPinSlotUntilANewMessage(){
        chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Tin cu",null));
        chat.clear(buyer,conversation);
        assertThatThrownBy(()->chat.pin(buyer,conversation,true)).isInstanceOfSatisfying(CommunicationException.class,e->assertThat(e.code()).isEqualTo("CHAT_CONVERSATION_CLEARED"));
        assertThat(id("SELECT count(*) FROM public.conversation_user_preferences WHERE user_id=? AND pinned_at IS NOT NULL",buyer)).isZero();
        chat.pin(buyer,conversation,false);chat.pin(seller,conversation,true);
        chat.send(seller,conversation,new Send(UUID.randomUUID(),"Tin moi",null));
        chat.pin(buyer,conversation,true);assertThat(chat.detail(buyer,conversation,null,50).conversation().pinned()).isTrue();
    }
    @Test void pinnedConversationsComeFirstForTheirOwnerAndAreLimited()throws Exception{
        var others=new ArrayList<Long>();for(int i=0;i<5;i++)others.add(anotherConversation());
        for(long c:others)chat.send(buyer,c,new Send(UUID.randomUUID(),"Hello",null));
        assertThat(listed(buyer).getLast()).isEqualTo(conversation);
        chat.pin(buyer,conversation,true);chat.pin(buyer,conversation,true);
        assertThat(listed(buyer).getFirst()).isEqualTo(conversation);assertThat(chat.detail(seller,conversation,null,50).conversation().pinned()).isFalse();
        for(int i=0;i<3;i++)chat.pin(buyer,others.get(i),true);
        // Hai lệnh đồng thời tranh chỗ thứ năm: chỉ một lệnh thành công.
        try(var pool=Executors.newFixedThreadPool(2)){
            var jobs=List.of(others.get(3),others.get(4)).stream().map(c->pool.submit(()->{try{chat.pin(buyer,c,true);return "OK";}catch(CommunicationException e){return e.code();}})).toList();
            var results=new ArrayList<String>();for(var job:jobs)results.add(job.get(20,TimeUnit.SECONDS));
            assertThat(results).containsExactlyInAnyOrder("OK","CHAT_PIN_LIMIT");
        }
        chat.pin(buyer,conversation,false);assertThat(listed(buyer).getLast()).isEqualTo(conversation);
    }
    @Test void onlyParticipantsCanPinOrClear()throws Exception{
        for(long actor:new long[]{other,ktv}){
            var token=jwt().jwt(t->t.subject(String.valueOf(actor))).authorities(new SimpleGrantedAuthority(actor==ktv?"ROLE_KTV":"ROLE_BUYER"));
            mvc.perform(post("/api/v1/chat/conversations/"+conversation+"/pin").with(token).contentType("application/json").content("{\"pinned\":true}")).andExpect(status().is4xxClientError());
            mvc.perform(delete("/api/v1/chat/conversations/"+conversation).with(token)).andExpect(status().is4xxClientError());
        }
        var owner=jwt().jwt(t->t.subject(String.valueOf(buyer))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"));
        mvc.perform(post("/api/v1/chat/conversations/"+conversation+"/pin").with(owner).contentType("application/json").content("{}")).andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/chat/conversations/"+conversation+"/pin").with(owner).contentType("application/json").content("{\"pinned\":true}")).andExpect(status().isNoContent());
        mvc.perform(delete("/api/v1/chat/conversations/"+conversation).with(owner)).andExpect(status().isNoContent());
        assertThat(id("SELECT count(*) FROM public.conversation_user_preferences WHERE conversation_id=?",conversation)).isEqualTo(1);
    }
    @Test void rejectsForeignReplyAndRead(){long c=chat.start(other,new Start(product,null)).conversation().id();long m=chat.send(other,c,new Send(UUID.randomUUID(),"Private",null)).id();assertThatThrownBy(()->chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Reply",m))).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->chat.read(buyer,conversation,m)).isInstanceOf(CommunicationException.class);}
    @Test void nativeTextAndQuotaGuards(){assertThatThrownBy(()->j.update("INSERT INTO og_compat.messages(conversation_id,sender_id,client_message_id,message_type,content) VALUES(?,?,?,'TEXT','')",conversation,buyer,UUID.randomUUID())).isInstanceOf(org.springframework.dao.DataAccessException.class);assertThatThrownBy(()->j.update("UPDATE public.conversations SET media_quota_usage=jsonb_build_array(jsonb_build_object('sender_id',?::bigint,'images_sent',6,'videos_sent',0,'total_bytes_sent',1)) WHERE conversation_id=?",buyer,conversation)).isInstanceOf(org.springframework.dao.DataAccessException.class);}
    @Test void chatBanPreservesReadButRejectsSendingAndOffers(){restrict(Scope.CHAT);assertThat(chat.detail(buyer,conversation,null,50).canSend()).isFalse();assertThatThrownBy(()->chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Blocked",null))).isInstanceOf(com.oldbutgold.shop.modules.identity.application.RegistrationException.class);assertThatThrownBy(this::propose).isInstanceOf(com.oldbutgold.shop.modules.identity.application.RegistrationException.class);}
    @Test void buyerPurchaseOnlyBanKeepsChat(){restrict(Scope.BUY_ALL);assertThat(chat.detail(buyer,conversation,null,50).canSend()).isTrue();chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Hello",null));assertThat(chat.detail(buyer,conversation,null,50).canOffer()).isFalse();}
    @Test void sellerBlockHasStableAuditAndDeniesNewTransactions(){chat.block(seller,new BlockInput(buyer,"QA",true));chat.block(seller,new BlockInput(buyer,"QA",true));assertThat(id("SELECT count(*) FROM public.audit_logs WHERE entity_type='SELLER_BUYER_BLOCK' AND user_id=?",seller)).isEqualTo(1);assertThatThrownBy(()->chat.send(buyer,conversation,new Send(UUID.randomUUID(),"No",null))).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->checkout.getCheckoutPreview(buyer,product,null)).isInstanceOf(CommunicationException.class);chat.block(seller,new BlockInput(buyer,null,false));assertThat(chat.detail(buyer,conversation,null,50).canSend()).isTrue();assertThat(chat.blocks(seller)).isEmpty();}
    @Test void oldOpenOrderKeepsDirectChatAfterSellerBlock(){var order=checkout.buyNow(buyer,buy(address,null,null));chat.block(seller,new BlockInput(buyer,null,true));assertThat(chat.start(seller,new Start(product,order.orderId())).conversation().id()).isEqualTo(conversation);chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Where is my order?",null));assertThat(chat.detail(buyer,conversation,null,50).canOffer()).isFalse();restrict(Scope.CHAT);assertThat(chat.detail(buyer,conversation,null,50).canSend()).isFalse();}
    // TASK-0149 BR-UC19-10: đề nghị mới thay đề nghị đang chờ; mỗi hội thoại vẫn chỉ một đề nghị PENDING.
    @Test void proposalIsIdempotentAndNewProposalSupersedesPending(){var request=new Proposal(UUID.randomUUID(),new BigDecimal("80000"),null);var a=offers.propose(buyer,conversation,request);assertThat(offers.propose(buyer,conversation,request).id()).isEqualTo(a.id());assertThatThrownBy(()->offers.propose(buyer,conversation,new Proposal(request.clientId(),new BigDecimal("90000"),null))).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->offers.decide(buyer,a.id(),decide(Decision.ACCEPT,0))).isInstanceOf(CommunicationException.class);
        var b=propose();assertThat(b.id()).isNotEqualTo(a.id());var history=chat.detail(buyer,conversation,null,50).offers();assertThat(history).extracting(Offer::status).containsExactly("SUPERSEDED","PENDING");assertThat(history.getFirst().closedReason()).isEqualTo("SUPERSEDED_BY_NEW_OFFER");assertThat(id("SELECT count(*) FROM public.offers WHERE conversation_id=? AND status='PENDING'",conversation)).isEqualTo(1);
        assertThatThrownBy(()->offers.decide(seller,a.id(),decide(Decision.ACCEPT,0))).isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).code()).isEqualTo("OFFER_SUPERSEDED");assertThat(offers.decide(seller,b.id(),decide(Decision.ACCEPT,0)).status()).isEqualTo("ACCEPTED");}
    @Test void counterChainCanBeAcceptedAndRetried(){var a=propose();var command=new Decide(UUID.randomUUID(),Decision.COUNTER,0,new BigDecimal("85000"),null);var b=offers.decide(seller,a.id(),command);assertThat(b.parentId()).isEqualTo(a.id());assertThat(offers.decide(seller,a.id(),command).id()).isEqualTo(b.id());var accept=decide(Decision.ACCEPT,0);var accepted=offers.decide(buyer,b.id(),accept);assertThat(offers.decide(buyer,b.id(),accept).id()).isEqualTo(accepted.id());assertThat(chat.detail(buyer,conversation,null,50).offers()).extracting(Offer::status).containsExactly("COUNTERED","ACCEPTED");assertThat(j.queryForObject("SELECT status FROM og_compat.products WHERE product_id=?",String.class,product)).isEqualTo("ACTIVE");}
    /** TASK-0155 (#12, NEG-05): đề nghị và trả giá khác không vượt giá niêm yết 100.000đ của fixture; bằng giá vẫn nhận. */
    @Test void offerAndCounterCannotExceedListedPrice(){
        long before=id("SELECT count(*) FROM public.outbox_events");
        assertThatThrownBy(()->offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("100001"),null)))
                .isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).code()).isEqualTo("OFFER_PRICE_ABOVE_LISTED");
        assertThat(chat.detail(buyer,conversation,null,50).offers()).isEmpty();
        assertThat(id("SELECT count(*) FROM public.outbox_events")).isEqualTo(before);
        var a=offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("100000"),null));
        assertThat(a.status()).isEqualTo("PENDING");
        assertThatThrownBy(()->offers.decide(seller,a.id(),new Decide(UUID.randomUUID(),Decision.COUNTER,0,new BigDecimal("120000"),null)))
                .isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).code()).isEqualTo("OFFER_PRICE_ABOVE_LISTED");
        assertThat(chat.detail(buyer,conversation,null,50).offers().getFirst().status()).isEqualTo("PENDING");
    }
    @Test void invalidCounterRollsBackOldOfferAndOutbox(){var a=propose();long before=id("SELECT count(*) FROM public.outbox_events");assertThatThrownBy(()->offers.decide(seller,a.id(),new Decide(UUID.randomUUID(),Decision.COUNTER,0,BigDecimal.ZERO,null))).isInstanceOf(CommunicationException.class);assertThat(chat.detail(buyer,conversation,null,50).offers().getFirst().status()).isEqualTo("PENDING");assertThat(id("SELECT count(*) FROM public.outbox_events")).isEqualTo(before);}
    @Test void rejectAndWithdrawRequireCorrectActorAndVersion(){var a=propose();assertThatThrownBy(()->offers.decide(seller,a.id(),decide(Decision.WITHDRAW,0))).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->offers.decide(seller,a.id(),decide(Decision.REJECT,9))).isInstanceOf(CommunicationException.class);assertThat(offers.decide(seller,a.id(),decide(Decision.REJECT,0)).status()).isEqualTo("REJECTED");var b=propose();assertThat(offers.decide(buyer,b.id(),decide(Decision.WITHDRAW,0)).status()).isEqualTo("WITHDRAWN");}
    // TASK-0149: chỉ đổi nội dung (content_revision) làm mất hiệu lực; version tăng do giữ hàng thì không.
    @Test void versionBumpAloneKeepsOfferButContentChangeVoidsIt(){var a=propose();j.update("UPDATE public.products SET version=version+1 WHERE product_id=?",product);assertThat(offers.decide(seller,a.id(),decide(Decision.ACCEPT,0)).status()).isEqualTo("ACCEPTED");
        j.update("UPDATE public.products SET content_revision=content_revision+1 WHERE product_id=?",product);var shown=chat.detail(buyer,conversation,null,50).offers().getFirst();assertThat(shown.status()).isEqualTo("VOIDED");assertThat(shown.closedReason()).isEqualTo("LISTING_CHANGED");assertThat(shown.canCheckout()).isFalse();
        assertThatThrownBy(()->checkout.buyNow(buyer,buy(address,null,a.id()))).isInstanceOf(CommunicationException.class);assertThat(offers.needsVoid(conversation)).isTrue();offers.voidConversation(conversation);
        assertThat(j.queryForObject("SELECT status||':'||closed_reason FROM public.offers WHERE offer_id=?",String.class,a.id())).isEqualTo("VOIDED:LISTING_CHANGED");assertThat(offers.needsVoid(conversation)).isFalse();
        assertThatThrownBy(()->j.update("UPDATE public.offers SET offered_item_price=70000 WHERE offer_id=?",a.id())).isInstanceOf(org.springframework.dao.DataAccessException.class);assertThat(propose().status()).isEqualTo("PENDING");}
    @Test void changedListingPreventsAcceptOfPendingOffer(){var a=propose();j.update("UPDATE public.products SET content_revision=content_revision+1 WHERE product_id=?",product);assertThatThrownBy(()->offers.decide(seller,a.id(),decide(Decision.ACCEPT,0))).isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).code()).isEqualTo("OFFER_LISTING_CHANGED");assertThat(offers.decide(seller,a.id(),decide(Decision.REJECT,0)).status()).isEqualTo("REJECTED");}
    // TASK-0149 BR-UC19-07: đề nghị mới không có hạn; expiresAt của client bị bỏ qua.
    @Test void clientExpiryIsIgnored(){var a=offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("80000"),Instant.now().plusSeconds(1)));assertThat(a.expiresAt()).isNull();assertThat(j.queryForObject("SELECT product_content_revision IS NOT NULL FROM public.offers WHERE offer_id=?",Boolean.class,a.id())).isTrue();}
    @Test void acceptedPriceIsBoundOnceAndCheckoutRetryReturnsSameOrder(){var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));var preview=checkout.getCheckoutPreview(buyer,product,null,a.id());assertThat(preview.listedPrice()).isEqualByComparingTo("100000");assertThat(preview.agreedPrice()).isEqualByComparingTo("80000");var request=buy(address,null,a.id());var order=checkout.buyNow(buyer,request);assertThat(order.subtotal()).isEqualByComparingTo("80000");assertThat(checkout.buyNow(buyer,request).orderId()).isEqualTo(order.orderId());assertThat(id("SELECT count(*) FROM og_compat.conversation_order_links WHERE conversation_id=? AND order_id=?",conversation,order.orderId())).isEqualTo(1);assertThatThrownBy(()->checkout.buyNow(other,buy(address,null,a.id()))).isInstanceOf(CommunicationException.class);assertThatThrownBy(()->checkout.buyNow(buyer,buy(address,"changed",a.id()))).isInstanceOf(CommunicationException.class);j.update("UPDATE og_compat.orders SET status='CANCELLED',cancelled_at=CURRENT_TIMESTAMP,cancellation_reason='QA cancellation' WHERE order_id=?",order.orderId());assertThat(checkout.buyNow(buyer,request).orderId()).isEqualTo(order.orderId());assertThatThrownBy(()->checkout.buyNow(buyer,buy(address,null,a.id()))).isInstanceOf(CommunicationException.class);}
    @Test void chatOnlyBanDoesNotCancelPreviouslyAcceptedPurchase(){var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));restrict(Scope.CHAT);assertThat(chat.detail(buyer,conversation,null,50).offers().getFirst().canCheckout()).isTrue();assertThat(checkout.buyNow(buyer,buy(address,null,a.id())).subtotal()).isEqualByComparingTo("80000");}
    @Test void acceptAndRejectRaceHasOnlyOneWinner()throws Exception{var a=propose();ExecutorService pool=Executors.newFixedThreadPool(2);CountDownLatch start=new CountDownLatch(1);try{Callable<Boolean> accept=()->{start.await();try{offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));return true;}catch(CommunicationException e){return false;}};Callable<Boolean> reject=()->{start.await();try{offers.decide(seller,a.id(),decide(Decision.REJECT,0));return true;}catch(CommunicationException e){return false;}};var first=pool.submit(accept);var second=pool.submit(reject);start.countDown();assertThat((first.get(20,TimeUnit.SECONDS)?1:0)+(second.get(20,TimeUnit.SECONDS)?1:0)).isEqualTo(1);}finally{pool.shutdownNow();}}
    @Test void messageRaceWithSameKeyCreatesOneRow()throws Exception{UUID key=UUID.randomUUID();ExecutorService pool=Executors.newFixedThreadPool(2);try{Callable<Long> send=()->chat.send(buyer,conversation,new Send(key,"Same",null)).id();var a=pool.submit(send);var b=pool.submit(send);assertThat(a.get(20,TimeUnit.SECONDS)).isEqualTo(b.get(20,TimeUnit.SECONDS));assertThat(id("SELECT count(*) FROM og_compat.messages WHERE conversation_id=?",conversation)).isEqualTo(1);}finally{pool.shutdownNow();}}
    // TASK-0140: tin văn bản không còn ghi outbox; đề nghị giá vẫn ghi OFFER_PROPOSED nên dùng nó để kiểm tra tính nguyên tử.
    @Test void failedOutboxRollsBackMessage(){doThrow(new IllegalStateException("QA outbox failed")).when(outbox).enqueue(anyString(),anyLong(),anyList());assertThatThrownBy(this::propose).isInstanceOf(org.springframework.dao.DataAccessException.class);assertThat(id("SELECT count(*) FROM og_compat.messages WHERE conversation_id=?",conversation)).isZero();assertThat(id("SELECT count(*) FROM public.offers WHERE conversation_id=?",conversation)).isZero();}
    @Test void plainTextDoesNotWriteGeneralNotice(){reset(outbox);chat.send(buyer,conversation,new Send(UUID.randomUUID(),"Hello",null));verify(outbox,never()).enqueue(anyString(),anyLong(),anyList());assertThat(chat.list(seller,"",0,20).unread()).isEqualTo(1);}
    @Test void privateImageRetryQuotaAndExpiry()throws Exception{UUID key=UUID.randomUUID();var a=media.send(buyer,conversation,key,image(),"QA");assertThat(media.send(buyer,conversation,key,image(),"QA").id()).isEqualTo(a.id());assertThat(media.read(seller,a.id()).bytes()).isEqualTo(image().getBytes());assertThatThrownBy(()->media.read(other,a.id())).isInstanceOf(CommunicationException.class);for(int n=0;n<4;n++)media.send(buyer,conversation,UUID.randomUUID(),image(),"");assertThat(chat.detail(buyer,conversation,null,50).quota().images()).isEqualTo(5);assertThatThrownBy(()->media.send(buyer,conversation,UUID.randomUUID(),image(),"")).isInstanceOf(CommunicationException.class);j.update("UPDATE public.messages SET media_expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE message_id=?",a.id());media.cleanup(a.id());assertThatThrownBy(()->media.read(buyer,a.id())).isInstanceOf(CommunicationException.class);}
    @Test void openOrderHoldsExpiredMedia(){var a=media.send(buyer,conversation,UUID.randomUUID(),image(),"");checkout.buyNow(buyer,buy(address,null,null));j.update("UPDATE public.messages SET media_expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE message_id=?",a.id());media.cleanup(a.id());assertThat(media.read(buyer,a.id()).bytes()).isNotEmpty();}
    @Test void cleanupRetriesProviderFailureWithoutDeletingHistory(){var a=media.send(buyer,conversation,UUID.randomUUID(),image(),"");j.update("UPDATE public.messages SET media_expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE message_id=?",a.id());doThrow(new IllegalStateException("QA deletion failed")).when(storage).delete(any());media.cleanup(a.id());assertThat(j.queryForObject("SELECT media_metadata->>'cleanupDone' FROM public.messages WHERE message_id=?",String.class,a.id())).isNull();reset(storage);media.cleanup(a.id());assertThat(j.queryForObject("SELECT media_metadata->>'cleanupDone' FROM public.messages WHERE message_id=?",String.class,a.id())).isEqualTo("true");assertThat(chat.detail(buyer,conversation,null,50).messages().items()).hasSize(1);}
    @Test void noticesArePrivateAndPointBackToConversation(){propose();while(notifications.dispatchBatch()>0){}var list=notifications.list(seller,0,20);assertThat(list.items()).hasSize(1);assertThat(list.items().getFirst().conversationId()).isEqualTo(conversation);assertThat(list.items().getFirst().destination()).isEqualTo("CONVERSATION");assertThat(notifications.list(other,0,20).items()).isEmpty();}
    @Test void concurrentOfferCheckoutReturnsOneOrder()throws Exception{var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));var request=buy(address,null,a.id());ExecutorService pool=Executors.newFixedThreadPool(2);CountDownLatch gate=new CountDownLatch(1);try{Callable<Long> run=()->{gate.await();return checkout.buyNow(buyer,request).orderId();};var first=pool.submit(run);var second=pool.submit(run);gate.countDown();assertThat(first.get(20,TimeUnit.SECONDS)).isEqualTo(second.get(20,TimeUnit.SECONDS));assertThat(id("SELECT count(*) FROM og_compat.order_items WHERE accepted_offer_id=?",a.id())).isEqualTo(1);}finally{pool.shutdownNow();}}
    @Test void invalidAddressRollsBackOfferBindingAndReservation(){var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));assertThatThrownBy(()->checkout.buyNow(buyer,buy(999999L,null,a.id()))).isInstanceOf(RuntimeException.class);assertThat(j.queryForObject("SELECT checkout_request FROM public.offers WHERE offer_id=?",String.class,a.id())).isNull();assertThat(j.queryForObject("SELECT status FROM og_compat.products WHERE product_id=?",String.class,product)).isEqualTo("ACTIVE");assertThat(checkout.buyNow(buyer,buy(address,null,a.id())).subtotal()).isEqualByComparingTo("80000");}
    @Test void reportedMessageIsHeldBeforeCleanup(){var a=media.send(buyer,conversation,UUID.randomUUID(),image(),"");j.update("INSERT INTO og_compat.reports(reporter_id,reported_user_id,message_id,reason) VALUES(?,?,?,'OTHER')",seller,buyer,a.id());assertThat(j.queryForObject("SELECT media_status FROM public.messages WHERE message_id=?",String.class,a.id())).isEqualTo("HOLD_FOR_DISPUTE");j.update("UPDATE public.messages SET media_expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE message_id=?",a.id());media.cleanup(a.id());assertThat(media.read(seller,a.id()).bytes()).isNotEmpty();}
    @Test void negotiatedOrderNoticeCommitsOnceWithCheckout(){var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));var request=buy(address,null,a.id());var order=checkout.buyNow(buyer,request);checkout.buyNow(buyer,request);while(notifications.dispatchBatch()>0){}assertThat(notifications.list(seller,0,20).items().stream().filter(n->n.type().equals("OFFER_ORDERED")).toList()).hasSize(1);assertThat(notifications.list(buyer,0,20).items().stream().filter(n->n.type().equals("OFFER_ORDERED")).toList()).hasSize(1);assertThat(id("SELECT count(*) FROM og_compat.order_items WHERE order_id=?",order.orderId())).isEqualTo(1);}
    // TASK-0148
    @Test void moderationChatRestrictionAlsoBlocksOffers(){
        j.update("UPDATE public.users SET chat_restricted_until=CURRENT_TIMESTAMP+INTERVAL '7 days' WHERE user_id=?",buyer);
        assertThat(chat.detail(buyer,conversation,null,50).canOffer()).isFalse();
        assertThatThrownBy(this::propose).isInstanceOf(CommunicationException.class).hasMessageContaining("tạm ngưng quyền gửi tin nhắn");
        assertThat(id("SELECT count(*) FROM public.offers WHERE conversation_id=?",conversation)).isZero();
    }
    @Test void captionWithPhoneIsBlockedAndNothingIsStored(){
        assertThatThrownBy(()->media.send(buyer,conversation,UUID.randomUUID(),image(),"Zalo mình 0912 345 678 nhé")).isInstanceOf(CommunicationException.class).hasMessageContaining("Hồ sơ #");
        assertThat(id("SELECT count(*) FROM og_compat.messages WHERE conversation_id=?",conversation)).isZero();
        assertThat(id("SELECT count(*) FROM public.chat_moderation_reports WHERE conversation_id=? AND offender_id=? AND reporter_id IS NULL AND status='PENDING'",conversation,buyer)).isEqualTo(1);
        verify(storage,never()).store(any(),anyString(),anyString());
    }
    @Test void userReportedChatMediaIsHeldBeforeCleanup(){
        var a=media.send(buyer,conversation,UUID.randomUUID(),image(),"");
        assertThat(chat.reportMessage(seller,conversation,a.id(),new ReportMessage("Ảnh có số điện thoại")).status()).isEqualTo("REPORTED");
        j.update("UPDATE public.messages SET media_expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE message_id=?",a.id());
        media.cleanup(a.id());
        assertThat(media.read(seller,a.id()).bytes()).isNotEmpty();
        j.update("UPDATE public.chat_moderation_reports SET status='RESOLVED',resolved_at=CURRENT_TIMESTAMP-INTERVAL '8 days' WHERE flagged_message_id=?",a.id());
        media.cleanup(a.id());
        assertThatThrownBy(()->media.read(seller,a.id())).isInstanceOf(CommunicationException.class);
    }
    // TASK-0149 BR-UC19-11: chấp nhận giá mới thay giá đã chấp nhận cũ chưa dùng.
    @Test void newAcceptanceSupersedesOlderAcceptedPrice(){
        var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));
        var b=offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("90000"),null));
        assertThat(j.queryForObject("SELECT status FROM public.offers WHERE offer_id=?",String.class,a.id())).isEqualTo("ACCEPTED");
        offers.decide(seller,b.id(),decide(Decision.ACCEPT,0));
        assertThat(j.queryForObject("SELECT status||':'||closed_reason FROM public.offers WHERE offer_id=?",String.class,a.id())).isEqualTo("SUPERSEDED:SUPERSEDED_BY_ACCEPT");
        assertThatThrownBy(()->checkout.buyNow(buyer,buy(address,null,a.id()))).isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).code()).isEqualTo("OFFER_SUPERSEDED");
        assertThat(checkout.buyNow(buyer,buy(address,null,b.id())).subtotal()).isEqualByComparingTo("90000");
    }
    // TASK-0149 BR-UC19-08: tin bị gỡ thì đề nghị còn mở hết hiệu lực, cả hai bên nhận OFFER_VOIDED.
    @Test void removedListingVoidsOpenOffersAndNotifiesBoth(){
        var a=propose();offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));var b=offers.propose(buyer,conversation,new Proposal(UUID.randomUUID(),new BigDecimal("90000"),null));
        j.update("UPDATE public.products SET status='HIDDEN',deleted_at=CURRENT_TIMESTAMP WHERE product_id=?",product);
        offers.voidConversation(conversation);
        assertThat(j.queryForList("SELECT status||':'||closed_reason FROM public.offers WHERE offer_id IN (?,?) ORDER BY offer_id",String.class,a.id(),b.id())).containsExactly("VOIDED:LISTING_REMOVED","VOIDED:LISTING_REMOVED");
        while(notifications.dispatchBatch()>0){}
        assertThat(notifications.list(buyer,0,20).items().stream().filter(n->n.type().equals("OFFER_VOIDED")).count()).isEqualTo(2);
        assertThat(notifications.list(seller,0,20).items().stream().filter(n->n.type().equals("OFFER_VOIDED")).count()).isEqualTo(2);
    }
    // TASK-0149 BR-UC19-13: tối đa 10 đề nghị mỗi tài khoản mỗi hội thoại trong 24 giờ.
    @Test void offerRateLimitPerConversation(){
        for(int n=0;n<10;n++)propose();
        assertThatThrownBy(this::propose).isInstanceOf(CommunicationException.class).extracting(e->((CommunicationException)e).status()).isEqualTo(429);
        assertThat(id("SELECT count(*) FROM public.offers WHERE conversation_id=? AND status='PENDING'",conversation)).isEqualTo(1);
    }
    // TASK-0149: guard DB chỉ cho đóng đề nghị còn mở, có lý do khớp trạng thái.
    @Test void databaseGuardsClosedOfferTransitions(){
        var a=propose();
        assertThatThrownBy(()->j.update("UPDATE public.offers SET status='SUPERSEDED',responded_at=CURRENT_TIMESTAMP,version=version+1 WHERE offer_id=?",a.id())).isInstanceOf(org.springframework.dao.DataAccessException.class);
        assertThatThrownBy(()->j.update("UPDATE public.offers SET status='VOIDED',closed_reason='SUPERSEDED_BY_ACCEPT',closed_at=CURRENT_TIMESTAMP,responded_at=CURRENT_TIMESTAMP,version=version+1 WHERE offer_id=?",a.id())).isInstanceOf(org.springframework.dao.DataAccessException.class);
        offers.decide(seller,a.id(),decide(Decision.ACCEPT,0));var order=checkout.buyNow(buyer,buy(address,null,a.id()));assertThat(order.orderId()).isPositive();
        assertThatThrownBy(()->j.update("UPDATE public.offers SET status='VOIDED',closed_reason='SOLD_OUT',closed_at=CURRENT_TIMESTAMP,responded_at=CURRENT_TIMESTAMP,version=version+1 WHERE offer_id=?",a.id())).isInstanceOf(org.springframework.dao.DataAccessException.class);
    }
}
