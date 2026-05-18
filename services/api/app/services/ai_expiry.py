import asyncio
import re
import logging
from datetime import datetime, date
from typing import Optional
from PIL import Image

logger = logging.getLogger(__name__)

# ─── Arabic / Persian / Urdu digit mapping ──────────────────────────────────
_ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

# Common OCR misreads
_OCR_CORRECTIONS = str.maketrans({
    "O": "0", "o": "0", "I": "1", "l": "1", "S": "5", "B": "8",
})

# EasyOCR reader cache
_readers: dict[str, object] = {}

# ─── Expiry keyword patterns (FR / EN / AR) ─────────────────────────────────
_EXPIRY_KEYWORDS = (
    r"(?:dlc|ddm|d\.?l\.?c|d\.?d\.?m"
    r"|exp(?:iry|iration|\.?\s*date)?"
    r"|bb|b\.?b"
    r"|best\s*before|best\s*by|use\s*by|use\s*before|sell\s*by"
    r"|consume\s*by|consume\s*before"
    r"|à\s*consommer\s*(?:avant|de\s*préf[ée]rence\s*avant|jusqu)"
    r"|date\s*(?:de\s*)?(?:p[eé]remption|expiration|limite)"
    r"|صالح\s*حتى|تاريخ\s*(?:الإنتهاء|الصلاحية|انتهاء\s*الصلاحية)"
    r"|ينتهي\s*في"
    r"|صلاحیت|مصرف\s*قبل\s*از"
    r")"
)

# Date patterns ordered by specificity: keyword-anchored first, then standalone
DATE_PATTERNS: list[tuple[str, str, int]] = [
    # ── Keyword-anchored (highest priority) ──
    # KW + DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{2,4})", "kw_dmy", 10),
    # KW + YYYY/MM/DD or YYYY-MM-DD
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(\d{4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})", "kw_ymd", 10),
    # KW + MM/YYYY
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(\d{1,2})\s*[/\-.]\s*(\d{4})", "kw_my", 9),
    # KW + MM/YY
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(\d{1,2})\s*[/\-.]\s*(\d{2})", "kw_my2", 9),
    # KW + DD MMM YYYY (e.g. "EXP 15 MAR 2025")
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(\d{1,2})\s+(jan|fev|feb|mar|avr|apr|mai|may|jun|jui|jul|aou|aug|sep|sept|oct|nov|dec)\w*\s+(\d{2,4})", "kw_month_name", 10),
    # KW + MMM YYYY (e.g. "EXP MAR 2025")
    (_EXPIRY_KEYWORDS + r"\s*[:\s./-]*(jan|fev|feb|mar|avr|apr|mai|may|jun|jui|jul|aou|aug|sep|sept|oct|nov|dec)\w*\s+(\d{2,4})", "kw_month_year", 9),

    # ── Standalone patterns (lower priority) ──
    # DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY
    (r"(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})", "dmy", 5),
    # YYYY/MM/DD, YYYY-MM-DD
    (r"(\d{4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})", "ymd", 5),
    # MM/YYYY
    (r"(\d{1,2})\s*[/\-.]\s*(\d{4})", "my", 4),
    # DD/MM/YY or MM/DD/YY (must NOT be followed by more digits — prevents partial match on YYYY)
    (r"(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{2})(?!\d)", "dmy2", 3),
    # MM/YY (must NOT be followed by more digits)
    (r"(\d{1,2})\s*[/\-.]\s*(\d{2})(?!\d)", "my2", 2),
    # DD MMM YYYY (e.g. "15 MAR 2025")
    (r"(\d{1,2})\s+(jan|fev|feb|mar|avr|apr|mai|may|jun|jui|jul|aou|aug|sep|sept|oct|nov|dec)\w*\s+(\d{2,4})", "month_name", 4),
    # MMM YYYY (e.g. "MAR 2025")
    (r"(jan|fev|feb|mar|avr|apr|mai|may|jun|jui|jul|aou|aug|sep|sept|oct|nov|dec)\w*\s+(\d{4})", "month_year", 3),
    # DDMMYYYY (8 digits, no separator)
    (r"(?<!\d)(\d{2})(\d{2})(\d{4})(?!\d)", "dmy_nosep", 2),
    # MMYYYY (6 digits, no separator)
    (r"(?<!\d)(\d{2})(\d{4})(?!\d)", "my_nosep", 1),
]

MONTH_MAP = {
    "jan": 1, "fev": 2, "feb": 2, "mar": 3, "avr": 4, "apr": 4,
    "mai": 5, "may": 5, "jun": 6, "jui": 7, "jul": 7, "aou": 8,
    "aug": 8, "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _normalize_text(text: str) -> str:
    """Normalize OCR output for date extraction."""
    text = text.translate(_ARABIC_DIGITS)
    # Fix common OCR letter/digit confusion near date-like patterns
    # Only apply corrections in digit-heavy regions, preserve words
    lines = text.split("\n")
    normalized = []
    for line in lines:
        # If line has expiry keywords or looks date-like, apply corrections
        if re.search(r"(?:exp|dlc|ddm|bb|best|use|date|peremption)", line, re.IGNORECASE):
            # Only fix isolated letter-digit confusion: O→0, I/l→1
            line = re.sub(r"(?<=[/\-.\d])O(?=[/\-.\d])", "0", line)
            line = re.sub(r"(?<=[/\-.\d])[Il](?=[/\-.\d])", "1", line)
        normalized.append(line)
    return "\n".join(normalized)


def _expand_year(y: int) -> int:
    """Expand 2-digit year to 4-digit."""
    if y < 100:
        return 2000 + y if y < 80 else 1900 + y
    return y


def _parse_date(match: re.Match, fmt: str) -> Optional[date]:
    """Parse a regex match into a date object based on the format type."""
    try:
        g = match.groups()
        # Keyword is in a non-capturing group (?:...), so groups() only contains date parts

        if fmt in ("dmy", "kw_dmy", "dmy2"):
            v1, v2, v3 = int(g[0]), int(g[1]), _expand_year(int(g[2]))
            # Heuristic: if v1 > 12, it's definitely the day
            if v1 > 12:
                day, month = v1, v2
            elif v2 > 12:
                day, month = v2, v1
            else:
                # Assume DD/MM (European/FR convention)
                day, month = v1, v2
            if not (1 <= month <= 12 and 1 <= day <= 31):
                return None
            return date(v3, month, day)

        elif fmt in ("my", "kw_my"):
            month, year = int(g[0]), int(g[1])
            if not (1 <= month <= 12):
                return None
            return date(year, month, 1)

        elif fmt in ("my2", "kw_my2"):
            month, year2 = int(g[0]), int(g[1])
            year = _expand_year(year2)
            if not (1 <= month <= 12):
                return None
            return date(year, month, 1)

        elif fmt in ("ymd", "kw_ymd"):
            year, month, day = int(g[0]), int(g[1]), int(g[2])
            if not (1 <= month <= 12 and 1 <= day <= 31):
                return None
            return date(year, month, day)

        elif fmt in ("month_name", "kw_month_name"):
            day = int(g[0])
            month = MONTH_MAP.get(g[1].lower()[:3], 0)
            year = _expand_year(int(g[2]))
            if not (month and 1 <= day <= 31):
                return None
            return date(year, month, day)

        elif fmt in ("month_year", "kw_month_year"):
            month = MONTH_MAP.get(g[0].lower()[:3], 0)
            year = _expand_year(int(g[1]))
            if not month:
                return None
            return date(year, month, 1)

        elif fmt == "dmy_nosep":
            day, month, year = int(g[0]), int(g[1]), int(g[2])
            if not (1 <= month <= 12 and 1 <= day <= 31):
                return None
            return date(year, month, day)

        elif fmt == "my_nosep":
            month, year = int(g[0]), int(g[1])
            if not (1 <= month <= 12):
                return None
            return date(year, month, 1)

    except (ValueError, IndexError):
        return None
    return None


def _preprocess_image(image: Image.Image) -> Image.Image:
    """OpenCV preprocessing pipeline optimized for date text on product labels."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return image

    img_array = np.array(image)

    # Upscale small images for better OCR
    h, w = img_array.shape[:2]
    if max(h, w) < 1200:
        scale = 1200 / max(h, w)
        img_array = cv2.resize(img_array, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    if len(img_array.shape) == 3:
        gray = cv2.cvtColor(img_array, cv2.COLOR_RGB2GRAY)
    else:
        gray = img_array

    # CLAHE for contrast enhancement (helps with poor lighting)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)

    # Denoise
    denoised = cv2.fastNlMeansDenoising(enhanced, h=10)

    # Adaptive threshold
    thresh = cv2.adaptiveThreshold(
        denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 15, 8
    )

    # Morphological closing to connect broken characters
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))
    closed = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, kernel)

    # Deskew
    coords = np.column_stack(np.where(closed > 0))
    if len(coords) > 50:
        angle = cv2.minAreaRect(coords)[-1]
        if angle < -45:
            angle = 90 + angle
        if abs(angle) > 0.5:
            h2, w2 = closed.shape
            center = (w2 // 2, h2 // 2)
            M = cv2.getRotationMatrix2D(center, angle, 1.0)
            closed = cv2.warpAffine(closed, M, (w2, h2), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    return Image.fromarray(closed)


def _preprocess_inverted(image: Image.Image) -> Image.Image:
    """Inverted preprocessing for white-on-dark labels."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return image

    img_array = np.array(image)
    h, w = img_array.shape[:2]
    if max(h, w) < 1200:
        scale = 1200 / max(h, w)
        img_array = cv2.resize(img_array, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    if len(img_array.shape) == 3:
        gray = cv2.cvtColor(img_array, cv2.COLOR_RGB2GRAY)
    else:
        gray = img_array

    # Invert for white-on-dark text
    inverted = cv2.bitwise_not(gray)
    denoised = cv2.fastNlMeansDenoising(inverted, h=10)
    thresh = cv2.adaptiveThreshold(
        denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 15, 8
    )
    return Image.fromarray(thresh)


def _tesseract_available() -> bool:
    try:
        import pytesseract
        pytesseract.get_tesseract_version()
        return True
    except Exception:
        return False


def _get_easyocr_reader(language: str = "fr"):
    import easyocr
    lang_map = {"fr": ["fr", "en"], "en": ["en"], "ar": ["ar", "en"]}
    langs = lang_map.get(language, ["fr", "en"])
    key = ",".join(langs)
    if key not in _readers:
        logger.info(f"Loading EasyOCR reader for expiry detection ({langs})...")
        _readers[key] = easyocr.Reader(langs, gpu=False)
    return _readers[key]


async def _ocr_extract_text(image: Image.Image, language: str = "fr") -> str:
    """Extract text using best available OCR engine."""
    loop = asyncio.get_event_loop()

    if _tesseract_available():
        import pytesseract
        lang_map = {"fr": "fra+eng", "en": "eng", "ar": "ara+eng"}
        lang_code = lang_map.get(language, "eng+fra")
        # Use PSM 6 (assume uniform block of text) for better date detection
        config = "--psm 6"
        return await loop.run_in_executor(
            None,
            lambda: pytesseract.image_to_string(image, lang=lang_code, config=config),
        )

    # EasyOCR fallback
    import numpy as np
    reader = _get_easyocr_reader(language)
    img_array = np.array(image)
    results = await loop.run_in_executor(None, lambda: reader.readtext(img_array, detail=0))
    return " ".join(results)


def extract_dates_from_text(text: str) -> list[tuple[date, int, str]]:
    """
    Extract dates from text. Returns list of (date, priority, raw_match).
    Exported for unit testing.
    """
    found: list[tuple[date, int, str]] = []
    seen: set[str] = set()

    for pattern, fmt, priority in DATE_PATTERNS:
        for match in re.finditer(pattern, text, re.IGNORECASE):
            parsed = _parse_date(match, fmt)
            if parsed is None:
                continue
            # Sanity: year must be plausible for food expiry
            if not (2020 <= parsed.year <= 2035):
                continue
            key = parsed.isoformat()
            if key not in seen:
                seen.add(key)
                found.append((parsed, priority, match.group(0).strip()))
    return found


RETRY_HINTS = {
    "fr": "Rapprochez-vous et assurez-vous d'un bon éclairage.",
    "en": "Move closer and ensure good lighting.",
    "ar": "اقترب أكثر وتأكد من الإضاءة الجيدة.",
}


class ExpiryService:
    async def detect_expiry(self, image: Image.Image, language: str = "fr") -> dict:
        try:
            loop = asyncio.get_event_loop()

            # Run multiple preprocessing pipelines and merge results
            processed = await loop.run_in_executor(None, _preprocess_image, image)
            inverted = await loop.run_in_executor(None, _preprocess_inverted, image)

            # OCR on all variants: preprocessed, inverted, and original
            texts = await asyncio.gather(
                _ocr_extract_text(processed, language),
                _ocr_extract_text(image, language),
                _ocr_extract_text(inverted, language),
            )
            ocr_text = "\n".join(texts)

            # Normalize
            ocr_text = _normalize_text(ocr_text)

            logger.info(f"Expiry OCR text ({len(ocr_text)} chars): {ocr_text[:300]}")

            # Extract all candidate dates
            candidates = extract_dates_from_text(ocr_text)

            if not candidates:
                return {
                    "dates": [],
                    "best_guess": None,
                    "is_expired": None,
                    "days_remaining": None,
                    "confidence": 0.0,
                    "retry_hint": RETRY_HINTS.get(language, RETRY_HINTS["en"]),
                    "language": language,
                }

            # Sort by priority (highest first), then by date (latest first for expiry)
            candidates.sort(key=lambda x: (x[1], x[0]), reverse=True)

            raw_dates = [c[0].isoformat() for c in candidates]
            best = candidates[0][0]
            best_priority = candidates[0][1]
            today = date.today()
            delta = (best - today).days

            # Confidence based on priority level and number of candidates
            if best_priority >= 9:
                confidence = 0.95
            elif best_priority >= 5:
                confidence = 0.75
            elif best_priority >= 3:
                confidence = 0.55
            else:
                confidence = 0.35

            # Boost if keyword-anchored pattern matched
            if len(candidates) == 1 and best_priority < 5:
                confidence = max(confidence - 0.1, 0.2)

            retry_hint = None
            if confidence < 0.6:
                retry_hint = RETRY_HINTS.get(language, RETRY_HINTS["en"])

            return {
                "dates": raw_dates,
                "best_guess": best.isoformat(),
                "is_expired": delta < 0,
                "days_remaining": delta,
                "confidence": round(confidence, 3),
                "retry_hint": retry_hint,
                "language": language,
            }

        except Exception as e:
            logger.error(f"Expiry detection failed: {e}")
            return {
                "dates": [],
                "best_guess": None,
                "is_expired": None,
                "days_remaining": None,
                "confidence": 0.0,
                "retry_hint": RETRY_HINTS.get(language, RETRY_HINTS["en"]),
                "language": language,
            }


expiry_service = ExpiryService()
