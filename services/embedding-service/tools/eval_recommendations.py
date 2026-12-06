"""Đánh giá offline gợi ý UC14 (TASK-0144): heuristic thuần so với trộn ngữ nghĩa.

Cách làm (leave-last-out):
- Gom tín hiệu của từng người mua: VIEW, giỏ hàng, đơn đã đặt, trả giá.
- Người có ít nhất 3 món khác nhau được đánh giá. Món bị giấu là món tương tác gần nhất
  mà hiện vẫn ACTIVE và không phải tin của chính người đó (món đã bán không thể gợi ý nên bỏ qua).
- Từ phần lịch sử còn lại, tạo top K bằng hai cấu hình:
  (a) heuristic: điểm danh mục có trọng số tín hiệu và bán rã 7 ngày (bản tối giản của backend);
  (b) trộn: 0.6 * cosine(vector sở thích, vector tin) + 0.4 * heuristic chuẩn hóa.
- Báo cáo Recall@K, NDCG@K, độ phủ tin và độ phủ danh mục.

Script CHỈ ĐỌC: mọi truy vấn chạy trong transaction READ ONLY.
Vector lấy từ bảng public.product_embeddings; nếu chưa có bảng (DB chưa chạy V72) hoặc dùng
--compute-embeddings thì tạo vector trong bộ nhớ bằng model local (không ghi vào DB).

Chạy:
    EVAL_DB_URL=postgresql://user:pass@localhost:55432/og_shop python tools/eval_recommendations.py [--k 8]
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

SIGNAL_WEIGHTS = {"VIEW": 3.0, "CART": 5.0, "PURCHASE": 4.0, "OFFER": 6.0}
HALF_LIFE_DAYS = 7.0
SEMANTIC_WEIGHT = 0.6
DEFAULT_MIN_SIMILARITY = 0.65  # TASK-0145, giống app.recommendation.semantic.min-similarity
MIN_DISTINCT_ITEMS = 3


# ---------------------------------------------------------------------------
# Chỉ số (tách riêng để test)
# ---------------------------------------------------------------------------

def recall_at_k(ranked: Sequence[int], relevant: Set[int], k: int) -> float:
    """Tỉ lệ món liên quan nằm trong top k."""
    if not relevant or k <= 0:
        return 0.0
    hits = sum(1 for item in ranked[:k] if item in relevant)
    return hits / len(relevant)


def ndcg_at_k(ranked: Sequence[int], relevant: Set[int], k: int) -> float:
    """NDCG@k với độ liên quan nhị phân."""
    if not relevant or k <= 0:
        return 0.0
    dcg = sum(1.0 / math.log2(pos + 2) for pos, item in enumerate(ranked[:k]) if item in relevant)
    ideal = sum(1.0 / math.log2(pos + 2) for pos in range(min(len(relevant), k)))
    return dcg / ideal if ideal > 0 else 0.0


def coverage(recommended_lists: Iterable[Sequence[int]], catalog_size: int) -> float:
    """Số món khác nhau xuất hiện trong các danh sách gợi ý / tổng số món."""
    if catalog_size <= 0:
        return 0.0
    seen: Set[int] = set()
    for items in recommended_lists:
        seen.update(items)
    return len(seen) / catalog_size


def apply_min_similarity(similarity: float, min_similarity: float) -> float:
    """Độ tương đồng dưới ngưỡng tính là 0 (giống backend)."""
    sim = min(1.0, max(0.0, similarity))
    return sim if sim >= min_similarity else 0.0


def time_decay(age_days: float) -> float:
    return 0.5 ** (max(0.0, age_days) / HALF_LIFE_DAYS)


def blend(heuristic: float, max_heuristic: float, similarity: float, weight: float = SEMANTIC_WEIGHT) -> float:
    norm_h = heuristic / max_heuristic if max_heuristic > 0 and heuristic > 0 else 0.0
    sim = min(1.0, max(0.0, similarity))
    return weight * sim + (1.0 - weight) * norm_h


# ---------------------------------------------------------------------------
# Dữ liệu
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Product:
    product_id: int
    seller_id: int
    categories: frozenset
    primary_category: int
    created_at: datetime
    text: str


@dataclass(frozen=True)
class Touch:
    product_id: int
    kind: str
    at: datetime


def _connect(url: str):
    try:
        import psycopg2  # type: ignore
    except ImportError:
        sys.exit("Thiếu psycopg2. Script không tự cài package; hãy cài thủ công nếu cần.")
    conn = psycopg2.connect(url)
    conn.set_session(readonly=True, autocommit=False)
    with conn.cursor() as cur:
        cur.execute("SET TRANSACTION READ ONLY")
    return conn


def load_active_products(cur) -> Dict[int, Product]:
    cur.execute("""
        SELECT p.product_id, p.seller_id, p.category_id, p.created_at, p.title,
               COALESCE(p.description, ''), COALESCE(p.condition, ''),
               COALESCE(array_agg(DISTINCT pc.category_id) FILTER (WHERE pc.category_id IS NOT NULL), '{}'),
               COALESCE(string_agg(DISTINCT c.category_name, ', '), '')
        FROM og_compat.products p
        LEFT JOIN og_compat.product_categories pc ON pc.product_id = p.product_id
        LEFT JOIN og_compat.categories c ON c.category_id = p.category_id OR c.category_id = pc.category_id
        WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
        GROUP BY p.product_id, p.seller_id, p.category_id, p.created_at, p.title, p.description, p.condition
    """)
    products: Dict[int, Product] = {}
    for pid, seller, cat, created, title, desc, cond, cats, cat_names in cur.fetchall():
        text = f"{title}. {cat_names}. Tình trạng: {cond}. {desc[:2000]}".strip()
        products[pid] = Product(pid, seller, frozenset(set(cats) | {cat}), cat, created, text)
    return products


def load_categories_of(cur, product_ids: Set[int]) -> Dict[int, Set[int]]:
    if not product_ids:
        return {}
    cur.execute("""
        SELECT product_id, category_id FROM og_compat.products WHERE product_id = ANY(%s)
        UNION
        SELECT product_id, category_id FROM og_compat.product_categories WHERE product_id = ANY(%s)
    """, (list(product_ids), list(product_ids)))
    out: Dict[int, Set[int]] = defaultdict(set)
    for pid, cat in cur.fetchall():
        out[pid].add(cat)
    return out


def load_touches(cur) -> Dict[int, List[Touch]]:
    cur.execute("""
        SELECT user_id, product_id, 'VIEW', occurred_at FROM og_compat.interaction_events
         WHERE event_type = 'VIEW' AND product_id IS NOT NULL AND user_id IS NOT NULL
        UNION ALL
        SELECT c.user_id, ci.product_id, 'CART', ci.added_at
          FROM og_compat.cart_items ci JOIN og_compat.carts c ON c.cart_id = ci.cart_id
        UNION ALL
        SELECT o.buyer_id, oi.product_id, 'PURCHASE', o.created_at
          FROM og_compat.orders o JOIN og_compat.order_items oi ON oi.order_id = o.order_id
         WHERE o.status NOT IN ('PAYMENT_PENDING', 'CANCELLED', 'REFUNDED', 'EXPIRED')
        UNION ALL
        SELECT cv.buyer_id, cv.product_id, 'OFFER', f.created_at
          FROM og_compat.offers f JOIN og_compat.conversations cv ON cv.conversation_id = f.conversation_id
         WHERE f.proposer_id = cv.buyer_id
    """)
    touches: Dict[int, List[Touch]] = defaultdict(list)
    for user_id, pid, kind, at in cur.fetchall():
        if at is not None:
            touches[user_id].append(Touch(pid, kind, at))
    return touches


def load_embeddings(cur, model_name: str) -> Optional[Dict[int, List[float]]]:
    cur.execute("SELECT to_regclass('public.product_embeddings') IS NOT NULL")
    if not cur.fetchone()[0]:
        return None
    cur.execute("SELECT product_id, embedding::text FROM public.product_embeddings WHERE model_name = %s", (model_name,))
    out: Dict[int, List[float]] = {}
    for pid, literal in cur.fetchall():
        out[pid] = [float(x) for x in literal.strip("[]").split(",")]
    return out


def compute_embeddings(texts: Dict[int, str], model_name: str) -> Dict[int, List[float]]:
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
    from embedder import Embedder  # noqa: E402

    embedder = Embedder(model_name)
    ids = list(texts)
    vectors: Dict[int, List[float]] = {}
    for start in range(0, len(ids), 32):
        chunk = ids[start:start + 32]
        for pid, vec in zip(chunk, embedder.encode([texts[i] for i in chunk])):
            vectors[pid] = vec
    return vectors


# ---------------------------------------------------------------------------
# Xếp hạng
# ---------------------------------------------------------------------------

def _dot(a: Sequence[float], b: Sequence[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def preference_vector(history: List[Touch], vectors: Dict[int, List[float]], now: datetime) -> Optional[List[float]]:
    acc: Optional[List[float]] = None
    for t in history:
        vec = vectors.get(t.product_id)
        if vec is None:
            continue
        w = SIGNAL_WEIGHTS[t.kind] * time_decay((now - t.at).total_seconds() / 86400.0)
        if acc is None:
            acc = [0.0] * len(vec)
        for i, v in enumerate(vec):
            acc[i] += w * v
    if acc is None:
        return None
    norm = math.sqrt(sum(v * v for v in acc))
    return [v / norm for v in acc] if norm > 1e-12 else None


def rank(user_id: int, history: List[Touch], hist_categories: Dict[int, Set[int]],
         products: Dict[int, Product], vectors: Optional[Dict[int, List[float]]],
         now: datetime, k: int, semantic: bool, min_similarity: float = DEFAULT_MIN_SIMILARITY) -> List[int]:
    category_scores: Dict[int, float] = defaultdict(float)
    for t in history:
        w = SIGNAL_WEIGHTS[t.kind] * time_decay((now - t.at).total_seconds() / 86400.0)
        for cat in hist_categories.get(t.product_id, ()):
            category_scores[cat] += w
    seen = {t.product_id for t in history}
    candidates = [p for p in products.values() if p.seller_id != user_id and p.product_id not in seen]

    heuristic = {p.product_id: sum(category_scores.get(c, 0.0) for c in p.categories) for p in candidates}
    pref = preference_vector(history, vectors, now) if (semantic and vectors) else None

    scored: List[Tuple[float, datetime, int]] = []
    max_h = max(heuristic.values(), default=0.0)
    for p in candidates:
        if pref is not None:
            vec = vectors.get(p.product_id)
            sim = apply_min_similarity(_dot(pref, vec), min_similarity) if vec is not None else 0.0
            score = blend(heuristic[p.product_id], max_h, sim)
        else:
            score = heuristic[p.product_id]
        if score > 0:
            scored.append((score, p.created_at, p.product_id))
    scored.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    return [pid for _, _, pid in scored[:k]]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--k", type=int, default=8)
    parser.add_argument("--model", default=os.getenv("EMBEDDING_MODEL_NAME", "BAAI/bge-m3"))
    parser.add_argument("--min-similarity", type=float, default=DEFAULT_MIN_SIMILARITY,
                        help="Ngưỡng độ tương đồng tối thiểu (0 = không ngưỡng).")
    parser.add_argument("--compute-embeddings", action="store_true",
                        help="Tạo vector trong bộ nhớ bằng model local thay vì đọc product_embeddings.")
    args = parser.parse_args()

    url = os.getenv("EVAL_DB_URL")
    if not url:
        sys.exit("Thiếu biến môi trường EVAL_DB_URL.")

    conn = _connect(url)
    try:
        with conn.cursor() as cur:
            products = load_active_products(cur)
            touches = load_touches(cur)
            vectors = None if args.compute_embeddings else load_embeddings(cur, args.model)
            all_touched = {t.product_id for ts in touches.values() for t in ts}
            hist_categories = load_categories_of(cur, all_touched)
        conn.rollback()
    finally:
        conn.close()

    vector_source = "product_embeddings"
    if vectors is None or not vectors:
        vector_source = f"tính trong bộ nhớ ({args.model})"
        texts = {pid: p.text for pid, p in products.items()}
        vectors = compute_embeddings(texts, args.model)

    results = {"heuristic": [], "semantic": []}
    lists = {"heuristic": [], "semantic": []}
    evaluated = 0
    for user_id, user_touches in touches.items():
        latest: Dict[int, Touch] = {}
        for t in user_touches:
            cur_t = latest.get(t.product_id)
            if cur_t is None or t.at > cur_t.at:
                latest[t.product_id] = t
        if len(latest) < MIN_DISTINCT_ITEMS:
            continue
        ordered = sorted(latest.values(), key=lambda t: t.at, reverse=True)
        target = next((t for t in ordered
                       if t.product_id in products and products[t.product_id].seller_id != user_id), None)
        if target is None:
            continue
        history = [t for t in user_touches if t.product_id != target.product_id and t.at <= target.at]
        if not history:
            continue
        evaluated += 1
        for mode in ("heuristic", "semantic"):
            ranked = rank(user_id, history, hist_categories, products, vectors, target.at, args.k,
                          semantic=(mode == "semantic"), min_similarity=args.min_similarity)
            lists[mode].append(ranked)
            results[mode].append((recall_at_k(ranked, {target.product_id}, args.k),
                                  ndcg_at_k(ranked, {target.product_id}, args.k)))

    active_categories = {p.primary_category for p in products.values()}
    k = args.k
    print(f"Số người mua được đánh giá: {evaluated} | tin ACTIVE: {len(products)} | vector: {vector_source}\n")
    print(f"| Cấu hình | Recall@{k} | NDCG@{k} | Độ phủ tin | Độ phủ danh mục |")
    print("|---|---|---|---|---|")
    for mode, label in (("heuristic", "Heuristic thuần"), ("semantic", f"Trộn ngữ nghĩa (w={SEMANTIC_WEIGHT}, ngưỡng={args.min_similarity})")):
        rows = results[mode]
        recall = sum(r for r, _ in rows) / len(rows) if rows else 0.0
        ndcg = sum(n for _, n in rows) / len(rows) if rows else 0.0
        item_cov = coverage(lists[mode], len(products))
        cats = {products[pid].primary_category for items in lists[mode] for pid in items}
        cat_cov = len(cats) / len(active_categories) if active_categories else 0.0
        print(f"| {label} | {recall:.3f} | {ndcg:.3f} | {item_cov:.1%} | {cat_cov:.1%} |")
    print("\nLưu ý: mẫu rất nhỏ nên chỉ số dao động mạnh; chỉ dùng để minh họa, không kết luận 'tốt hơn X%'.")


if __name__ == "__main__":
    main()
