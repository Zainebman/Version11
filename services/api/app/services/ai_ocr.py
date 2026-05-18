import asyncio
import logging
from PIL import Image

logger = logging.getLogger(__name__)

# EasyOCR reader cache (singleton per language combo)
_readers: dict[str, object] = {}

EASYOCR_LANGS = {
    "fr": ["fr", "en"],
    "en": ["en"],
    "ar": ["ar", "en"],
}

TESSERACT_LANGS = {
    "fr": "fra",
    "en": "eng",
    "ar": "ara",
}

TRANSLATIONS = {
    "no_text": {"fr": "Aucun texte détecté.", "en": "No text detected.", "ar": "لم يتم اكتشاف نص."},
}


def _preprocess_for_ocr(image: Image.Image) -> Image.Image:
    """OpenCV preprocessing: resize → grayscale → denoise → adaptive threshold."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return image

    img = np.array(image)

    # Upscale small images
    h, w = img.shape[:2]
    if max(h, w) < 1000:
        scale = 1000 / max(h, w)
        img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    if len(img.shape) == 3:
        gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    else:
        gray = img

    denoised = cv2.bilateralFilter(gray, 9, 75, 75)
    thresh = cv2.adaptiveThreshold(
        denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 11, 5
    )

    return Image.fromarray(thresh)


def _get_easyocr_reader(language: str):
    """Get or create a cached EasyOCR reader."""
    import easyocr
    langs = EASYOCR_LANGS.get(language, ["en"])
    key = ",".join(langs)
    if key not in _readers:
        logger.info(f"Loading EasyOCR reader for {langs}...")
        _readers[key] = easyocr.Reader(langs, gpu=False)
    return _readers[key]


def _tesseract_available() -> bool:
    """Check if Tesseract binary is installed."""
    try:
        import pytesseract
        pytesseract.get_tesseract_version()
        return True
    except Exception:
        return False


class OCRService:
    def __init__(self):
        self._use_tesseract = _tesseract_available()
        if self._use_tesseract:
            logger.info("Tesseract found — using as primary OCR")
        else:
            logger.info("Tesseract not found — using EasyOCR as primary")

    async def read_text(self, image: Image.Image, language: str = "fr") -> dict:
        loop = asyncio.get_event_loop()
        processed = await loop.run_in_executor(None, _preprocess_for_ocr, image)

        if self._use_tesseract:
            try:
                return await self._tesseract_ocr(processed, language)
            except Exception as e:
                logger.warning(f"Tesseract failed, falling back to EasyOCR: {e}")

        try:
            return await self._easyocr_read(image, language)
        except Exception as e:
            logger.error(f"OCR failed: {e}")
            return {
                "text": TRANSLATIONS["no_text"].get(language, "No text detected."),
                "confidence": 0.0,
                "blocks": [],
                "language": language,
            }

    async def _tesseract_ocr(self, image: Image.Image, language: str) -> dict:
        import pytesseract
        loop = asyncio.get_event_loop()
        lang_code = TESSERACT_LANGS.get(language, "eng")

        data = await loop.run_in_executor(
            None,
            lambda: pytesseract.image_to_data(image, lang=lang_code, output_type=pytesseract.Output.DICT),
        )

        texts, blocks, confidences = [], [], []
        for i in range(len(data["text"])):
            text = data["text"][i].strip()
            conf = int(data["conf"][i])
            if text and conf > 0:
                texts.append(text)
                confidences.append(conf)
                blocks.append({
                    "text": text,
                    "confidence": conf / 100.0,
                    "x": data["left"][i],
                    "y": data["top"][i],
                    "width": data["width"][i],
                    "height": data["height"][i],
                })

        full_text = " ".join(texts) if texts else TRANSLATIONS["no_text"].get(language, "No text detected.")
        avg_conf = sum(confidences) / len(confidences) / 100.0 if confidences else 0.0

        return {
            "text": full_text,
            "confidence": round(avg_conf, 3),
            "blocks": blocks,
            "language": language,
        }

    async def _easyocr_read(self, image: Image.Image, language: str) -> dict:
        import numpy as np
        loop = asyncio.get_event_loop()
        reader = _get_easyocr_reader(language)
        img_array = np.array(image)

        results = await loop.run_in_executor(None, lambda: reader.readtext(img_array))

        texts, blocks, confidences = [], [], []
        for bbox, text, conf in results:
            texts.append(text)
            confidences.append(conf)
            x_coords = [p[0] for p in bbox]
            y_coords = [p[1] for p in bbox]
            blocks.append({
                "text": text,
                "confidence": round(conf, 3),
                "x": int(min(x_coords)),
                "y": int(min(y_coords)),
                "width": int(max(x_coords) - min(x_coords)),
                "height": int(max(y_coords) - min(y_coords)),
            })

        full_text = " ".join(texts) if texts else TRANSLATIONS["no_text"].get(language, "No text detected.")
        avg_conf = sum(confidences) / len(confidences) if confidences else 0.0

        return {
            "text": full_text,
            "confidence": round(avg_conf, 3),
            "blocks": blocks,
            "language": language,
        }


ocr_service = OCRService()
