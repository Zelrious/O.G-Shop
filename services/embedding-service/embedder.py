"""Bộ tạo vector embedding văn bản cho dịch vụ embedding nội bộ O.G Shop."""

from __future__ import annotations

import hashlib
import math
import os
import re
from typing import List, Optional

DEFAULT_MODEL_NAME = "BAAI/bge-m3"
_TOKEN_PATTERN = re.compile(r"\w+", flags=re.UNICODE)


def _l2_normalize(vector: List[float]) -> List[float]:
    """Chuẩn hóa vector theo chuẩn L2 để độ dài bằng 1."""
    norm = math.sqrt(sum(value * value for value in vector))
    if norm <= 0.0:
        raise ValueError("Không thể chuẩn hóa L2 cho vector bằng 0.")
    return [value / norm for value in vector]


class Embedder:
    """Bộ tạo embedding thực dùng SentenceTransformer, nạp model lười khi khởi tạo."""

    def __init__(self, model_name: Optional[str] = None) -> None:
        resolved_name = (model_name or os.getenv("EMBEDDING_MODEL_NAME") or DEFAULT_MODEL_NAME).strip()
        if not resolved_name:
            resolved_name = DEFAULT_MODEL_NAME

        # Import lười để môi trường test không phải nạp sentence_transformers hay tải model thật.
        from sentence_transformers import SentenceTransformer

        self.model_name: str = resolved_name
        self._model = SentenceTransformer(self.model_name)

        raw_dim = self._model.get_sentence_embedding_dimension()
        if raw_dim is None:
            sample = self._model.encode(["kiểm tra"], normalize_embeddings=True, show_progress_bar=False)
            raw_dim = len(sample[0])
        self.dim: int = int(raw_dim)

    def encode(self, texts: List[str]) -> List[List[float]]:
        """Mã hóa danh sách văn bản thành các vector đã chuẩn hóa L2."""
        if not texts:
            return []

        raw_vectors = self._model.encode(
            texts,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        return [[float(component) for component in row] for row in raw_vectors]


class FakeEmbedder(Embedder):
    """Bộ tạo embedding giả tất định phục vụ kiểm thử không cần tải model thật.

    Mỗi từ trong văn bản được băm tất định (SHA-256) vào một ô trong vector
    có dấu và trọng số cố định, sau đó chuẩn hóa L2. Nhờ vậy hai văn bản có
    nhiều từ chung sẽ có độ tương đồng cosine cao hơn.
    """

    def __init__(self, dim: int = 8, model_name: str = "fake-hash-embedder") -> None:
        if dim <= 0:
            raise ValueError("Số chiều vector của FakeEmbedder phải lớn hơn 0.")
        self.model_name: str = model_name
        self.dim: int = int(dim)

    def encode(self, texts: List[str]) -> List[List[float]]:
        """Trả về danh sách vector tất định đã chuẩn hóa L2."""
        return [self._encode_one(text) for text in texts]

    def _encode_one(self, text: str) -> List[float]:
        vector = [0.0] * self.dim
        tokens = _TOKEN_PATTERN.findall(text.lower())

        for token in tokens:
            digest = hashlib.sha256(token.encode("utf-8")).digest()
            bucket = int.from_bytes(digest[:4], "big") % self.dim
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            weight = 1.0 + (digest[5] / 255.0) * 0.25
            vector[bucket] += sign * weight

        norm = math.sqrt(sum(value * value for value in vector))
        if norm <= 0.0:
            # Trường hợp văn bản chỉ gồm ký tự đặc biệt hoặc triệt tiêu hoàn toàn:
            # băm toàn bộ chuỗi để luôn đảm bảo vector chuẩn hóa L2 có độ dài bằng 1.
            fallback_digest = hashlib.sha256(text.strip().lower().encode("utf-8")).digest()
            fallback_bucket = int.from_bytes(fallback_digest[:4], "big") % self.dim
            vector[fallback_bucket] = 1.0

        return _l2_normalize(vector)
