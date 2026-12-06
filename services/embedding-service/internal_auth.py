"""Xác thực nội bộ qua header X-Internal-Token cho dịch vụ embedding."""

from __future__ import annotations

import hmac
import logging
import os
from typing import Optional

from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

logger = logging.getLogger("ogshop.embedding_service.auth")

INTERNAL_TOKEN_ENV = "EMBEDDING_INTERNAL_TOKEN"
internal_token_header = APIKeyHeader(name="X-Internal-Token", auto_error=False)


def _get_configured_token() -> str:
    """Đọc mã xác thực nội bộ từ biến môi trường."""
    return (os.getenv(INTERNAL_TOKEN_ENV) or "").strip()


def require_internal_token(
    x_internal_token: Optional[str] = Security(internal_token_header),
) -> None:
    """Bắt buộc request gửi đúng header X-Internal-Token (fail-closed).

    - Thiếu biến môi trường EMBEDDING_INTERNAL_TOKEN -> trả 503.
    - Thiếu hoặc sai header X-Internal-Token -> trả 401.
    - Không bao giờ ghi log giá trị token.
    """
    expected_token = _get_configured_token()
    if not expected_token:
        logger.warning("Từ chối request (503): chưa cấu hình %s.", INTERNAL_TOKEN_ENV)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Dịch vụ embedding chưa được cấu hình mã xác thực nội bộ.",
        )

    if x_internal_token is None or not x_internal_token.strip():
        logger.warning("Từ chối request (401): thiếu header X-Internal-Token.")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Thiếu header xác thực nội bộ X-Internal-Token.",
        )

    provided_token = x_internal_token.strip()
    if not hmac.compare_digest(
        provided_token.encode("utf-8"),
        expected_token.encode("utf-8"),
    ):
        logger.warning("Từ chối request (401): header X-Internal-Token không hợp lệ.")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Mã xác thực nội bộ X-Internal-Token không hợp lệ.",
        )
