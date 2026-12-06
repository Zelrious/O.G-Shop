"""Kiểm thử hợp đồng API cho dịch vụ embedding bằng FastAPI TestClient và FakeEmbedder."""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Iterator, List

import pytest
from fastapi.testclient import TestClient

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from app import app, get_embedder
from embedder import FakeEmbedder

TEST_TOKEN = "test-embedding-internal-token-ogshop"


def _l2_norm(vector: List[float]) -> float:
    return math.sqrt(sum(value * value for value in vector))


def _cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    return sum(a * b for a, b in zip(vec_a, vec_b))


@pytest.fixture()
def fake_embedder() -> FakeEmbedder:
    return FakeEmbedder(dim=8)


@pytest.fixture()
def client(
    monkeypatch: pytest.MonkeyPatch,
    fake_embedder: FakeEmbedder,
) -> Iterator[TestClient]:
    monkeypatch.setenv("EMBEDDING_INTERNAL_TOKEN", TEST_TOKEN)
    app.dependency_overrides[get_embedder] = lambda: fake_embedder
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def test_health_khong_can_token(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    """Endpoint health hoạt động không cần token và không cần cấu hình biến token."""
    monkeypatch.delenv("EMBEDDING_INTERNAL_TOKEN", raising=False)

    response = client.get("/api/v1/embeddings/health")

    assert response.status_code == 200
    body = response.json()
    assert body == {
        "status": "ok",
        "model": "fake-hash-embedder",
        "dim": 8,
        "ready": True,
    }


def test_thieu_token_tra_401(client: TestClient) -> None:
    response = client.post(
        "/api/v1/embeddings",
        json={"texts": ["Máy ảnh film Canon cổ điển"]},
    )

    assert response.status_code == 401


def test_token_rong_tra_401(client: TestClient) -> None:
    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": "   "},
        json={"texts": ["Máy ảnh film Canon cổ điển"]},
    )

    assert response.status_code == 401


def test_sai_token_tra_401(client: TestClient) -> None:
    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": "token-khong-hop-le"},
        json={"texts": ["Máy ảnh film Canon cổ điển"]},
    )

    assert response.status_code == 401


def test_chua_cau_hinh_token_tra_503(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    monkeypatch.delenv("EMBEDDING_INTERNAL_TOKEN", raising=False)

    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": TEST_TOKEN},
        json={"texts": ["Máy ảnh film Canon cổ điển"]},
    )

    assert response.status_code == 503


@pytest.mark.parametrize(
    "invalid_texts",
    [
        [],
        ["mặt hàng cũ"] * 65,
        [""],
        ["   \t\n  "],
        ["a" * 4001],
        ["tin hợp lệ", "   "],
    ],
    ids=[
        "danh_sach_rong",
        "vuot_qua_64_van_ban",
        "van_ban_rong",
        "van_ban_chi_khoang_trang",
        "van_ban_4001_ky_tu",
        "co_phan_tu_rong_trong_batch",
    ],
)
def test_du_lieu_khong_hop_le_tra_422(
    client: TestClient,
    invalid_texts: List[str],
) -> None:
    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": TEST_TOKEN},
        json={"texts": invalid_texts},
    )

    assert response.status_code == 422


def test_tao_embedding_hop_le_chuan_l2(client: TestClient) -> None:
    texts = [
        "Máy ảnh film Canon AE-1 cũ nguyên bản",
        "Bàn phím cơ Keychron K2 đã qua sử dụng",
        "Đồng hồ Casio vintage dây thép",
    ]
    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": TEST_TOKEN},
        json={"texts": texts},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["model"] == "fake-hash-embedder"
    assert body["dim"] == 8
    assert len(body["vectors"]) == len(texts)

    for vector in body["vectors"]:
        assert len(vector) == 8
        assert math.isclose(_l2_norm(vector), 1.0, rel_tol=1e-6, abs_tol=1e-6)


def test_bien_hop_le_64_van_ban_va_4000_ky_tu(client: TestClient) -> None:
    texts = ["  " + ("a" * 4000) + "  "] + [f"tin đăng số {i}" for i in range(63)]
    response = client.post(
        "/api/v1/embeddings",
        headers={"X-Internal-Token": TEST_TOKEN},
        json={"texts": texts},
    )

    assert response.status_code == 200
    body = response.json()
    assert len(body["vectors"]) == 64
    assert all(len(vector) == 8 for vector in body["vectors"])


def test_fake_embedder_tat_dinh_va_uu_tien_tu_chung() -> None:
    embedder = FakeEmbedder(dim=64)

    base = "máy ảnh film canon cổ điển"
    near = "máy ảnh film canon cổ điển đẹp"
    far = "bàn gỗ tủ lạnh quần áo"

    vec_base_1, vec_near, vec_far = embedder.encode([base, near, far])
    vec_base_2 = embedder.encode([base])[0]

    assert vec_base_1 == vec_base_2
    assert _cosine_similarity(vec_base_1, vec_near) > _cosine_similarity(vec_base_1, vec_far)

    # Chuỗi chỉ gồm ký tự đặc biệt vẫn cho vector chuẩn hóa L2 hợp lệ
    punct_vec = FakeEmbedder(dim=8).encode(["---!!!"])[0]
    assert len(punct_vec) == 8
    assert math.isclose(_l2_norm(punct_vec), 1.0, rel_tol=1e-6, abs_tol=1e-6)
