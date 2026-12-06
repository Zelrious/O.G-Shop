"""Kiểm thử các hàm tính chỉ số của tools/eval_recommendations.py bằng ví dụ tính tay."""

from __future__ import annotations

import math
import sys
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parent.parent / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from eval_recommendations import apply_min_similarity, blend, coverage, ndcg_at_k, recall_at_k, time_decay  # noqa: E402


def test_recall_trung_o_vi_tri_1():
    assert recall_at_k([7, 1, 2], {7}, 3) == 1.0


def test_recall_trung_o_vi_tri_k_va_ngoai_k():
    assert recall_at_k([1, 2, 7], {7}, 3) == 1.0
    assert recall_at_k([1, 2, 3, 7], {7}, 3) == 0.0


def test_recall_khong_trung_hoac_rong():
    assert recall_at_k([1, 2, 3], {9}, 3) == 0.0
    assert recall_at_k([], {9}, 3) == 0.0
    assert recall_at_k([1], set(), 3) == 0.0


def test_ndcg_trung_o_vi_tri_1_bang_1():
    assert ndcg_at_k([7, 1, 2], {7}, 8) == pytest.approx(1.0)


def test_ndcg_trung_o_vi_tri_k():
    # Vị trí thứ 8 (index 7): 1/log2(9)
    ranked = [1, 2, 3, 4, 5, 6, 8, 7]
    assert ndcg_at_k(ranked, {7}, 8) == pytest.approx(1.0 / math.log2(9))


def test_ndcg_khong_trung():
    assert ndcg_at_k([1, 2, 3], {7}, 3) == 0.0


def test_coverage():
    assert coverage([[1, 2], [2, 3]], 6) == pytest.approx(0.5)
    assert coverage([], 0) == 0.0


def test_time_decay_ban_ra_7_ngay():
    assert time_decay(0) == pytest.approx(1.0)
    assert time_decay(7) == pytest.approx(0.5)


def test_blend_giong_backend():
    assert blend(2.0, 4.0, 0.9, 0.6) == pytest.approx(0.6 * 0.9 + 0.4 * 0.5)
    assert blend(0.0, 0.0, 0.5, 0.6) == pytest.approx(0.3)
    assert blend(3.0, 3.0, 0.0, 0.0) == pytest.approx(1.0)


def test_nguong_tuong_dong_toi_thieu():
    assert apply_min_similarity(0.64, 0.65) == 0.0
    assert apply_min_similarity(0.65, 0.65) == pytest.approx(0.65)
    assert apply_min_similarity(0.3, 0.0) == pytest.approx(0.3)
    assert apply_min_similarity(1.2, 0.65) == pytest.approx(1.0)
