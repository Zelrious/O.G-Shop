package com.oldbutgold.shop.modules.communication.application;
import org.springframework.stereotype.Component;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
@Component
@ConditionalOnProperty(name="app.chat.expiry-enabled",havingValue="true",matchIfMissing=true)
public class OfferExpiryScheduler {
    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(OfferExpiryScheduler.class);
    private final OfferService offers;
    public OfferExpiryScheduler(OfferService offers){this.offers=offers;}
    @Scheduled(fixedDelayString="${app.chat.expiry-delay-ms:30000}") public void expire(){
        // Dữ liệu cũ còn expires_at vẫn được đóng EXPIRED.
        for(long id:offers.expiredConversations())offers.expireConversation(id);
        // TASK-0149 (BR-UC19-08): đề nghị còn mở hết hiệu lực khi hàng bán hết, tin bị xóa/gỡ hoặc nội dung đổi.
        long after=0;
        while(true){
            var batch=offers.openConversations(after,200);
            for(long id:batch){
                after=id;
                try{if(offers.needsVoid(id))offers.voidConversation(id);}
                catch(RuntimeException e){log.warn("Không kiểm được hiệu lực đề nghị của hội thoại {}: {}",id,e.getMessage());}
            }
            if(batch.size()<200)break;
        }
    }
}
