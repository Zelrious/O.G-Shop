package com.oldbutgold.shop.modules.communication.application;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.*;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.Thread;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository;
import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade;
import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade.Product;
import com.oldbutgold.shop.modules.commerce.application.CartAvailabilityNotificationFacade;
import com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade;
import com.oldbutgold.shop.modules.identity.application.ConversationIdentityFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.platform.application.InteractionAuditFacade;
import com.oldbutgold.shop.modules.trustsafety.application.ConversationEvidenceFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.access.AccessDeniedException;
import com.oldbutgold.shop.modules.identity.application.RegistrationException;
import java.time.*;
import java.util.*;
@Service
public class ChatService {
    private final InteractionAuditFacade audit;
    private final ChatRepository repository;private final OfferRepository offers;private final ConversationCatalogFacade catalog;
    private final ConversationCommerceFacade commerce;private final ConversationIdentityFacade identity;private final PlatformNotificationFacade notices;private final ConversationEvidenceFacade evidence;private final Clock clock;
    private final TextModerator textModerator;
    private CartAvailabilityNotificationFacade cartAvailabilityNotifications;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setCartAvailabilityNotifications(@org.springframework.context.annotation.Lazy CartAvailabilityNotificationFacade cartAvailabilityNotifications) {
        this.cartAvailabilityNotifications = cartAvailabilityNotifications;
    }
    public ChatService(ChatRepository repository,OfferRepository offers,ConversationCatalogFacade catalog,ConversationCommerceFacade commerce,
      ConversationIdentityFacade identity,PlatformNotificationFacade notices,ConversationEvidenceFacade evidence,Clock clock,InteractionAuditFacade audit,TextModerator textModerator){this.repository=repository;this.offers=offers;this.catalog=catalog;this.commerce=commerce;this.identity=identity;this.notices=notices;this.evidence=evidence;this.clock=clock;this.audit=audit;this.textModerator=textModerator;}
    public Thread owned(long actor,long id,boolean lock){identity.customer(actor);return repository.owned(actor,id,lock).orElseThrow(()->problem(404,"CONVERSATION_NOT_FOUND","Không có hội thoại trong phạm vi của bạn."));}
    public Product product(long id,boolean lock){return catalog.product(id,lock).orElseThrow(()->problem(404,"CHAT_PRODUCT_NOT_FOUND","Không tìm thấy thông tin sản phẩm."));}
    public Optional<Product> findProduct(long id,boolean lock){return catalog.product(id,lock);}
    public void lockParties(Thread c){identity.lockPair(c.buyer(),c.seller());}
    public void requireSending(long actor,Thread c){
        identity.requireChat(actor);
        Instant restrictedUntil = repository.getChatRestrictedUntil(actor);
        if (restrictedUntil != null && restrictedUntil.isAfter(clock.instant())) {
            throw problem(403, "CHAT_RESTRICTED", "Tài khoản của bạn đang bị tạm ngưng quyền gửi tin nhắn do vi phạm chính sách kiểm duyệt.");
        }
        if(!"ACTIVE".equals(c.status()))throw problem(409,"CONVERSATION_CLOSED","Hội thoại chỉ có thể xem lịch sử.");
        if(repository.blockedForChat(c.buyer(),c.seller())&&!commerce.openObligations(c.buyer(),c.seller(),c.product()))throw problem(403,"SELLER_BUYER_BLOCKED","Không thể gửi tin nhắn mới do có quan hệ chặn giữa hai tài khoản. Hồ sơ và nghĩa vụ cũ vẫn được giữ.");
    }
    public void requireNegotiation(Thread c,Product p){
        identity.requireChat(c.buyer());identity.requireChat(c.seller());
        requirePurchase(c,p);
        if(!"ACTIVE".equals(c.status()))throw problem(409,"CONVERSATION_CLOSED","Hội thoại chỉ có thể xem lịch sử.");
    }
    public void requireTradingParties(long buyer,long seller){identity.customer(buyer);if(!identity.customer(seller).seller())throw problem(403,"SELLER_REQUIRED","Đối tác không còn quyền bán.");}
    public void requirePurchase(Thread c,Product p){
        identity.requireTrade(c.buyer(),c.seller(),p.requiresEkyc());
        if(p.deleted()||!"ACTIVE".equals(p.status())||p.available()<1)throw problem(409,"PRODUCT_UNAVAILABLE","Sản phẩm không còn đủ điều kiện mua hoặc thương lượng. Bạn vẫn xem được lịch sử chat.");
        if(repository.blockedForPurchase(c.buyer(),c.seller()))throw problem(403,"SELLER_BUYER_BLOCKED","Không thể mua hàng hoặc thương lượng mới do có quan hệ chặn giữa hai tài khoản.");
    }
    @Transactional(readOnly=true) public Conversations list(long actor,String query,int page,int size){
        identity.customer(actor);String q=query==null?"":query.strip();if(q.length()>100)throw problem(400,"CHAT_QUERY_INVALID","Từ khóa tối đa100 ký tự.");
        int pg=Math.max(0,page),sz=Math.max(1,Math.min(50,size));
        return new Conversations(repository.list(actor,q,pg,sz).stream().map(c->summary(actor,c)).toList(),pg,sz,repository.count(actor,q),repository.unread(actor,0));
    }
    @Transactional public Detail start(long actor,Start request){
        identity.customer(actor);Product p=product(request.productId(),false);long buyer=actor,seller=p.sellerId();
        ConversationCommerceFacade.OrderContext order=null;
        if(request.orderId()!=null){order=commerce.order(actor,request.orderId()).filter(o->o.products().contains(request.productId())).orElseThrow(()->problem(404,"ORDER_CHAT_NOT_FOUND","Đơn hàng không thuộc phạm vi của bạn hoặc không có sản phẩm này."));buyer=order.buyerId();seller=order.sellerId();}
        if(buyer==seller||seller!=p.sellerId()||!identity.customer(buyer).buyer()||!identity.customer(seller).seller())throw problem(400,"CHAT_PARTIES_INVALID","Không thể tạo hội thoại với chính mình hoặc đối tác không hợp lệ.");
        identity.lockPair(buyer,seller);
        var prior=repository.byProduct(buyer,seller,p.id());long id;
        if(prior.isPresent())id=prior.get().id();
        else {
            identity.requireChat(actor);
            if(order==null){identity.requireNewConversation(buyer,seller);p=product(p.id(),true);if(p.deleted()||!"ACTIVE".equals(p.status())||p.available()<1)throw problem(409,"PRODUCT_UNAVAILABLE","Tin không còn mở bán; hãy mở chat từ đơn cũ nếu có.");}
            if(repository.blockedForChat(buyer,seller)&&(order==null||!commerce.openObligations(buyer,seller,p.id())))throw problem(403,"SELLER_BUYER_BLOCKED","Không thể bắt đầu cuộc trò chuyện mới do có quan hệ chặn giữa hai tài khoản.");
            id=repository.create(buyer,seller,p.id(),p.title(),p.price(),p.thumbnail(),clock.instant());
        }
        if(order!=null){owned(actor,id,true);repository.linkOrder(id,order.id());}
        return detail(actor,id,null,50);
    }
    // Không readOnly: readSnapshot giữ khóa FOR KEY SHARE trên hội thoại để mốc đọc khớp đúng nội dung response (review PR #54).
    @Transactional public Detail detail(long actor,long id,Long before,int size){
        Thread c=owned(actor,id,false);Instant mark=repository.readSnapshot(id);Product p=product(c.product(),false);boolean send=true,trade=true;String why=null;
        try{requireSending(actor,c);}catch(AccessDeniedException|RegistrationException|CommunicationException e){send=false;why=e.getMessage();}
        try{requireNegotiation(c,p);}catch(AccessDeniedException|RegistrationException|CommunicationException e){trade=false;if(why==null)why=e.getMessage();}
        int limit=Math.min(50,Math.max(1,size));var stored=repository.visibleMessages(id,actor,before,limit+1,mark);boolean more=stored.size()>limit;
        var slice=stored.stream().limit(limit).map(m->message(m,actor)).toList();var chronological=new ArrayList<>(slice);Collections.reverse(chronological);
        Long next=more? slice.getLast().id():null;
        boolean purchase=true;try{requirePurchase(c,p);}catch(AccessDeniedException|RegistrationException|CommunicationException e){purchase=false;}
        final boolean maySend=send,mayTrade=trade,mayBuy=purchase;
        var history=offers.storedHistory(id).stream().map(saved->{
            Offer o=effective(saved.offer());
            // TASK-0149: đề nghị còn mở nhưng tin đã bán hết/bị gỡ/đổi nội dung hiển thị VOIDED ngay, trước khi sweeper ghi DB.
            String voided=o.status().equals("EXPIRED")?null:saved.voidReason(p);
            if(voided!=null)return o.closedForUi("VOIDED",voided,List.of(),false);
            var actions=new ArrayList<Decision>();boolean snapshot=saved.matches(p);
            if(o.status().equals("PENDING")&&maySend){if(o.proposerId()==actor)actions.add(Decision.WITHDRAW);else{actions.add(Decision.REJECT);if(mayTrade&&snapshot){actions.add(Decision.ACCEPT);actions.add(Decision.COUNTER);}}}
            return o.forUi(o.status(),actions,mayBuy&&snapshot&&actor==c.buyer()&&o.status().equals("ACCEPTED")&&o.orderId()==null);
        }).toList();
        List<Long> unseen=chronological.isEmpty()?List.of():repository.unseenImageIds(id,actor,chronological.getFirst().id(),chronological.getLast().id(),mark);
        return new Detail(summary(actor,c,mark),p,new Messages(chronological,next,repository.revokedImageIds(id,actor,500),unseen),history,repository.peerRead(id,actor),send,send&&trade,why,repository.quota(id,actor),clock.instant(),mark);
    }
    private Offer effective(Offer o){if("PENDING".equals(o.status())&&o.expiresAt()!=null&&!o.expiresAt().isAfter(clock.instant()))return new Offer(o.id(),o.conversationId(),o.proposerId(),o.parentId(),o.price(),"EXPIRED",o.createdAt(),o.expiresAt(),o.respondedAt(),o.respondedBy(),o.version(),o.productVersion(),o.orderId(),o.buyerFee(),o.sellerFee());return o;}
    public Conversation summary(long actor,Thread c){return summary(actor,c,null);}
    private Conversation summary(long actor,Thread c,Instant mark){
        long peer=actor==c.buyer()?c.seller():c.buyer();
        String name=identity.displayName(peer);
        String avatar=identity.avatarUrl(peer);
        Optional<String> myScope=repository.ownBlockScope(actor,peer);
        Optional<String> peerScope=repository.ownBlockScope(peer,actor);
        boolean blockedByMe=myScope.isPresent();
        boolean blockedByPeer=peerScope.isPresent();
        return new Conversation(c.id(),c.buyer(),c.seller(),c.product(),c.title(),c.thumbnail(),name,avatar,actor==c.seller()?"SELLER":"BUYER",c.activity(),repository.preview(c.id(),actor),repository.unread(actor,c.id(),mark),blockedByMe||blockedByPeer,blockedByMe,myScope.orElse(null),blockedByPeer,repository.pinned(actor,c.id()));
    }
    @Transactional(noRollbackFor = CommunicationException.class)
    public Message send(long actor,long id,Send request){
        Thread initial=owned(actor,id,false);lockParties(initial);Thread c=owned(actor,id,true);
        String text=request.text()==null?"":request.text().strip();if(text.isEmpty()||text.length()>2000)throw problem(400,"CHAT_TEXT_INVALID","Nội dung từ1 đến2000 ký tự.");
        var replay=repository.replay(id,request.clientId());
        if(replay.isPresent()){
            var m=replay.get();
            boolean contentMatch=m.content().equals(text)||"MASKED".equals(m.metadata().get("moderationStatus"));
            if(m.sender()!=actor||!m.type().equals("TEXT")||!contentMatch||!Objects.equals(m.reply(),request.replyTo()))throw problem(409,"CHAT_CLIENT_ID_CONFLICT","Mã gửi đã dùng cho nội dung khác.");
            return message(m);
        }
        var blockedReplay=priorModerationBlock(id,actor,request.clientId(),text);
        if(blockedReplay.isPresent())throw blockedReplay.get();
        requireSending(actor,c);
        if(request.replyTo()!=null&&repository.message(request.replyTo()).filter(m->m.conversation()==id).isEmpty())throw problem(400,"CHAT_REPLY_INVALID","Tin được trả lời không thuộc hội thoại.");

        var blocked=screenText(id,actor,request.clientId(),text,"TEXT");
        if(blocked.isPresent())throw blocked.get();

        long message=repository.append(id,actor,request.clientId(),"TEXT",text,request.replyTo(),null,null,null,null);
        // Tin nhắn thường chỉ báo qua chuông tin nhắn (số chưa đọc của hội thoại), không ghi vào chuông thông báo chung (TASK-0140).
        return message(repository.message(message).orElseThrow());
    }
    @Transactional public ReportResult reportMessage(long actor,long conversationId,long messageId,ReportMessage request){
        owned(actor,conversationId,true);
        var msg=repository.message(messageId).filter(m->m.conversation()==conversationId)
            .orElseThrow(()->problem(404,"CHAT_MESSAGE_NOT_FOUND","Không tìm thấy tin nhắn trong hội thoại này."));
        if(msg.sender()==actor)throw problem(400,"CANNOT_REPORT_OWN_MESSAGE","Không thể tự báo cáo tin nhắn của chính mình.");
        var existingIncidentReports=repository.findIncidentReportsForUpdate(conversationId,msg.sender(),messageId);
        if(existingIncidentReports!=null&&!existingIncidentReports.isEmpty()){
            var decided=existingIncidentReports.stream().filter(r->!"PENDING".equals(r.status())).findFirst();
            if(decided.isPresent()){
                var d=decided.get();
                String outcome="DISMISSED".equals(d.status())?"bác nghi vấn":"xử lý kiểm duyệt";
                return new ReportResult(messageId,conversationId,"ALREADY_DECIDED",
                    "Tin nhắn này đã được KTV "+outcome+" trước đó (hồ sơ #"+d.reportId()+").");
            }
            return new ReportResult(messageId,conversationId,"ALREADY_REPORTED",
                "Tin nhắn này đã được ghi nhận báo cáo trước đó. Bộ phận kiểm duyệt sẽ xem xét.");
        }
        if(repository.hasActiveUserReport(messageId,actor)){
            return new ReportResult(messageId,conversationId,"ALREADY_REPORTED","Bạn đã báo cáo tin nhắn này trước đó. Bộ phận kiểm duyệt sẽ xem xét.");
        }
        String reason=request!=null&&request.reason()!=null?request.reason().strip():"";
        String rawContent=msg.metadata()!=null&&msg.metadata().get("rawContent")!=null
            ?Objects.toString(msg.metadata().get("rawContent"),msg.content())
            :msg.content();
        if(rawContent==null||rawContent.isBlank())rawContent="["+msg.type()+"]";
        String flaggedContent=reason.isEmpty()?rawContent:"[Lý do báo cáo: "+reason+"] "+rawContent;
        long reportId=repository.createModerationReport(conversationId,msg.sender(),actor,messageId,"USER_REPORTED","MEDIUM","PENDING",flaggedContent,"[]");
        String safeReason=reason.isEmpty()?"Người dùng gửi báo cáo tin nhắn cần KTV kiểm tra.":"Người dùng báo cáo tin nhắn thủ công cần KTV kiểm tra.";
        enqueueKtvModerationNotification(reportId,"USER_REPORTED","MEDIUM",safeReason,true);
        return new ReportResult(messageId,conversationId,"REPORTED","Đã gửi báo cáo tin nhắn cho bộ phận kiểm duyệt.");
    }
    /**
     * Lần gửi lại (cùng clientId) của một tin đã bị chặn: trả lại đúng lỗi chặn cũ, không tạo hồ sơ mới.
     * Cùng clientId nhưng nội dung khác thì là xung đột mã gửi.
     */
    public Optional<CommunicationException> priorModerationBlock(long conversation,long actor,UUID clientId,String text){
        var prior=repository.findBlockedReportByClientId(conversation,actor,clientId);
        if(prior.isEmpty())return Optional.empty();
        if(!Objects.equals(prior.get().flaggedContent(),text))return Optional.of(problem(409,"CHAT_CLIENT_ID_CONFLICT","Mã gửi đã dùng cho nội dung khác."));
        return Optional.of(blockedModerationException(prior.get().severityLevel(),prior.get().reportId()));
    }
    /**
     * Quét văn bản người dùng nhập (tin nhắn hoặc chú thích ảnh/video). Nếu nghi vi phạm thì ghi log,
     * tạo hồ sơ KTV, báo KTV và trả về lỗi chặn. Caller chỉ ném lỗi này sau khi hồ sơ đã được lưu
     * (send dùng noRollbackFor, ChatMediaService commit transaction rồi mới ném).
     */
    public Optional<CommunicationException> screenText(long conversation,long actor,UUID clientId,String text,String channel){
        var moderation=textModerator.moderate(conversation,actor,text);
        if(!moderation.isViolation())return Optional.empty();
        String severity = moderation.severityLevel() != null ? moderation.severityLevel().toUpperCase(Locale.ROOT) : "MEDIUM";
        String violationType = moderation.violationType() != null ? moderation.violationType() : "POLICY_SUSPICION";
        String checkReason = moderation.reason() != null && !moderation.reason().isBlank()
            ? moderation.reason().strip()
            : "Hệ thống phát hiện dấu hiệu nghi vi phạm chính sách trao đổi.";
        long logId = repository.logModerationReturningId(conversation, actor, text, moderation.maskedText(), violationType, checkReason);
        Map<String, Object> evidenceMeta = new LinkedHashMap<>();
        evidenceMeta.put("source", "AUTO_DETECTED");
        if (clientId != null) {
            evidenceMeta.put("clientId", clientId.toString());
        }
        evidenceMeta.put("conversationId", conversation);
        evidenceMeta.put("logId", logId);
        evidenceMeta.put("reason", checkReason);
        evidenceMeta.put("channel", channel);
        long reportId = repository.createModerationReport(
            conversation,
            actor,
            null,
            null,
            violationType,
            severity,
            "PENDING",
            text,
            repository.encode(evidenceMeta)
        );
        enqueueKtvModerationNotification(reportId, violationType, severity, checkReason, false);
        return Optional.of(blockedModerationException(severity, reportId));
    }
    private CommunicationException blockedModerationException(String severity, long reportId) {
        if ("CRITICAL".equalsIgnoreCase(severity)) {
            return problem(
                403,
                "MESSAGE_BLOCKED_SECURITY",
                "Tin nhắn bị chặn không hiển thị cho đối tác do nghi vi phạm nghiêm trọng an ninh thông tin. Hồ sơ #" + reportId + " đã được chuyển KTV kiểm tra."
            );
        }
        return problem(
            403,
            "MESSAGE_BLOCKED_MODERATION",
            "Tin nhắn bị chặn không hiển thị cho đối tác do có dấu hiệu nghi vi phạm chính sách O.G Shop. Hồ sơ #" + reportId + " đã được chuyển KTV xem xét."
        );
    }
    void enqueueKtvModerationNotification(long reportId, String violationType, String severity, String checkReason, boolean manualReport) {
        List<Long> ktvIds = identity.activeKtvIds();
        if (ktvIds == null || ktvIds.isEmpty()) {
            return;
        }
        String typeLabel = violationTypeLabel(violationType);
        String title = manualReport
            ? "Báo cáo tin nhắn cần kiểm duyệt (#" + reportId + ")"
            : "Cảnh báo tin nhắn nghi vi phạm (#" + reportId + ")";
        String content = "Hồ sơ #" + reportId
            + " · Loại nghi vấn: " + typeLabel
            + " (Mức " + severity + "). Lý do kiểm tra: " + checkReason
            + " Mở hồ sơ để xem bằng chứng và quyết định xử lý.";
        List<PlatformNotificationFacade.Notice> list = ktvIds.stream()
            .map(ktvId -> new PlatformNotificationFacade.Notice(
                ktvId,
                manualReport ? "CHAT_MODERATION_REPORT" : "CHAT_MODERATION_ALERT",
                title,
                content,
                PlatformNotificationFacade.Destination.KTV_CHAT_MODERATION,
                reportId,
                1L
            ))
            .toList();
        notices.enqueue("chat-moderation-report:" + reportId, reportId, list);
    }
    private String violationTypeLabel(String violationType) {
        if (violationType == null) return "Nghi vi phạm chính sách";
        return switch (violationType) {
            case "POLITICAL_SUBVERSIVE" -> "Chính trị / An ninh thông tin";
            case "HATE_SPEECH_REGIONAL" -> "Kỳ thị vùng miền / Ngôn từ thù ghét";
            case "HARASSMENT_THREAT" -> "Đe dọa / Công kích cá nhân";
            case "OFFENSIVE_PROFANITY" -> "Ngôn từ tục tĩu / Xúc phạm";
            case "PHONE_LEAK" -> "Nghi lộ số điện thoại";
            case "PLATFORM_REDIRECT" -> "Nghi điều hướng ngoài sàn";
            case "OFF_PLATFORM_PAYMENT" -> "Nghi giao dịch ngoài sàn";
            case "PII_LEAK" -> "Nghi lộ giấy tờ tùy thân (CCCD/CMND)";
            case "USER_REPORTED" -> "Người dùng báo cáo";
            case "IMAGE_CONTACT_INFO" -> "Ảnh chứa thông tin liên hệ";
            case "IMAGE_QR_CODE" -> "Ảnh chứa mã QR";
            case "IMAGE_EXTERNAL_LINK" -> "Ảnh chứa liên kết ngoài sàn";
            case "IMAGE_NUDITY" -> "Ảnh khỏa thân / nhạy cảm";
            case "IMAGE_VIOLENCE" -> "Ảnh bạo lực";
            case "IMAGE_PROHIBITED_ITEM" -> "Ảnh hàng cấm";
            case "IMAGE_IDENTITY_DOCUMENT" -> "Ảnh giấy tờ tùy thân";
            case "IMAGE_OTHER" -> "Ảnh nghi vi phạm khác";
            case "IMAGE_SCAN_UNAVAILABLE" -> "Ảnh chưa quét được (agent lỗi)";
            default -> violationType;
        };
    }
    public Message message(StoredMessage m){return message(m,-1L);}
    /** {@code actor}: người xem; người gửi thấy thêm trạng thái quét ảnh của mình (TASK-0150). */
    public Message message(StoredMessage m,long actor){
        Media media=null;boolean attachment=Set.of("IMAGE","VIDEO").contains(m.type());boolean managed="CHAT_V31".equals(m.metadata().get("managedBy"));
        if(attachment){var data=m.metadata();boolean available=managed&&!"EXPIRED".equals(m.mediaStatus())&&(m.expires()==null||m.expires().isAfter(clock.instant())||retained(m));media=new Media(Objects.toString(data.get("mime"),m.type().equals("IMAGE")?"image/jpeg":"video/mp4"),((Number)data.getOrDefault("bytes",0)).longValue(),data.get("duration") instanceof Number n?n.doubleValue():null,available);}
        String moderationStatus=m.metadata()!=null?Objects.toString(m.metadata().get("moderationStatus"),null):null;
        String violationType=m.metadata()!=null?Objects.toString(m.metadata().get("violationType"),null):null;
        return new Message(m.id(),m.sender(),m.type(),attachment&&!managed?"":m.content(),m.created(),m.reply(),m.offer(),media,moderationStatus,violationType,ChatMediaScan.visibleStatus(m,actor,clock.instant()));
    }
    private boolean retained(StoredMessage message){Thread c=repository.thread(message.conversation()).orElseThrow();return commerce.retainMedia(c.buyer(),c.seller(),c.product())||evidence.retainsMessage(message.id())||repository.hasModerationHold(message.id());}
    public void notifyMessage(Thread c,long actor,long message,String title,String body,String type){
        long peer=actor==c.buyer()?c.seller():c.buyer();
        if(peer==actor||peer<=0)return;
        try{
            var recipient=identity.customer(peer);
            if(!recipient.buyer()&&!recipient.seller())return;
        }catch(AccessDeniedException|RegistrationException|CommunicationException ignored){
            return;
        }
        notices.enqueue("chat-message:"+message,c.id(),List.of(new PlatformNotificationFacade.Notice(peer,type,title,body,PlatformNotificationFacade.Destination.CONVERSATION,c.id(),message)));
    }
    @Transactional public void read(long actor,long id,long message){read(actor,id,message,null);}
    /** Xác nhận đọc tới {@code message}; {@code readMark} là mốc đọc của lần tải người nhận đã xem ({@link Detail#readMark()}). */
    @Transactional public void read(long actor,long id,long message,Instant readMark){read(actor,id,message,readMark,null);}
    /** Như trên; {@code from} là id nhỏ nhất của lần tải đó — chỉ ảnh giao muộn trong {@code from}..{@code message} được tính đã xem. */
    @Transactional public void read(long actor,long id,long message,Instant readMark,Long from){
        if(from!=null&&from>message)throw problem(400,"READ_RANGE_INVALID","Phạm vi xác nhận đọc không hợp lệ.");
        owned(actor,id,true);repository.read(id,actor,message,readMark,from);}
    /** Số hội thoại tối đa một người được ghim. */
    public static final int MAX_PINNED=5;
    @Transactional public void pin(long actor,long id,boolean pinned){
        // Khóa hội thoại khi ghim để không chen với lệnh xóa đang chạy.
        owned(actor,id,pinned);
        if(!pinned){repository.unpin(actor,id);return;}
        if(!repository.listed(actor,id))throw problem(409,"CHAT_CONVERSATION_CLEARED","Bạn đã xóa hội thoại này. Hội thoại sẽ hiện lại khi có tin nhắn mới.");
        repository.lockPins(actor);
        if(repository.pinned(actor,id))return;
        if(repository.pinnedCount(actor)>=MAX_PINNED)throw problem(409,"CHAT_PIN_LIMIT","Bạn chỉ ghim được tối đa "+MAX_PINNED+" hội thoại. Hãy bỏ ghim một hội thoại khác.");
        repository.pin(actor,id);
    }
    /** Xóa hội thoại ở phía {@code actor}: ẩn mọi tin hiện có và bỏ ghim. Người còn lại và KTV vẫn thấy đủ; có tin mới thì hội thoại hiện lại. */
    @Transactional public void clear(long actor,long id){owned(actor,id,true);repository.clear(actor,id);}
    @Transactional(readOnly=true) public List<Block> blocks(long actor){identity.customer(actor);return repository.blocks(actor);}
    @Transactional(readOnly=true) public List<Map<String,Object>> searchBuyers(long actor,String query){identity.customer(actor);String q=query==null?"":query.strip();if(q.length()<2)return List.of();if(q.length()>100)throw problem(400,"CHAT_QUERY_INVALID","Từ khóa quá dài.");return repository.searchBuyers(actor,q);}
    @Transactional public List<Block> block(long actor,BlockInput request){
        identity.requireBlockManager(actor);
        long targetId=request.buyerId();
        if(actor==targetId)throw problem(400,"BLOCK_TARGET_INVALID","Không thể tự chặn tài khoản của chính mình.");
        try{identity.customer(targetId);}catch(AccessDeniedException ex){throw problem(400,"BLOCK_TARGET_INVALID","Tài khoản cần chặn không hợp lệ.");}
        identity.lockPair(actor,targetId);
        String reason=request.reason()==null?null:request.reason().strip();
        String scope=request.blockScope()==null?"ALL":request.blockScope().name();
        var existing=repository.blocks(actor).stream().filter(b->b.buyerId()==targetId).findFirst();
        boolean before=existing.isPresent()||repository.ownBlockScope(actor,targetId).isPresent();
        String oldReason=existing.map(b->Objects.toString(b.reason(),"")).orElse("");
        String oldScope=existing.map(b->Objects.toString(b.blockScope(),"ALL")).orElse("ALL");
        if(before!=request.blocked()||(request.blocked()&&(!Objects.equals(oldReason,Objects.toString(reason,""))||!Objects.equals(oldScope,scope)))){
            repository.block(actor,targetId,reason,request.blocked(),scope);
            audit.blockChanged(actor,targetId,before,request.blocked(),reason);
            if(cartAvailabilityNotifications!=null){
                cartAvailabilityNotifications.onPurchaseBlockChanged(actor,targetId,request.blocked(),scope,actor+":"+targetId);
            }
        }
        return repository.blocks(actor);
    }
    public static CommunicationException problem(int status,String code,String message){return new CommunicationException(status,code,message);}
}
