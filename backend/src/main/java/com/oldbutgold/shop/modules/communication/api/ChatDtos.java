package com.oldbutgold.shop.modules.communication.api;
import com.fasterxml.jackson.annotation.JsonAlias;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade.Product;
public final class ChatDtos {
    private ChatDtos(){}
    public record Start(@NotNull @Positive Long productId,Long orderId) {}
    public record Send(@NotNull UUID clientId,@NotBlank @Size(max=2000) String text,Long replyTo) {}
    /** {@code readMark}: mốc đọc lấy từ {@link Detail#readMark()} của lần tải người nhận đã xem; thiếu thì chỉ dời cursor. */
    /** {@code fromMessageId}: id nhỏ nhất của lần tải đó; thiếu thì coi như trang 50 tin mới nhất tại {@code readMark}. */
    public record Read(@Positive long messageId,Instant readMark,@Positive Long fromMessageId) {
        public Read(long messageId){this(messageId,null,null);}
        public Read(long messageId,Instant readMark){this(messageId,readMark,null);}
    }
    public record Proposal(@NotNull UUID clientId,@NotNull @DecimalMin(value="1",message="Giá đề nghị phải từ 1đ trở lên.") @Digits(integer=15,fraction=0,message="Giá đề nghị phải là số nguyên đồng, tối đa 15 chữ số.") BigDecimal price,Instant expiresAt) {}
    public enum Decision { ACCEPT,REJECT,COUNTER,WITHDRAW }
    public record Decide(@NotNull UUID commandKey,@NotNull Decision action,@Min(0) long expectedVersion,
                         @DecimalMin(value="1",message="Giá đề nghị phải từ 1đ trở lên.") @Digits(integer=15,fraction=0,message="Giá đề nghị phải là số nguyên đồng, tối đa 15 chữ số.") BigDecimal price,Instant expiresAt) {}
    public record Conversation(long id,long buyerId,long sellerId,long productId,String title,String thumbnail,
                               String partnerName,String partnerAvatarUrl,String role,Instant lastActivity,String preview,long unread,
                               boolean blocked,boolean blockedByMe,String myBlockScope,boolean blockedByPeer,boolean pinned) {
        public Conversation(long id,long buyerId,long sellerId,long productId,String title,String thumbnail,
                            String partnerName,String role,Instant lastActivity,String preview,long unread,boolean blocked){
            this(id,buyerId,sellerId,productId,title,thumbnail,partnerName,null,role,lastActivity,preview,unread,blocked,false,null,false,false);
        }
    }
    public record Pin(@NotNull Boolean pinned) {}
    public record Conversations(List<Conversation> items,int page,int size,long total,long unread) {}
    public record Media(String mime,long bytes,Double duration,boolean available) {}
    /** {@code scanStatus}: chỉ trả cho người gửi khi ảnh đang chờ agent quét ({@code PENDING}) hoặc bị chặn ({@code BLOCKED}); còn lại null (TASK-0150). */
    public record Message(long id,long senderId,String type,String content,Instant createdAt,Long replyTo,Long offerId,Media media,String moderationStatus,String violationType,String scanStatus) {
        public Message(long id,long senderId,String type,String content,Instant createdAt,Long replyTo,Long offerId,Media media){this(id,senderId,type,content,createdAt,replyTo,offerId,media,null,null,null);}
        public Message(long id,long senderId,String type,String content,Instant createdAt,Long replyTo,Long offerId,Media media,String moderationStatus,String violationType){this(id,senderId,type,content,createdAt,replyTo,offerId,media,moderationStatus,violationType,null);}
    }
    /**
     * @param revokedIds ảnh của đối tác đã bị chặn (KTV/agent) trong hội thoại — client xóa khỏi bộ nhớ đệm kể cả ở trang
     *                   lịch sử cũ đã tải, giải phóng blob và đóng lightbox (review PR #54). Chỉ có id, không có nội dung.
     */
    /** {@code unseenIds}: ảnh giao muộn trong trang này mà người xem chưa xác nhận đã xem (review PR #54). */
    public record Messages(List<Message> items,Long nextBefore,List<Long> revokedIds,List<Long> unseenIds) {
        public Messages(List<Message> items,Long nextBefore){this(items,nextBefore,List.of(),List.of());}
        public Messages(List<Message> items,Long nextBefore,List<Long> revokedIds){this(items,nextBefore,revokedIds,List.of());}
    }
    public record Offer(long id,long conversationId,long proposerId,Long parentId,BigDecimal price,String status,
                        Instant createdAt,Instant expiresAt,Instant respondedAt,Long respondedBy,long version,
                        long productVersion,Long orderId,BigDecimal buyerFee,BigDecimal sellerFee,List<Decision> allowedActions,boolean canCheckout,
                        Instant closedAt,String closedReason) {
        public Offer(long id,long conversationId,long proposerId,Long parentId,BigDecimal price,String status,Instant createdAt,Instant expiresAt,Instant respondedAt,Long respondedBy,long version,long productVersion,Long orderId,BigDecimal buyerFee,BigDecimal sellerFee){this(id,conversationId,proposerId,parentId,price,status,createdAt,expiresAt,respondedAt,respondedBy,version,productVersion,orderId,buyerFee,sellerFee,List.of(),false,null,null);}
        public Offer(long id,long conversationId,long proposerId,Long parentId,BigDecimal price,String status,Instant createdAt,Instant expiresAt,Instant respondedAt,Long respondedBy,long version,long productVersion,Long orderId,BigDecimal buyerFee,BigDecimal sellerFee,List<Decision> allowedActions,boolean canCheckout){this(id,conversationId,proposerId,parentId,price,status,createdAt,expiresAt,respondedAt,respondedBy,version,productVersion,orderId,buyerFee,sellerFee,allowedActions,canCheckout,null,null);}
        public Offer forUi(String state,List<Decision> actions,boolean checkout){return new Offer(id,conversationId,proposerId,parentId,price,state,createdAt,expiresAt,respondedAt,respondedBy,version,productVersion,orderId,buyerFee,sellerFee,actions,checkout,closedAt,closedReason);}
        /** TASK-0149: trạng thái hiệu dụng khi đọc (đề nghị còn mở nhưng tin đã bán hết/gỡ/đổi nội dung, chờ sweeper ghi DB). */
        public Offer closedForUi(String state,String reason,List<Decision> actions,boolean checkout){return new Offer(id,conversationId,proposerId,parentId,price,state,createdAt,expiresAt,respondedAt,respondedBy,version,productVersion,orderId,buyerFee,sellerFee,actions,checkout,closedAt,reason);}
    }
    public record Quota(int images,int videos,long bytes,int maxImages,int maxVideos,long maxBytes,String date) {}
    public record Detail(Conversation conversation,Product product,Messages messages,List<Offer> offers,
                         long peerReadMessageId,boolean canSend,boolean canOffer,String restrictionReason,Quota quota,Instant serverTime,
                         Instant readMark) {
        public Detail(Conversation conversation,Product product,Messages messages,List<Offer> offers,long peerReadMessageId,boolean canSend,
                      boolean canOffer,String restrictionReason,Quota quota,Instant serverTime){
            this(conversation,product,messages,offers,peerReadMessageId,canSend,canOffer,restrictionReason,quota,serverTime,null);
        }
    }
    public enum BlockScope { CHAT, PURCHASE, ALL }
    public record Block(long buyerId,String name,Instant blockedAt,String reason,String blockScope) {
        public Block(long buyerId,String name,Instant blockedAt,String reason){this(buyerId,name,blockedAt,reason,"ALL");}
    }
    public record BlockInput(@JsonAlias("targetUserId") @Positive long buyerId,@Size(max=500) String reason,boolean blocked,BlockScope blockScope) {
        public BlockInput(long buyerId,String reason,boolean blocked){this(buyerId,reason,blocked,BlockScope.ALL);}
    }
    public record ReportMessage(@Size(max=500) String reason) {}
    public record ReportResult(long messageId,long conversationId,String status,String message) {}
}
