package com.oldbutgold.shop.modules.communication.infrastructure.persistence;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.communication.application.CommunicationException;
import org.springframework.stereotype.Repository;
import org.springframework.jdbc.core.JdbcTemplate;
import java.math.BigDecimal;
import java.sql.*;
import java.time.*;
import java.util.*;
@Repository
public class ChatRepository {
    private final JdbcTemplate jdbc;private final ObjectMapper json;
    public ChatRepository(JdbcTemplate jdbc,ObjectMapper json){this.jdbc=jdbc;this.json=json;}
    public record Thread(long id,long buyer,long seller,long product,String title,String thumbnail,Instant activity,String status) {}
    private Thread mapThread(ResultSet r,int n)throws SQLException{return new Thread(r.getLong("conversation_id"),r.getLong("buyer_id"),r.getLong("seller_id"),r.getLong("product_id"),r.getString("product_title_snapshot"),r.getString("product_thumbnail_snapshot"),r.getTimestamp("last_activity_at").toInstant(),r.getString("status"));}
    public Optional<Thread> owned(long actor,long id,boolean lock){return jdbc.query("SELECT * FROM public.conversations WHERE record_type='conversations' AND conversation_id=? AND ? IN(buyer_id,seller_id)"+(lock?" FOR UPDATE":""),this::mapThread,id,actor).stream().findFirst();}
    public Optional<Thread> byProduct(long buyer,long seller,long product){return jdbc.query("SELECT * FROM public.conversations WHERE record_type='conversations' AND buyer_id=? AND seller_id=? AND product_id=?",this::mapThread,buyer,seller,product).stream().findFirst();}
    public Optional<Thread> findBuyerProductConversation(long buyer,long product){return jdbc.query("SELECT * FROM public.conversations WHERE record_type='conversations' AND buyer_id=? AND product_id=? ORDER BY conversation_id DESC LIMIT 1",this::mapThread,buyer,product).stream().findFirst();}
    public Optional<Thread> thread(long id){return jdbc.query("SELECT * FROM public.conversations WHERE record_type='conversations' AND conversation_id=?",this::mapThread,id).stream().findFirst();}
    /** Tùy chọn riêng của người xem (V79); tham số: actor. */
    private static final String PREFERENCE=" LEFT JOIN public.conversation_user_preferences p ON p.conversation_id=c.conversation_id AND p.user_id=? ";
    /** Hội thoại đã xóa chỉ hiện lại khi có tin mới mà người xem được thấy; tham số: actor. */
    private static final String LISTED="(p.cleared_through_message_id IS NULL OR EXISTS(SELECT 1 FROM og_compat.messages x WHERE x.conversation_id=c.conversation_id AND x.deleted_at IS NULL"
        +" AND x.message_id>p.cleared_through_message_id AND NOT (x.sender_id<>? AND "+hiddenFromRecipient("x")+"))) ";
    /** Điều kiện tin nằm sau mốc đã xóa của người xem; tham số: conversation, actor. */
    private static final String AFTER_CLEARED=" AND message_id>COALESCE((SELECT p.cleared_through_message_id FROM public.conversation_user_preferences p WHERE p.conversation_id=? AND p.user_id=?),0)";
    /** Hội thoại đang hiện trong hộp thư của {@code actor}, tức chưa xóa hoặc đã có tin mới. */
    public boolean listed(long actor,long id){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM public.conversations c"+PREFERENCE+" WHERE c.conversation_id=? AND "+LISTED+")",Boolean.class,actor,id,actor));}
    public boolean pinned(long actor,long id){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM public.conversation_user_preferences WHERE user_id=? AND conversation_id=? AND pinned_at IS NOT NULL)",Boolean.class,actor,id));}
    public long pinnedCount(long actor){return jdbc.queryForObject("SELECT count(*) FROM public.conversation_user_preferences WHERE user_id=? AND pinned_at IS NOT NULL",Long.class,actor);}
    /** Tuần tự hóa các lệnh ghim của một người để không vượt giới hạn khi gửi đồng thời. */
    public void lockPins(long actor){jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended('chat-pin:'||?,0))",rs->{},String.valueOf(actor));}
    public void pin(long actor,long id){jdbc.update("""
        INSERT INTO public.conversation_user_preferences(user_id,conversation_id,pinned_at) VALUES(?,?,clock_timestamp())
        ON CONFLICT(user_id,conversation_id) DO UPDATE SET pinned_at=excluded.pinned_at,updated_at=now()""",actor,id);}
    public void unpin(long actor,long id){jdbc.update("UPDATE public.conversation_user_preferences SET pinned_at=NULL,updated_at=now() WHERE user_id=? AND conversation_id=? AND pinned_at IS NOT NULL",actor,id);}
    /** Gọi khi đang giữ khóa hội thoại nên không tin nào chen vào giữa lúc lấy mốc. */
    public void clear(long actor,long id){jdbc.update("""
        INSERT INTO public.conversation_user_preferences(user_id,conversation_id,cleared_through_message_id)
        VALUES(?,?,(SELECT COALESCE(max(message_id),0) FROM og_compat.messages WHERE conversation_id=?))
        ON CONFLICT(user_id,conversation_id) DO UPDATE SET pinned_at=NULL,cleared_through_message_id=excluded.cleared_through_message_id,updated_at=now()""",actor,id,id);}
    public List<Thread> list(long actor,String query,int page,int size){
        return jdbc.query("""
            SELECT c.* FROM public.conversations c"""+PREFERENCE+"""
             WHERE c.record_type='conversations' AND ? IN(c.buyer_id,c.seller_id) AND """+LISTED+"""
             AND c.product_title_snapshot ILIKE '%'||?||'%' ORDER BY p.pinned_at DESC NULLS LAST,c.last_activity_at DESC,c.conversation_id DESC LIMIT ? OFFSET ?
            """,this::mapThread,actor,actor,actor,com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(query),size,(long)page*size);
    }
    public long count(long actor,String query){return jdbc.queryForObject("SELECT count(*) FROM public.conversations c"+PREFERENCE+" WHERE c.record_type='conversations' AND ? IN(c.buyer_id,c.seller_id) AND "+LISTED+" AND c.product_title_snapshot ILIKE '%'||?||'%'",Long.class,actor,actor,actor,com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(query));}
    /** TASK-0150: ảnh đang chờ agent quét chỉ ẩn với người nhận trong khoảng này, sau đó vẫn giao (an toàn khi worker dừng). */
    public static final int SCAN_PENDING_GRACE_SECONDS=120;
    /** Ảnh người nhận chưa được thấy: bị chặn, hoặc đang chờ quét trong {@link #SCAN_PENDING_GRACE_SECONDS}. Khớp {@code ChatMediaScan.hiddenFromRecipient}. */
    public static String hiddenFromRecipient(String alias){return hiddenFromRecipient(alias,"CURRENT_TIMESTAMP");}
    /** Như trên nhưng tính mốc tự giao theo biểu thức thời điểm {@code at} (mốc đọc của lần tải, review PR #54). */
    public static String hiddenFromRecipient(String alias,String at){
        String a=alias==null||alias.isBlank()?"":alias+".";
        // COALESCE: ảnh không có trạng thái quét (gửi khi tắt tính năng) phải ra FALSE chứ không phải NULL, nếu không NOT(...) sẽ loại luôn ảnh đó.
        String status="COALESCE("+a+"media_metadata->'scan'->>'status','')";
        return "("+a+"message_type='IMAGE' AND ("+status+"='BLOCKED' OR ("+status+"='PENDING' AND "+a+"created_at>"+at+"-INTERVAL '"+SCAN_PENDING_GRACE_SECONDS+" seconds')))";
    }
    /**
     * Thời điểm ảnh có trạng thái quét bắt đầu hiện cho người nhận (null với tin thường): ảnh qua quét hoặc tự giao sau
     * {@link #SCAN_PENDING_GRACE_SECONDS}, hoặc KTV bác nghi vấn ({@code RELEASED}). Dùng để tin xuất hiện muộn — id nhỏ hơn
     * cursor đã đọc — vẫn được tính chưa đọc cho tới khi người nhận thực sự mở hội thoại sau thời điểm đó (review PR #54).
     */
    public static String visibleSince(String alias){
        String a=alias==null||alias.isBlank()?"":alias+".";
        String scan=a+"media_metadata->'scan'";
        String grace="("+a+"created_at+INTERVAL '"+SCAN_PENDING_GRACE_SECONDS+" seconds')";
        // visibleAt: giờ DB (clock_timestamp) lúc quyết định làm ảnh hiện ra, ghi khi đang giữ khóa hội thoại; bản ghi cũ dùng decidedAt/scannedAt.
        String released="COALESCE(("+scan+"->>'visibleAt')::timestamptz,("+scan+"->>'decidedAt')::timestamptz)";
        return "(CASE WHEN "+a+"message_type<>'IMAGE' OR "+scan+"->>'status' IS NULL THEN NULL"
            +" WHEN "+scan+"->>'status'='PENDING' THEN "+grace
            +" WHEN "+scan+"->>'status'='RELEASED' THEN CASE WHEN "+scan+"->>'previousStatus'='PENDING'"
            +" THEN LEAST("+released+","+grace+") ELSE "+released+" END"
            +" ELSE LEAST(COALESCE(("+scan+"->>'visibleAt')::timestamptz,("+scan+"->>'scannedAt')::timestamptz,"+grace+"),"+grace+") END)";
    }
    /**
     * Người nhận đã xác nhận xem ảnh ở đúng lần hiện ra hiện tại (review PR #54, lỗi phân trang): {@code recipientSeenAt} lưu mốc
     * {@link #visibleSince} của lần hiện ra đã được xem. Ảnh bị thu hồi rồi giao lại có mốc mới lớn hơn nên phải xem lại.
     * Hội thoại chỉ có hai người nên người nhận của một ảnh là duy nhất.
     */
    public static String seenByRecipient(String alias){
        String a=alias==null||alias.isBlank()?"":alias+".";
        return "(COALESCE(("+a+"media_metadata->>'recipientSeenAt')::timestamptz,'-infinity'::timestamptz)>="+visibleSince(alias)+")";
    }
    public long unread(long actor,long conversation){return unread(actor,conversation,null);}
    /** Số tin chưa đọc; {@code at} khác null thì tính ảnh tự giao theo mốc đọc của lần tải đó. */
    public long unread(long actor,long conversation,Instant at){
        List<Object> args=new ArrayList<>(List.of(actor,actor));String now="CURRENT_TIMESTAMP";
        if(at!=null){now="?::timestamptz";args.add(Timestamp.from(at));}
        if(conversation>0)args.add(conversation);
        return jdbc.queryForObject("""
        SELECT count(*) FROM og_compat.messages m JOIN og_compat.conversation_user_state s USING(conversation_id)
        LEFT JOIN public.conversation_user_preferences p ON p.conversation_id=s.conversation_id AND p.user_id=s.user_id
        WHERE s.user_id=? AND m.sender_id<>? AND m.deleted_at IS NULL AND m.message_id>COALESCE(p.cleared_through_message_id,0)
        AND (m.message_id>COALESCE(s.last_read_message_id,0) OR
        ("""+visibleSince("m")+">COALESCE(s.last_read_at,'-infinity'::timestamptz) AND NOT "+seenByRecipient("m")+"))"+"""
        AND NOT """+hiddenFromRecipient("m",now)+(conversation>0?" AND m.conversation_id=?":""),Long.class,args.toArray());}
    /** Xem trước tin mới nhất mà {@code actor} được thấy. */
    public String preview(long id,long actor){return jdbc.query("SELECT CASE WHEN message_type='TEXT' THEN left(content,90) WHEN message_type='OFFER' THEN 'Đề nghị trả giá' WHEN message_type='IMAGE' THEN 'Hình ảnh' WHEN message_type='VIDEO' THEN 'Video' ELSE 'Cập nhật hội thoại' END FROM og_compat.messages WHERE conversation_id=? AND deleted_at IS NULL AND NOT (sender_id<>? AND "+hiddenFromRecipient("")+")"+AFTER_CLEARED+" ORDER BY message_id DESC LIMIT 1",(r,n)->r.getString(1),id,actor,id,actor).stream().findFirst().orElse("");}
    public long create(long buyer,long seller,long product,String title,BigDecimal price,String thumbnail,Instant now){
        long id=jdbc.queryForObject("""
            INSERT INTO og_compat.conversations(buyer_id,seller_id,product_id,product_title_snapshot,product_price_at_start,product_thumbnail_snapshot,currency,last_activity_at)
            VALUES(?,?,?,?,?,?,'VND',?) RETURNING conversation_id
            """,Long.class,buyer,seller,product,title,price,thumbnail,Timestamp.from(now));
        for(long user:new long[]{buyer,seller})jdbc.update("INSERT INTO og_compat.conversation_user_state(conversation_id,user_id) VALUES(?,?)",id,user);
        return id;
    }
    public void linkOrder(long id,long order){if(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM og_compat.conversation_order_links WHERE conversation_id=? AND order_id=?)",Boolean.class,id,order)))jdbc.update("INSERT INTO og_compat.conversation_order_links(conversation_id,order_id) VALUES(?,?)",id,order);}
    // One-directional lookup: active block scope created by blocker -> blocked (seller_id=blocker, buyer_id=blocked).
    public Optional<String> ownBlockScope(long blocker,long blocked){return jdbc.query("SELECT COALESCE(block_scope,'ALL') FROM public.seller_buyer_blocks WHERE seller_id=? AND buyer_id=? AND unblocked_at IS NULL",(r,n)->r.getString(1),blocker,blocked).stream().findFirst();}
    public Optional<String> blockScope(long buyer,long seller){return ownBlockScope(seller,buyer);}
    // Bidirectional enforcement checks across both (u1, u2) and (u2, u1) directions.
    public boolean blocked(long u1,long u2){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM public.seller_buyer_blocks WHERE ((seller_id=? AND buyer_id=?) OR (seller_id=? AND buyer_id=?)) AND unblocked_at IS NULL)",Boolean.class,u1,u2,u2,u1));}
    public boolean blockedForChat(long u1,long u2){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM public.seller_buyer_blocks WHERE ((seller_id=? AND buyer_id=?) OR (seller_id=? AND buyer_id=?)) AND unblocked_at IS NULL AND COALESCE(block_scope,'ALL') IN ('CHAT','ALL'))",Boolean.class,u1,u2,u2,u1));}
    public boolean blockedForPurchase(long u1,long u2){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM public.seller_buyer_blocks WHERE ((seller_id=? AND buyer_id=?) OR (seller_id=? AND buyer_id=?)) AND unblocked_at IS NULL AND COALESCE(block_scope,'ALL') IN ('PURCHASE','ALL'))",Boolean.class,u1,u2,u2,u1));}
    public Set<Long> purchaseBlockedSellerIdsForBuyer(long viewerId){return new HashSet<>(jdbc.query("""
        SELECT CASE WHEN seller_id = ? THEN buyer_id ELSE seller_id END
        FROM public.seller_buyer_blocks
        WHERE (seller_id = ? OR buyer_id = ?)
          AND unblocked_at IS NULL
          AND COALESCE(block_scope, 'ALL') IN ('PURCHASE', 'ALL')
        """,(r,n)->r.getLong(1),viewerId,viewerId,viewerId));}
    /** TASK-0142: món Buyer đã chủ động trả giá (đề nghị do Buyer gửi) từ {@code since}. */
    public Map<Long,Instant> offeredProductsForBuyer(long buyerId,Instant since){
        Map<Long,Instant> out=new java.util.LinkedHashMap<>();
        jdbc.query("""
            SELECT c.product_id, MAX(o.created_at)
            FROM og_compat.offers o JOIN og_compat.conversations c ON c.conversation_id = o.conversation_id
            WHERE c.buyer_id = ? AND o.proposer_id = ? AND o.created_at >= ?
            GROUP BY c.product_id ORDER BY MAX(o.created_at) DESC, c.product_id DESC
            """,rs->{out.put(rs.getLong(1),rs.getTimestamp(2).toInstant());},buyerId,buyerId,java.sql.Timestamp.from(since));
        return out;
    }
    public long peerRead(long id,long actor){return jdbc.queryForObject("SELECT COALESCE(max(last_read_message_id),0) FROM og_compat.conversation_user_state WHERE conversation_id=? AND user_id<>?",Long.class,id,actor);}
    /**
     * Mốc đọc của một lần tải hội thoại (review PR #54). Giữ khóa FOR KEY SHARE trên hội thoại tới hết transaction: quyết định
     * làm ảnh hiện ra (agent, KTV) giữ FOR UPDATE nên hoặc đã commit trước mốc (có trong response, visibleAt &lt; mốc), hoặc phải
     * chờ transaction này xong rồi mới ghi visibleAt = clock_timestamp() &gt; mốc. Vậy ảnh có trong response ⇔ visibleSince ≤ mốc.
     */
    public Instant readSnapshot(long id){
        jdbc.query("SELECT conversation_id FROM public.conversations WHERE record_type='conversations' AND conversation_id=? FOR KEY SHARE",(r,n)->r.getLong(1),id);
        return jdbc.queryForObject("SELECT clock_timestamp()",Timestamp.class).toInstant();
    }
    /** Xác nhận đọc kiểu cũ: phạm vi mặc định là trang mới nhất tại mốc {@code seen}. */
    public void read(long id,long actor,long message,Instant seen){read(id,actor,message,seen,null);}
    /**
     * Xác nhận đọc (review PR #54). {@code seen} là mốc đọc của lần tải người nhận đã xem, {@code from}..{@code message} là phạm vi
     * tin của lần tải đó (thiếu {@code from} thì lấy trang 50 tin mới nhất tại mốc). Ảnh có trạng thái quét — kể cả ảnh
     * có id lớn hơn cursor cũ — chỉ được tính đã xem khi nằm trong phạm vi và hiện ra trước mốc; ảnh nằm ngoài trang vẫn giữ dấu chưa đọc vì {@code last_read_at}
     * bị chặn trần ngay dưới mốc hiện ra sớm nhất của các ảnh chưa xem. Cursor và last_read_at không lùi.
     * Không có mốc (client cũ) thì chỉ dời cursor.
     */
    public void read(long id,long actor,long message,Instant seen,Long from){
        if(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM og_compat.messages WHERE conversation_id=? AND message_id=?)",Boolean.class,id,message)))throw new CommunicationException(400,"READ_CURSOR_INVALID","Tin nhắn không thuộc hội thoại.");
        Timestamp mark=seen==null?null:Timestamp.from(seen);
        if(mark!=null){
            long lower=from!=null?from:latestPageFloor(id,actor,mark);
            String v=visibleSince("m");
            // Chỉ ảnh nằm trong phạm vi from..message của lần tải, hiện ra trước mốc và còn hiện lúc này. Ảnh có id lớn hơn cursor cũ
            // nhưng nằm ngoài trang (con trỏ còn đứng trước ảnh) không được tính đã xem: người nhận chưa tải nó (review cuối PR #54).
            jdbc.update("UPDATE public.messages p SET media_metadata=COALESCE(p.media_metadata,'{}'::jsonb)||jsonb_build_object('recipientSeenAt',x.v::text)"
                +" FROM (SELECT m.message_id,"+v+" v FROM og_compat.messages m WHERE m.conversation_id=? AND m.sender_id<>? AND m.deleted_at IS NULL AND m.message_id<=?"
                +" AND m.message_id>=?"
                +" AND "+v+"<=LEAST(?::timestamptz,clock_timestamp()) AND NOT "+hiddenFromRecipient("m")+" AND NOT "+seenByRecipient("m")+") x"
                +" WHERE p.record_type='messages' AND p.message_id=x.message_id",id,actor,message,lower,mark);
        }
        // Trần: ngay dưới mốc hiện ra sớm nhất của ảnh còn hiện mà người nhận chưa xem; ảnh đó vì vậy vẫn được tính chưa đọc.
        String cap="(SELECT min("+visibleSince("m")+")-INTERVAL '1 microsecond' FROM og_compat.messages m WHERE m.conversation_id=? AND m.sender_id<>? AND m.deleted_at IS NULL"
            +" AND NOT "+hiddenFromRecipient("m")+" AND "+visibleSince("m")+">(SELECT COALESCE(max(last_read_at),'-infinity'::timestamptz) FROM og_compat.conversation_user_state WHERE conversation_id=? AND user_id=?)"
            +" AND NOT "+seenByRecipient("m")+")";
        jdbc.update("UPDATE og_compat.conversation_user_state SET last_read_message_id=GREATEST(COALESCE(last_read_message_id,0),?),"
            +" last_read_at=CASE WHEN ?::timestamptz IS NULL THEN COALESCE(last_read_at,'-infinity'::timestamptz)"
            +" ELSE GREATEST(COALESCE(last_read_at,'-infinity'::timestamptz),LEAST(?::timestamptz,clock_timestamp(),"+cap+")) END"
            +" WHERE conversation_id=? AND user_id=?",message,mark,mark,id,actor,id,actor,id,actor);
    }
    /** Id nhỏ nhất của trang 50 tin mới nhất {@code actor} thấy tại mốc {@code mark}. */
    private long latestPageFloor(long id,long actor,Timestamp mark){
        Long floor=jdbc.queryForObject("SELECT min(message_id) FROM (SELECT message_id FROM og_compat.messages WHERE conversation_id=? AND deleted_at IS NULL AND NOT (sender_id<>? AND "
            +hiddenFromRecipient("","?::timestamptz")+") ORDER BY message_id DESC LIMIT 50) t",Long.class,id,actor,mark);
        return floor==null?Long.MAX_VALUE:floor;
    }
    /**
     * Ảnh giao muộn của đối tác trong khoảng {@code low}..{@code high} mà {@code actor} chưa xem (hiện ra sau
     * lần đọc, chưa xác nhận), bất kể {@code last_read_message_id} đã vượt qua hay chưa. Client dùng để biết
     * trang nào cần xác nhận đọc (kể cả khi mở trang lịch sử trước khi {@code POST /read} trang mới nhất hoàn tất),
     * tránh gửi lặp (review PR #54).
     */
    public List<Long> unseenImageIds(long id,long actor,long low,long high,Instant at){
        Timestamp mark=Timestamp.from(at);
        return jdbc.query("SELECT m.message_id FROM og_compat.messages m JOIN og_compat.conversation_user_state s ON s.conversation_id=m.conversation_id AND s.user_id=?"
            +" WHERE m.conversation_id=? AND m.sender_id<>? AND m.deleted_at IS NULL AND m.message_id BETWEEN ? AND ?"
            +" AND "+visibleSince("m")+">COALESCE(s.last_read_at,'-infinity'::timestamptz) AND NOT "+seenByRecipient("m")
            +" AND NOT "+hiddenFromRecipient("m","?::timestamptz")+" ORDER BY m.message_id",(r,n)->r.getLong(1),actor,id,actor,low,high,mark);
    }
    public record StoredMessage(long id,long conversation,long sender,String type,String content,Instant created,Long reply,Long offer,String object,Map<String,Object> metadata,String mediaStatus,Instant expires) {}
    private StoredMessage stored(ResultSet r,int n)throws SQLException{
        return new StoredMessage(r.getLong("message_id"),r.getLong("conversation_id"),r.getLong("sender_id"),r.getString("message_type"),r.getString("content"),r.getTimestamp("created_at").toInstant(),r.getObject("reply_to_message_id",Long.class),r.getObject("offer_id",Long.class),r.getString("cloudinary_public_id"),decode(r.getString("media_metadata")),r.getString("media_status"),instant(r,"media_expires_at"));
    }
    public Optional<StoredMessage> message(long id){return jdbc.query("SELECT * FROM og_compat.messages WHERE message_id=? AND deleted_at IS NULL",this::stored,id).stream().findFirst();}
    public Optional<StoredMessage> ownedMessage(long actor,long id){return jdbc.query("SELECT m.* FROM og_compat.messages m JOIN og_compat.conversations c USING(conversation_id) WHERE m.message_id=? AND m.deleted_at IS NULL AND ? IN(c.buyer_id,c.seller_id)",this::stored,id,actor).stream().findFirst();}
    /** Khóa hội thoại trước khi khóa tin: cùng thứ tự với các lối quyết định của KTV (TASK-0150, review PR #54). */
    public void lockConversationRow(long id){jdbc.query("SELECT conversation_id FROM public.conversations WHERE record_type='conversations' AND conversation_id=? FOR UPDATE",(r,n)->r.getLong(1),id);}
    /** Quyết định KTV mới nhất cho một tin (RESOLVED = xác nhận vi phạm, DISMISSED = bác). */
    public record KtvDecision(String status,long decidedBy,Instant decidedAt){}
    public Optional<KtvDecision> latestKtvDecision(long messageId){return jdbc.query("""
        SELECT status,resolved_by,resolved_at FROM public.chat_moderation_reports
        WHERE flagged_message_id=? AND status IN ('RESOLVED','DISMISSED') AND resolved_by IS NOT NULL
        ORDER BY resolved_at DESC NULLS LAST,report_id DESC LIMIT 1
        """,(r,n)->new KtvDecision(r.getString("status"),r.getLong("resolved_by"),instant(r,"resolved_at")),messageId).stream().findFirst();}
    public Optional<StoredMessage> lockMessage(long id){return jdbc.query("SELECT * FROM public.messages WHERE record_type='messages' AND message_id=? FOR UPDATE",this::stored,id).stream().findFirst();}
    public List<Long> cleanupCandidates(long after){return jdbc.query("SELECT message_id FROM public.messages WHERE record_type='messages' AND message_id>? AND media_metadata->>'managedBy'='CHAT_V31' AND coalesce(media_metadata->>'cleanupDone','false')<>'true' AND media_expires_at<=CURRENT_TIMESTAMP ORDER BY message_id LIMIT 50",(r,n)->r.getLong(1),after);}
    public void expireMedia(long id){jdbc.update("UPDATE public.messages SET media_status='EXPIRED' WHERE message_id=?",id);}
    public void cleanedMedia(long id){jdbc.update("UPDATE public.messages SET media_metadata=media_metadata||jsonb_build_object('cleanupDone',true,'cleanedAt',CURRENT_TIMESTAMP::text) WHERE message_id=? AND media_status='EXPIRED'",id);}
    public Optional<StoredMessage> replay(long conversation,UUID client){return jdbc.query("SELECT * FROM og_compat.messages WHERE conversation_id=? AND client_message_id=?",this::stored,conversation,client).stream().findFirst();}
    /** Id ảnh của đối tác đã bị chặn, để client thu hồi bản đã tải (review PR #54). */
    public List<Long> revokedImageIds(long id,long actor,int limit){return jdbc.query("SELECT message_id FROM og_compat.messages WHERE conversation_id=? AND sender_id<>? AND message_type='IMAGE' AND media_metadata->'scan'->>'status'='BLOCKED' ORDER BY message_id DESC LIMIT ?",(r,n)->r.getLong(1),id,actor,limit);}
    /** Tin {@code actor} được thấy: bỏ ảnh của đối tác đang chờ quét hoặc bị chặn (TASK-0150). */
    public List<StoredMessage> visibleMessages(long id,long actor,Long before,int size){return visibleMessages(id,actor,before,size,null);}
    /** Như trên, tính ảnh tự giao theo mốc đọc {@code at} để nội dung khớp đúng mốc trả cho client. */
    public List<StoredMessage> visibleMessages(long id,long actor,Long before,int size,Instant at){
        List<Object> args=new ArrayList<>(List.of(id,actor));String now="CURRENT_TIMESTAMP";
        if(at!=null){now="?::timestamptz";args.add(Timestamp.from(at));}
        args.add(id);args.add(actor);if(before!=null)args.add(before);args.add(size);
        return jdbc.query("SELECT * FROM og_compat.messages WHERE conversation_id=? AND deleted_at IS NULL AND NOT (sender_id<>? AND "+hiddenFromRecipient("",now)+")"+AFTER_CLEARED+(before==null?"":" AND message_id<?")+" ORDER BY message_id DESC LIMIT ?",this::stored,args.toArray());
    }
    /** Ảnh chờ agent quét, chưa có worker nhận hoặc lần nhận đã quá {@code claimedBeforeMs}. */
    public List<Long> pendingScans(long claimedBeforeMs,int limit){return jdbc.query("""
        SELECT message_id FROM public.messages WHERE record_type='messages' AND message_type='IMAGE' AND deleted_at IS NULL
          AND media_metadata->'scan'->>'status'='PENDING'
          AND COALESCE((media_metadata->'scan'->>'claimedAtMs')::bigint,0)<?
        ORDER BY message_id LIMIT ?
        """,(r,n)->r.getLong(1),claimedBeforeMs,limit);}
    /** Ghi trạng thái quét; ảnh chuyển từ ẩn (PENDING/BLOCKED) sang hiện được đóng {@code visibleAt} bằng giờ DB (xem {@link #readSnapshot}). */
    public void updateScan(long id,Map<String,Object> scan){String json=encode(scan);jdbc.update("""
        UPDATE public.messages SET media_metadata=jsonb_set(COALESCE(media_metadata,'{}'::jsonb),'{scan}',
          ?::jsonb||CASE WHEN (?::jsonb->>'status') IN ('CLEAN','REVIEW','UNSCANNED','RELEASED')
            AND COALESCE(media_metadata->'scan'->>'status','') IN ('PENDING','BLOCKED')
            THEN jsonb_build_object('visibleAt',clock_timestamp()::text) ELSE '{}'::jsonb END,true)
        WHERE record_type='messages' AND message_id=?""",json,json,id);}
    public List<StoredMessage> messages(long id,Long before,int size){return jdbc.query("SELECT * FROM og_compat.messages WHERE conversation_id=? AND deleted_at IS NULL"+(before==null?"":" AND message_id<?")+" ORDER BY message_id DESC LIMIT ?",this::stored,before==null?new Object[]{id,size}:new Object[]{id,before,size});}
    public long append(long conversation,long actor,UUID client,String type,String content,Long reply,Long offer,String object,Map<String,Object> metadata,Instant expires){
        long id=jdbc.queryForObject("""
            INSERT INTO og_compat.messages(conversation_id,sender_id,client_message_id,message_type,content,reply_to_message_id,offer_id,cloudinary_public_id,media_metadata,media_expires_at)
            VALUES(?,?,?,?,?,?,?,?,?::jsonb,?) RETURNING message_id
            """,Long.class,conversation,actor,client,type,content,reply,offer,object,metadata==null?null:encode(metadata),expires==null?null:Timestamp.from(expires));
        jdbc.update("UPDATE og_compat.conversations SET last_message_id=?,last_activity_at=CURRENT_TIMESTAMP WHERE conversation_id=?",id,conversation);
        return id;
    }
    public Quota quota(long conversation,long actor){
        var values=jdbc.query("SELECT images_sent,videos_sent,total_bytes_sent,quota_date FROM og_compat.chat_media_daily_quotas WHERE conversation_id=? AND sender_id=? AND quota_date=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date",
            (r,n)->new Quota(r.getInt(1),r.getInt(2),r.getLong(3),5,1,47185920L,r.getDate(4).toString()),conversation,actor);
        return values.stream().findFirst().orElseGet(()->new Quota(0,0,0,5,1,47185920L,jdbc.queryForObject("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text",String.class)));
    }
    public void consumeQuota(long conversation,long actor,String type,long bytes){
        Quota q=quota(conversation,actor);int images=q.images()+(type.equals("IMAGE")?1:0),videos=q.videos()+(type.equals("VIDEO")?1:0);
        if(images>5||videos>1||q.bytes()+bytes>47185920L)throw new CommunicationException(429,"CHAT_MEDIA_QUOTA","Đã vượt hạn mức media của hội thoại hôm nay.");
        if(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM og_compat.chat_media_daily_quotas WHERE conversation_id=? AND sender_id=? AND quota_date=?::date)",Boolean.class,conversation,actor,q.date())))jdbc.update("INSERT INTO og_compat.chat_media_daily_quotas(conversation_id,sender_id,quota_date,images_sent,videos_sent,total_bytes_sent) VALUES(?,?,?::date,?,?,?)",conversation,actor,q.date(),images,videos,bytes);
        else jdbc.update("UPDATE og_compat.chat_media_daily_quotas SET images_sent=?,videos_sent=?,total_bytes_sent=?,updated_at=CURRENT_TIMESTAMP WHERE conversation_id=? AND sender_id=? AND quota_date=?::date",images,videos,q.bytes()+bytes,conversation,actor,q.date());
    }
    public List<Block> blocks(long seller){return jdbc.query("SELECT b.buyer_id,u.full_name,b.blocked_at,b.reason,COALESCE(b.block_scope,'ALL') FROM public.seller_buyer_blocks b JOIN og_compat.users u ON u.user_id=b.buyer_id WHERE b.seller_id=? AND b.unblocked_at IS NULL ORDER BY b.blocked_at DESC",(r,n)->new Block(r.getLong(1),r.getString(2),r.getTimestamp(3).toInstant(),r.getString(4),r.getString(5)),seller);}
    public void block(long seller,long buyer,String reason,boolean active){block(seller,buyer,reason,active,"ALL");}
    public void block(long seller,long buyer,String reason,boolean active,String blockScope){
        String normalizedScope=blockScope==null?"ALL":blockScope;
        if(active)jdbc.update("""
            INSERT INTO public.seller_buyer_blocks(seller_id,buyer_id,reason,block_scope) VALUES(?,?,?,?)
            ON CONFLICT(seller_id,buyer_id) DO UPDATE SET blocked_at=CASE WHEN seller_buyer_blocks.unblocked_at IS NULL THEN seller_buyer_blocks.blocked_at ELSE CURRENT_TIMESTAMP END,unblocked_at=NULL,reason=EXCLUDED.reason,block_scope=EXCLUDED.block_scope
            """,seller,buyer,reason,normalizedScope);
        else jdbc.update("UPDATE public.seller_buyer_blocks SET unblocked_at=CURRENT_TIMESTAMP WHERE seller_id=? AND buyer_id=? AND unblocked_at IS NULL",seller,buyer);
    }
    public List<Map<String,Object>> searchBuyers(long seller,String query){return jdbc.queryForList("""
        SELECT u.user_id AS "userId",u.full_name AS name FROM og_compat.users u
        WHERE u.user_id<>? AND u.deleted_at IS NULL AND (public.og_has_role(u.user_id,'BUYER') OR public.og_has_role(u.user_id,'SELLER'))
          AND NOT public.og_has_role(u.user_id,'KTV') AND NOT public.og_has_role(u.user_id,'ADMIN')
          AND (u.full_name ILIKE '%'||?||'%' OR u.user_id::text=?) ORDER BY u.user_id DESC LIMIT 20
        """,seller,com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(query),query);}
    public void logModeration(long conversationId, long senderId, String originalContent, String maskedContent, String violationType, String triggeredRule) {
        logModerationReturningId(conversationId, senderId, originalContent, maskedContent, violationType, triggeredRule);
    }
    public long logModerationReturningId(long conversationId, long senderId, String originalContent, String maskedContent, String violationType, String triggeredRule) {
        Long logId = jdbc.queryForObject("""
            INSERT INTO public.chat_moderation_logs(conversation_id, sender_id, original_content, masked_content, violation_type, triggered_rule)
            VALUES(?, ?, ?, ?, ?, ?)
            RETURNING log_id
            """, Long.class, conversationId, senderId, originalContent, maskedContent, violationType, triggeredRule);
        return logId != null ? logId : 0L;
    }
    public record BlockedReportMatch(long reportId, String violationType, String severityLevel, String flaggedContent) {}
    public Optional<BlockedReportMatch> findBlockedReportByClientId(long conversationId, long offenderId, UUID clientId) {
        if (clientId == null) return Optional.empty();
        ensureReportsTableExists();
        String marker = "\"clientId\":\"" + clientId + "\"";
        var candidates = jdbc.query("""
            SELECT report_id, violation_type, severity_level, flagged_content, context_snippet
            FROM public.chat_moderation_reports
            WHERE conversation_id = ?
              AND offender_id = ?
              AND reporter_id IS NULL
              AND context_snippet LIKE ?
            ORDER BY report_id ASC
            LIMIT 5
            """,
            (rs, n) -> Map.entry(
                new BlockedReportMatch(
                    rs.getLong("report_id"),
                    rs.getString("violation_type"),
                    rs.getString("severity_level"),
                    rs.getString("flagged_content")
                ),
                rs.getString("context_snippet")
            ),
            conversationId, offenderId, "%" + marker + "%"
        );
        for (var entry : candidates) {
            try {
                Map<String, Object> meta = decode(entry.getValue());
                if (clientId.toString().equals(Objects.toString(meta.get("clientId"), null))) {
                    return Optional.of(entry.getKey());
                }
            } catch (Exception ignored) {
                if (entry.getValue() != null && entry.getValue().contains(marker)) {
                    return Optional.of(entry.getKey());
                }
            }
        }
        return Optional.empty();
    }
    public void incrementViolationScore(long senderId) {
        jdbc.update("UPDATE public.users SET chat_violation_score = chat_violation_score + 1 WHERE user_id = ?", senderId);
    }
    public Instant getChatRestrictedUntil(long userId) {
        var list = jdbc.query("SELECT chat_restricted_until FROM public.users WHERE user_id = ?",
            (r, n) -> instant(r, "chat_restricted_until"), userId);
        return list.isEmpty() ? null : list.get(0);
    }
    public int getViolationScore(long userId) {
        try {
            Integer score = jdbc.queryForObject("SELECT chat_violation_score FROM public.users WHERE user_id = ?", Integer.class, userId);
            return score != null ? score : 0;
        } catch (Exception e) {
            return 0;
        }
    }
    public void setChatRestrictedUntil(long userId, Instant until) {
        jdbc.update("UPDATE public.users SET chat_restricted_until = ? WHERE user_id = ?",
            until == null ? null : Timestamp.from(until), userId);
    }
    public long createModerationReport(long conversationId, long offenderId, Long reporterId,
                                       String violationType, String severityLevel, String status,
                                       String flaggedContent, String contextSnippet) {
        return createModerationReport(conversationId, offenderId, reporterId, null, violationType, severityLevel, status, flaggedContent, contextSnippet);
    }

    public long createModerationReport(long conversationId, long offenderId, Long reporterId, Long flaggedMessageId,
                                       String violationType, String severityLevel, String status,
                                       String flaggedContent, String contextSnippet) {
        ensureReportsTableExists();
        return jdbc.queryForObject("""
            INSERT INTO public.chat_moderation_reports(conversation_id, offender_id, reporter_id, flagged_message_id,
                                                       violation_type, severity_level, status,
                                                       flagged_content, context_snippet)
            VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING report_id
            """, Long.class, conversationId, offenderId, reporterId, flaggedMessageId, violationType, severityLevel, status, flaggedContent, contextSnippet);
    }
    public record IncidentReportSummary(long reportId, long conversationId, long offenderId, Long reporterId,
                                        Long flaggedMessageId, String status, String decisionAction) {}

    public List<IncidentReportSummary> findIncidentReportsForUpdate(long conversationId, long offenderId, long messageId) {
        ensureReportsTableExists();
        return jdbc.query("""
            SELECT report_id, conversation_id, offender_id, reporter_id, flagged_message_id, status, decision_action
            FROM public.chat_moderation_reports
            WHERE conversation_id = ?
              AND offender_id = ?
              AND flagged_message_id = ?
            ORDER BY report_id ASC
            FOR UPDATE
            """,
            (rs, n) -> new IncidentReportSummary(
                rs.getLong("report_id"),
                rs.getLong("conversation_id"),
                rs.getLong("offender_id"),
                rs.getObject("reporter_id", Long.class),
                rs.getObject("flagged_message_id", Long.class),
                rs.getString("status"),
                rs.getString("decision_action")
            ),
            conversationId, offenderId, messageId
        );
    }

    public boolean hasActiveUserReport(long messageId, long reporterId) {
        ensureReportsTableExists();
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(
              SELECT 1 FROM public.chat_moderation_reports
              WHERE flagged_message_id = ? AND reporter_id = ?
            )
            """, Boolean.class, messageId, reporterId));
    }
    /**
     * Tin đang có hồ sơ kiểm duyệt chat chờ KTV xử lý, hoặc mới xử lý trong 7 ngày,
     * phải giữ media làm bằng chứng (cùng mốc 7 ngày với hồ sơ trust-safety).
     */
    public boolean hasModerationHold(long messageId) {
        ensureReportsTableExists();
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(
              SELECT 1 FROM public.chat_moderation_reports
              WHERE flagged_message_id = ?
                AND (status = 'PENDING' OR resolved_at IS NULL OR resolved_at > CURRENT_TIMESTAMP - INTERVAL '7 days')
            )
            """, Boolean.class, messageId));
    }
    public String getRecentContextJson(long conversationId) {
        return getRecentContextJson(conversationId, null, null);
    }

    public String getRecentContextJson(long conversationId, Long currentSenderId, String currentRawText) {
        // Query recent moderation logs to resolve unmasked original content for KTV
        Map<String, String> unmaskMap = new HashMap<>();
        try {
            var logRows = jdbc.query(
                "SELECT original_content, masked_content FROM public.chat_moderation_logs WHERE conversation_id = ? ORDER BY log_id DESC LIMIT 20",
                (rs, i) -> Map.entry(rs.getString("masked_content"), rs.getString("original_content")),
                conversationId
            );
            for (var entry : logRows) {
                if (entry.getKey() != null && entry.getValue() != null) {
                    unmaskMap.putIfAbsent(entry.getKey(), entry.getValue());
                }
            }
        } catch (Exception ignored) {
            // Log table might be empty
        }

        var msgs = messages(conversationId, null, 10);
        var chronologicalMsgs = new ArrayList<>(msgs);
        Collections.reverse(chronologicalMsgs);

        List<Map<String, Object>> items = new ArrayList<>();
        for (var m : chronologicalMsgs) {
            String content = m.content();
            boolean isMasked = false;

            if (m.metadata() != null && m.metadata().containsKey("rawContent")) {
                content = Objects.toString(m.metadata().get("rawContent"), content);
                isMasked = true;
            } else if (unmaskMap.containsKey(content)) {
                content = unmaskMap.get(content);
                isMasked = true;
            } else if (content.contains("***") || content.contains("[SĐT") || content.contains("[Liên kết")) {
                isMasked = true;
                if (!unmaskMap.isEmpty()) {
                    content = unmaskMap.values().iterator().next();
                }
            }

            Map<String, Object> item = new HashMap<>();
            item.put("messageId", m.id());
            item.put("senderId", m.sender());
            item.put("type", m.type());
            item.put("content", content);
            item.put("isMaskedForUsers", isMasked);
            item.put("createdAt", m.created().toString());
            items.add(item);
        }

        // If current message was passed (e.g., blocked CRITICAL message) and not in items, append it
        if (currentRawText != null && currentSenderId != null) {
            boolean alreadyPresent = items.stream().anyMatch(it -> currentRawText.equals(it.get("content")));
            if (!alreadyPresent) {
                Map<String, Object> currentItem = new HashMap<>();
                currentItem.put("messageId", -1L);
                currentItem.put("senderId", currentSenderId);
                currentItem.put("type", "TEXT");
                currentItem.put("content", currentRawText);
                currentItem.put("isMaskedForUsers", true);
                currentItem.put("createdAt", Instant.now().toString());
                items.add(currentItem);
            }
        }

        return encode(items);
    }
    private volatile boolean reportsTableReady;

    private void ensureReportsTableExists() {
        if (reportsTableReady) {
            return;
        }
        synchronized (this) {
            if (reportsTableReady) {
                return;
            }
            try {
                Integer colCount = jdbc.queryForObject("""
                    SELECT COUNT(*)
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'chat_moderation_reports'
                      AND column_name = 'flagged_message_id'
                    """, Integer.class);
                if (colCount != null && colCount > 0) {
                    reportsTableReady = true;
                    return;
                }
            } catch (Exception ignored) {}
            try {
                jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS public.chat_moderation_reports (
                      report_id BIGSERIAL PRIMARY KEY,
                      conversation_id BIGINT NOT NULL,
                      offender_id BIGINT NOT NULL,
                      reporter_id BIGINT NULL,
                      flagged_message_id BIGINT NULL,
                      violation_type VARCHAR(64) NOT NULL,
                      severity_level VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
                      status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
                      flagged_content TEXT NOT NULL,
                      context_snippet TEXT NOT NULL,
                      decision_action VARCHAR(64) NULL,
                      reputation_penalty INT NOT NULL DEFAULT 0,
                      decision_note TEXT NULL,
                      resolved_by BIGINT NULL,
                      resolved_at TIMESTAMP WITH TIME ZONE NULL,
                      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
                    )
                    """);
            } catch (Exception ignored) {}
            try {
                jdbc.execute("ALTER TABLE public.chat_moderation_reports ADD COLUMN IF NOT EXISTS flagged_message_id BIGINT NULL");
            } catch (Exception ignored) {}
            reportsTableReady = true;
        }
    }
    public Map<String,Object> decode(String value){try{return value==null?Map.of():json.readValue(value,new TypeReference<>(){});}catch(Exception e){throw new IllegalStateException("Cannot decode chat metadata",e);}}
    public String encode(Object value){try{return json.writeValueAsString(value);}catch(Exception e){throw new IllegalStateException("Cannot encode chat metadata",e);}}
    private Instant instant(ResultSet r,String column)throws SQLException{var t=r.getTimestamp(column);return t==null?null:t.toInstant();}
}
