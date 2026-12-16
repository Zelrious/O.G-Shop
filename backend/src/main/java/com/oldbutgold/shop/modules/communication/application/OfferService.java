package com.oldbutgold.shop.modules.communication.application;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.Thread;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository;
import com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade;
import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import static com.oldbutgold.shop.modules.communication.application.ChatService.problem;
@Service
public class OfferService {
    private final ChatService chat;private final ChatRepository messages;private final OfferRepository repository;
    private final ConversationCommerceFacade commerce;private final PlatformNotificationFacade notices;private final Clock clock;
    public OfferService(ChatService chat,ChatRepository messages,OfferRepository repository,ConversationCommerceFacade commerce,PlatformNotificationFacade notices,Clock clock){this.chat=chat;this.messages=messages;this.repository=repository;this.commerce=commerce;this.notices=notices;this.clock=clock;}
    private Map<String,Object> normalized(Object value){return messages.decode(messages.encode(value));}
    /** BR-UC19-13: tối đa 10 đề nghị (kể cả trả giá khác) mỗi tài khoản mỗi hội thoại trong 24 giờ. */
    static final int OFFER_LIMIT_PER_DAY=10;
    private void requireOfferQuota(long conversation,long actor){
        if(repository.createdSince(conversation,actor,clock.instant().minus(Duration.ofHours(24)))>=OFFER_LIMIT_PER_DAY)
            throw problem(429,"OFFER_RATE_LIMITED","Bạn đã gửi tối đa "+OFFER_LIMIT_PER_DAY+" đề nghị trong hội thoại này trong 24 giờ. Vui lòng thử lại sau.");
    }
    private BigDecimal price(BigDecimal value){if(value==null||value.signum()<=0||value.stripTrailingZeros().scale()>0||value.precision()>15)throw problem(400,"OFFER_PRICE_INVALID","Giá đề nghị phải là số nguyên dương, tối đa15 chữ số.");return value.stripTrailingZeros();}
    /** QA 2026-12-08 #12 (NEG-05): đề nghị và trả giá khác không được vượt giá niêm yết hiện tại; bằng giá vẫn nhận. */
    private static void requireWithinListedPrice(BigDecimal amount,com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade.Product product){
        if(product.price()!=null&&amount.compareTo(product.price())>0)
            throw problem(400,"OFFER_PRICE_ABOVE_LISTED","Giá đề nghị không được cao hơn giá niêm yết ("+product.price().toPlainString()+"đ).");
    }
    @Transactional public Offer propose(long actor,long conversation,Proposal body){
        Thread initial=chat.owned(actor,conversation,false);repository.lockCommand(body.clientId());chat.lockParties(initial);
        var product=chat.product(initial.product(),true);Thread c=chat.owned(actor,conversation,true);
        var request=normalized(Map.of("actor",actor,"conversation",conversation,"body",body));
        var replay=repository.creation(body.clientId());
        if(replay.isPresent()){var saved=replay.get();if(!saved.creation().equals(request))throw problem(409,"OFFER_COMMAND_CONFLICT","Mã đề nghị đã dùng cho thao tác khác.");return saved.offer();}
        if(actor!=c.buyer())throw problem(403,"OFFER_BUYER_REQUIRED","Người mua gửi đề nghị đầu tiên; người bán có thể trả giá khác khi phản hồi.");
        // Đề nghị giá tạo tin OFFER và thông báo cho đối tác, nên phải qua cùng kiểm tra quyền gửi tin
        // (gồm lệnh cấm chat do KTV đặt qua chat_restricted_until) như tin văn bản.
        chat.requireSending(actor,c);
        chat.requireNegotiation(c,product);expire(c);voidInvalid(c,product);
        requireOfferQuota(conversation,actor);
        // TASK-0149: đề nghị không còn hạn theo thời gian; expiresAt của client bị bỏ qua.
        BigDecimal amount=price(body.price());requireWithinListedPrice(amount,product);var fees=commerce.fees(amount);
        if(fees.sellerFee().compareTo(amount)>0)throw problem(400,"OFFER_PRICE_INVALID","Giá đề nghị chưa đủ trả phí giao dịch hiện hành.");
        // BR-UC19-10: đề nghị mới thay đề nghị đang chờ (của mình hoặc giá bên kia vừa trả lại).
        var superseded=repository.pendingOffer(conversation);
        if(superseded.isPresent()&&!repository.close(superseded.get(),"SUPERSEDED","SUPERSEDED_BY_NEW_OFFER",actor))throw problem(409,"OFFER_VERSION_CONFLICT","Đề nghị đang chờ vừa thay đổi. Tải lại hội thoại.");
        long id=repository.create(c.id(),actor,body.clientId(),amount,null,null,product,fees,request);
        long message=messages.append(c.id(),actor,offerMessageKey(body.clientId()),"OFFER","Đề nghị giá",null,id,null,null,null);
        chat.notifyMessage(c,actor,message,"Đề nghị trả giá mới",superseded.isPresent()?"Có đề nghị giá mới thay cho đề nghị đang chờ trước đó.":"Có đề nghị giá mới trong hội thoại của bạn.","OFFER_PROPOSED");
        return repository.get(id,false).orElseThrow().offer();
    }
    @Transactional public Offer decide(long actor,long id,Decide body){
        var lookup=repository.get(id,false).orElseThrow(()->problem(404,"OFFER_NOT_FOUND","Không tìm thấy đề nghị trong phạm vi của bạn."));
        Thread initial=chat.owned(actor,lookup.offer().conversationId(),false);repository.lockCommand(body.commandKey());chat.lockParties(initial);
        var product=chat.product(initial.product(),true);Thread c=chat.owned(actor,initial.id(),true);
        var request=normalized(Map.of("actor",actor,"offerId",id,"body",body));
        var replay=repository.decision(body.commandKey());
        if(replay.isPresent()){var saved=replay.get();if(!saved.decision().equals(request))throw problem(409,"OFFER_COMMAND_CONFLICT","Mã quyết định đã dùng cho thao tác khác.");return body.action()==Decision.COUNTER?repository.creation(body.commandKey()).orElseThrow().offer():saved.offer();}
        expire(c);var old=repository.get(id,true).orElseThrow();Offer offer=old.offer();
        if(offer.status().equals("SUPERSEDED"))throw problem(409,"OFFER_SUPERSEDED","Đề nghị đã được thay bằng đề nghị mới hơn. Tải lại hội thoại.");
        if(offer.status().equals("VOIDED"))throw problem(409,"OFFER_VOIDED","Đề nghị đã hết hiệu lực vì tin đã bán hết, bị gỡ hoặc thay đổi nội dung.");
        if(offer.version()!=body.expectedVersion())throw problem(409,"OFFER_VERSION_CONFLICT","Đề nghị đã thay đổi. Tải lại hội thoại.");
        if(!offer.status().equals("PENDING"))throw problem(409,"OFFER_STATE_CONFLICT","Đề nghị không còn chờ phản hồi.");
        chat.requireSending(actor,c);
        if(body.action()==Decision.WITHDRAW){if(actor!=offer.proposerId())throw problem(403,"OFFER_ACTION_FORBIDDEN","Chỉ bên gửi được rút đề nghị.");}
        else if(actor==offer.proposerId())throw problem(403,"OFFER_ACTION_FORBIDDEN","Bên gửi không tự phản hồi đề nghị của mình.");
        if(body.action()==Decision.ACCEPT||body.action()==Decision.COUNTER){
            chat.requireNegotiation(c,product);
            if(!old.matches(product))throw problem(409,"OFFER_LISTING_CHANGED","Tin đã thay đổi nội dung kể từ khi đề nghị được gửi nên đề nghị không còn hiệu lực. Hãy gửi đề nghị mới.");
        }
        if(body.action()==Decision.COUNTER)requireOfferQuota(c.id(),actor);
        String state=switch(body.action()){case ACCEPT->"ACCEPTED";case REJECT->"REJECTED";case COUNTER->"COUNTERED";case WITHDRAW->"WITHDRAWN";};
        repository.decide(old,actor,state,body.commandKey(),request);long result=id;
        if(body.action()==Decision.COUNTER){
            BigDecimal amount=price(body.price());requireWithinListedPrice(amount,product);var fees=commerce.fees(amount);
            if(fees.sellerFee().compareTo(amount)>0)throw problem(400,"OFFER_PRICE_INVALID","Giá trả khác chưa đủ trả phí giao dịch.");
            result=repository.create(c.id(),actor,body.commandKey(),amount,null,id,product,fees,normalized(Map.of("actor",actor,"conversation",c.id(),"counterTo",id,"body",body)));
            long message=messages.append(c.id(),actor,offerMessageKey(body.commandKey()),"OFFER","Đề nghị giá khác",null,result,null,null,null);
            chat.notifyMessage(c,actor,message,"Đề nghị trả giá khác","Đối tác đã đưa ra giá khác.","OFFER_COUNTERED");
        }else{
            // BR-UC19-11: chấp nhận giá mới thay các giá đã chấp nhận trước đó chưa dùng cho đơn.
            if(body.action()==Decision.ACCEPT)for(var other:repository.openOffers(c.id(),true))
                if(other.offer().id()!=id&&"ACCEPTED".equals(other.offer().status())&&!repository.close(other,"SUPERSEDED","SUPERSEDED_BY_ACCEPT",actor))
                    throw problem(409,"OFFER_VERSION_CONFLICT","Giá đã chấp nhận trước đó vừa thay đổi. Tải lại hội thoại.");
            long message=messages.append(c.id(),actor,UUID.nameUUIDFromBytes(("offer-decision:"+body.commandKey()).getBytes(java.nio.charset.StandardCharsets.UTF_8)),"SYSTEM",switch(body.action()){case ACCEPT->"Đã chấp nhận giá. Chưa giữ hàng; người mua cần đặt đơn.";case REJECT->"Đã từ chối đề nghị giá.";case WITHDRAW->"Đã rút đề nghị giá.";default->"Đã phản hồi giá.";},null,null,null,null,null);
            noticePeer(c,actor,"offer-decision:"+id+":"+body.commandKey(),"OFFER_DECIDED","Kết quả thương lượng",state.equals("ACCEPTED")?"Giá đã được chấp nhận. Chưa giữ hàng hoặc tạo đơn; mở hội thoại để đặt mua.":"Đề nghị đã được "+(state.equals("REJECTED")?"từ chối.":"rút lại."),message);
        }
        return repository.get(result,false).orElseThrow().offer();
    }
    public void expire(Thread c){for(Offer o:repository.expire(c.id()))noticeBoth(c,"offer-expired:"+o.id(),"OFFER_EXPIRED","Đề nghị đã hết hạn","Đề nghị chưa được phản hồi trong thời hạn. Bạn có thể tiếp tục trao đổi.",o.version());}
    /** BR-UC19-08: đóng VOIDED các đề nghị còn mở khi hàng đã bán hết, tin bị xóa/gỡ hoặc nội dung đổi. Gọi khi đã khóa hai bên và sản phẩm. */
    public List<Offer> voidInvalid(Thread c,ConversationCatalogFacade.Product product){
        var closed=new ArrayList<Offer>();
        for(var open:repository.openOffers(c.id(),true)){
            String reason=open.voidReason(product);
            if(reason!=null&&repository.close(open,"VOIDED",reason,null)){
                closed.add(open.offer());
                noticeBoth(c,"offer-voided:"+open.offer().id(),"OFFER_VOIDED","Đề nghị giá hết hiệu lực",voidMessage(reason),open.offer().version()+1);
            }
        }
        return closed;
    }
    static String voidMessage(String reason){return switch(reason){
        case "SOLD_OUT"->"Sản phẩm đã bán hết nên đề nghị giá không còn hiệu lực.";
        case "LISTING_REMOVED"->"Tin đăng đã bị gỡ nên đề nghị giá không còn hiệu lực.";
        default->"Người bán đã thay đổi nội dung tin nên đề nghị giá không còn hiệu lực. Bạn có thể gửi đề nghị mới.";};}
    /** Sweeper: hội thoại có đề nghị còn mở, đọc theo con trỏ. */
    @Transactional(readOnly=true) public List<Long> openConversations(long after,int limit){return repository.openConversations(after,limit);}
    /** Kiểm tra không khóa: hội thoại có đề nghị cần đóng VOIDED không. */
    @Transactional(readOnly=true) public boolean needsVoid(long conversation){
        var thread=messages.thread(conversation);if(thread.isEmpty())return false;
        var product=chat.findProduct(thread.get().product(),false);if(product.isEmpty())return false;
        return repository.openOffers(conversation,false).stream().anyMatch(o->o.voidReason(product.get())!=null);
    }
    @Transactional public void voidConversation(long conversation){
        var thread=messages.thread(conversation);if(thread.isEmpty())return;
        chat.lockParties(thread.get());
        var product=chat.findProduct(thread.get().product(),true);if(product.isEmpty())return;
        messages.thread(conversation).ifPresent(c->voidInvalid(c,product.get()));
    }
    @Transactional(readOnly=true) public List<Long> expiredConversations(){return repository.expiredConversations();}
    @Transactional public void expireConversation(long conversation){var thread=messages.thread(conversation);if(thread.isPresent()){chat.lockParties(thread.get());messages.thread(conversation).ifPresent(this::expire);}}
    private void noticeBoth(Thread c,String key,String type,String title,String content,long revision){notices.enqueue(key,c.id(),List.of(new PlatformNotificationFacade.Notice(c.buyer(),type,title,content,PlatformNotificationFacade.Destination.CONVERSATION,c.id(),revision),new PlatformNotificationFacade.Notice(c.seller(),type,title,content,PlatformNotificationFacade.Destination.CONVERSATION,c.id(),revision)));}
    private void noticePeer(Thread c,long actor,String key,String type,String title,String content,long revision){long peer=actor==c.buyer()?c.seller():c.buyer();notices.enqueue(key,c.id(),List.of(new PlatformNotificationFacade.Notice(peer,type,title,content,PlatformNotificationFacade.Destination.CONVERSATION,c.id(),revision)));}
    private UUID offerMessageKey(UUID client){return UUID.nameUUIDFromBytes(("offer-message:"+client).getBytes(java.nio.charset.StandardCharsets.UTF_8));}
}
