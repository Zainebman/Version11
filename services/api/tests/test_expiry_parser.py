"""Tests for expiry date parsing logic (no image processing needed)."""
from datetime import date

import pytest

from app.services.ai_expiry import extract_dates_from_text, _normalize_text


def _extract_dates(text: str) -> list[date]:
    """Helper: extract dates and return just the date objects."""
    text = _normalize_text(text)
    results = extract_dates_from_text(text)
    return [d for d, _, _ in results]


def _best_date(text: str) -> date | None:
    """Helper: return the highest-priority date (what the service would pick)."""
    text = _normalize_text(text)
    results = extract_dates_from_text(text)
    if not results:
        return None
    results.sort(key=lambda x: (x[1], x[0]), reverse=True)
    return results[0][0]


# ── French formats ───────────────────────────────────────────────────────────

class TestFrenchDates:
    def test_dd_mm_yyyy_slash(self):
        dates = _extract_dates("DLC: 15/06/2025")
        assert date(2025, 6, 15) in dates

    def test_dd_mm_yyyy_dash(self):
        dates = _extract_dates("Exp 01-12-2024")
        assert date(2024, 12, 1) in dates

    def test_mm_yyyy(self):
        dates = _extract_dates("DDM: 03/2025")
        assert date(2025, 3, 1) in dates

    def test_keyword_dlc(self):
        dates = _extract_dates("à consommer avant le DLC 25/09/2025")
        assert date(2025, 9, 25) in dates

    def test_keyword_a_consommer(self):
        dates = _extract_dates("à consommer avant 31/01/2025")
        assert date(2025, 1, 31) in dates

    def test_month_name_french(self):
        dates = _extract_dates("15 fev 2025")
        assert date(2025, 2, 15) in dates

    def test_month_name_mai(self):
        dates = _extract_dates("3 mai 2024")
        assert date(2024, 5, 3) in dates

    def test_date_de_peremption(self):
        dates = _extract_dates("Date de péremption: 20/03/2026")
        assert date(2026, 3, 20) in dates

    def test_a_consommer_de_preference(self):
        dates = _extract_dates("A consommer de préférence avant 05/2025")
        assert date(2025, 5, 1) in dates

    def test_dd_mm_yy(self):
        dates = _extract_dates("DLC 15/06/25")
        assert date(2025, 6, 15) in dates

    def test_dlc_dots(self):
        dates = _extract_dates("D.L.C 10.08.2025")
        assert date(2025, 8, 10) in dates


# ── English formats ──────────────────────────────────────────────────────────

class TestEnglishDates:
    def test_best_before(self):
        dates = _extract_dates("Best before 12/08/2025")
        assert date(2025, 8, 12) in dates

    def test_use_by(self):
        dates = _extract_dates("USE BY 06/2026")
        assert date(2026, 6, 1) in dates

    def test_exp(self):
        dates = _extract_dates("EXP: 30.11.2024")
        assert date(2024, 11, 30) in dates

    def test_yyyy_mm_dd(self):
        dates = _extract_dates("2025-03-15")
        assert date(2025, 3, 15) in dates

    def test_month_name_english(self):
        dates = _extract_dates("10 jan 2025")
        assert date(2025, 1, 10) in dates

    def test_exp_date(self):
        dates = _extract_dates("Exp. Date: 08/2025")
        assert date(2025, 8, 1) in dates

    def test_best_by(self):
        dates = _extract_dates("BEST BY 15 MAR 2026")
        assert date(2026, 3, 15) in dates

    def test_expiry_date(self):
        dates = _extract_dates("Expiry date 2025/12/01")
        assert date(2025, 12, 1) in dates

    def test_sell_by(self):
        dates = _extract_dates("Sell by: 07/2025")
        assert date(2025, 7, 1) in dates

    def test_month_year_no_day(self):
        dates = _extract_dates("EXP MAR 2025")
        assert date(2025, 3, 1) in dates

    def test_mm_yy(self):
        dates = _extract_dates("BB 06/25")
        assert date(2025, 6, 1) in dates


# ── Arabic formats ───────────────────────────────────────────────────────────

class TestArabicDates:
    def test_arabic_digits(self):
        text = "٢٥/٠٦/٢٠٢٥"  # 25/06/2025 in Arabic-Indic
        dates = _extract_dates(text)
        assert date(2025, 6, 25) in dates

    def test_arabic_keyword(self):
        text = "صالح حتى ١٥/٠٣/٢٠٢٥"
        dates = _extract_dates(text)
        assert date(2025, 3, 15) in dates

    def test_mixed_arabic_latin(self):
        text = "صالح حتى 20/04/2025"
        dates = _extract_dates(text)
        assert date(2025, 4, 20) in dates

    def test_arabic_expiry_keyword(self):
        text = "تاريخ انتهاء الصلاحية 10/09/2025"
        dates = _extract_dates(text)
        assert date(2025, 9, 10) in dates

    def test_persian_digits(self):
        text = "۲۵/۰۶/۲۰۲۵"  # Persian digit variants
        dates = _extract_dates(text)
        assert date(2025, 6, 25) in dates


# ── Priority / best-guess tests ──────────────────────────────────────────────

class TestPriority:
    def test_keyword_date_preferred_over_standalone(self):
        # Manufacturing date + expiry date: expiry should be picked as best
        best = _best_date("Fabriqué le 01/01/2024 DLC 15/06/2025")
        assert best == date(2025, 6, 15)

    def test_keyword_priority(self):
        best = _best_date("EXP: 15/08/2025 some random 01/01/2024")
        assert best == date(2025, 8, 15)

    def test_best_before_preferred(self):
        best = _best_date("lot 123 12/03/2024 best before 10/2025")
        assert best == date(2025, 10, 1)


# ── Edge cases ───────────────────────────────────────────────────────────────

class TestEdgeCases:
    def test_no_date(self):
        dates = _extract_dates("This text has no dates at all")
        assert len(dates) == 0

    def test_out_of_range_year(self):
        dates = _extract_dates("15/06/2019")  # before 2020
        assert len(dates) == 0

    def test_future_limit(self):
        dates = _extract_dates("15/06/2040")  # after 2035
        assert len(dates) == 0

    def test_multiple_dates(self):
        dates = _extract_dates("Fabriqué le 01/01/2024 DLC 15/06/2025")
        assert len(dates) >= 2
        assert date(2024, 1, 1) in dates
        assert date(2025, 6, 15) in dates

    def test_invalid_month(self):
        dates = _extract_dates("50/13/2025")
        # 13 is invalid month, should not parse
        assert all(d.month <= 12 for d in dates)

    def test_day_gt_12_forced_day(self):
        # 25/06/2025 — 25 can only be a day
        dates = _extract_dates("25/06/2025")
        assert date(2025, 6, 25) in dates

    def test_noisy_ocr_text(self):
        text = "Lol DLC:15/06/2025 bla bla"
        dates = _extract_dates(text)
        assert date(2025, 6, 15) in dates

    def test_spaces_around_separators(self):
        text = "EXP 15 / 06 / 2025"
        dates = _extract_dates(text)
        assert date(2025, 6, 15) in dates

    def test_no_separator_ddmmyyyy(self):
        dates = _extract_dates("15062025")
        assert date(2025, 6, 15) in dates

    def test_normalization(self):
        assert "0123456789" in _normalize_text("٠١٢٣٤٥٦٧٨٩")

    def test_ocr_confusion_O_as_zero(self):
        # "O" near date context treated as 0
        text = "EXP 15/O6/2O25"
        text = _normalize_text(text)
        dates = extract_dates_from_text(text)
        # May or may not parse perfectly, but should not crash
        assert isinstance(dates, list)
