package com.oldbutgold.shop.modules.identity.application;

import java.util.List;

public interface ConversationIdentityFacade {
    record Person(long id,String name,boolean seller,boolean buyer) {}
    Person customer(long id);
    String displayName(long id);
    /** Ảnh đại diện công khai của người dùng còn hoạt động; null nếu chưa có ảnh hoặc tài khoản đã bị xoá. */
    default String avatarUrl(long id) { return null; }
    void lockPair(long buyer,long seller);
    void requireChat(long id);
    void requireTrade(long buyer,long seller,boolean ekyc);
    boolean chatAllowed(long id);
    void requireNewConversation(long buyer,long seller);
    void requireBlockManager(long seller);
    default List<Long> activeKtvIds() { return List.of(); }
}
