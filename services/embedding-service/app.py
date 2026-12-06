"""FastAPI microservice nội bộ tạo vector embedding văn bản cho O.G Shop (UC14)."""

from __future__ import annotations

import logging
import os
import sys
import threading
from pathlib import Path
from typing import List, Optional

CURRENT_DIR = Path(__file__).resolve().parent
if str(CURRENT_DIR) not in sys.path:
    sys.path.insert(0, str(CURRENT_DIR))

from dotenv import load_dotenv

load_dotenv(CURRENT_DIR / ".env")

from fastapi import Depends, FastAPI, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from embedder import Embedder
from internal_auth import require_internal_token

logger = logging.getLogger("ogshop.embedding_service")

MAX_TEXTS_PER_REQUEST = 64
MAX_TEXT_LENGTH = 4000
DEFAULT_PORT = 8002

app = FastAPI(
    title="O.G Shop Embedding Microservice",
    description="Dịch vụ nội bộ tạo vector embedding cho nội dung tin đăng công khai.",
    version="1.0.0",
)

_embedder_lock = threading.Lock()
_embedder_instance: Optional[Embedder] = None


def get_embedder() -> Embedder:
    """Trả về singleton Embedder; có thể thay thế qua dependency_overrides khi test."""
    global _embedder_instance
    if _embedder_instance is None:
        with _embedder_lock:
            if _embedder_instance is None:
                _embedder_instance = Embedder()
    return _embedder_instance


class HealthResponse(BaseModel):
    status: str
    model: str
    dim: int
    ready: bool


class EmbeddingRequest(BaseModel):
    texts: List[str] = Field(..., min_length=1, max_length=MAX_TEXTS_PER_REQUEST)

    @field_validator("texts")
    @classmethod
    def validate_texts(cls, values: List[str]) -> List[str]:
        cleaned: List[str] = []
        for index, raw_text in enumerate(values):
            stripped = raw_text.strip()
            if not stripped:
                raise ValueError(
                    f"Văn bản tại vị trí {index} không được rỗng sau khi loại bỏ khoảng trắng."
                )
            if len(stripped) > MAX_TEXT_LENGTH:
                raise ValueError(
                    f"Văn bản tại vị trí {index} vượt quá giới hạn tối đa {MAX_TEXT_LENGTH} ký tự."
                )
            cleaned.append(stripped)
        return cleaned


class EmbeddingResponse(BaseModel):
    model: str
    dim: int
    vectors: List[List[float]]


@app.get("/api/v1/embeddings/health", response_model=HealthResponse)
def health_check(embedder: Embedder = Depends(get_embedder)) -> HealthResponse:
    """Kiểm tra trạng thái sẵn sàng của dịch vụ embedding (không cần token)."""
    return HealthResponse(
        status="ok",
        model=embedder.model_name,
        dim=embedder.dim,
        ready=True,
    )


@app.post(
    "/api/v1/embeddings",
    response_model=EmbeddingResponse,
    dependencies=[Depends(require_internal_token)],
)
def create_embeddings(
    request: EmbeddingRequest,
    embedder: Embedder = Depends(get_embedder),
) -> EmbeddingResponse:
    """Tạo vector embedding đã chuẩn hóa L2 cho danh sách văn bản tin đăng công khai."""
    vectors = embedder.encode(request.texts)
    if len(vectors) != len(request.texts):
        logger.error(
            "Số lượng vector không khớp: nhận %d, kỳ vọng %d.",
            len(vectors),
            len(request.texts),
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Dịch vụ embedding trả về số lượng vector không hợp lệ.",
        )

    # Không ghi log nội dung văn bản; chỉ ghi log số lượng.
    logger.info("Đã tạo embedding cho %d văn bản.", len(vectors))
    return EmbeddingResponse(
        model=embedder.model_name,
        dim=embedder.dim,
        vectors=vectors,
    )


if __name__ == "__main__":
    import uvicorn

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    loaded_embedder = get_embedder()
    logger.info(
        "Đã nạp model embedding %s (%d chiều).",
        loaded_embedder.model_name,
        loaded_embedder.dim,
    )
    port = int(os.getenv("EMBEDDING_PORT", str(DEFAULT_PORT)))
    uvicorn.run(app, host="127.0.0.1", port=port)
