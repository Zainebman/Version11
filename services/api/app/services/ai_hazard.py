import asyncio
import logging

from PIL import Image

logger = logging.getLogger(__name__)

# YOLOv8 reuse from scene service (shared model)
_fire_model = None

HAZARD_TRANSLATIONS = {
    "smoke": {"fr": "fumée", "en": "smoke", "ar": "دخان"},
    "fire": {"fr": "feu", "en": "fire", "ar": "نار"},
    "flame": {"fr": "flamme", "en": "flame", "ar": "لهب"},
}

SEVERITY_LEVELS = {
    "none": {"fr": "aucun", "en": "none", "ar": "لا يوجد"},
    "low": {"fr": "faible", "en": "low", "ar": "منخفض"},
    "medium": {"fr": "moyen", "en": "medium", "ar": "متوسط"},
    "high": {"fr": "élevé", "en": "high", "ar": "مرتفع"},
    "critical": {"fr": "critique", "en": "critical", "ar": "حرج"},
}


def _detect_fire_heuristic(img_bgr) -> list[dict]:
    """Heuristic fire/smoke detection using color thresholds."""
    import cv2
    import numpy as np
    hazards = []

    # Convert to HSV for better color-based detection
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    h, w = hsv.shape[:2]
    total_pixels = h * w

    # Fire detection (orange-red-yellow regions in HSV)
    lower_fire1 = np.array([0, 120, 200])
    upper_fire1 = np.array([20, 255, 255])
    lower_fire2 = np.array([160, 120, 200])
    upper_fire2 = np.array([180, 255, 255])

    mask_fire1 = cv2.inRange(hsv, lower_fire1, upper_fire1)
    mask_fire2 = cv2.inRange(hsv, lower_fire2, upper_fire2)
    mask_fire = cv2.bitwise_or(mask_fire1, mask_fire2)
    fire_ratio = cv2.countNonZero(mask_fire) / total_pixels

    if fire_ratio > 0.02:  # More than 2% of image has fire-colored pixels
        hazards.append({
            "type": "fire",
            "confidence": round(min(fire_ratio * 10, 1.0), 3),
            "area_percentage": round(fire_ratio * 100, 1),
        })

    # Smoke detection (grayish, low saturation, medium-high brightness)
    lower_smoke = np.array([0, 0, 100])
    upper_smoke = np.array([180, 60, 220])
    mask_smoke = cv2.inRange(hsv, lower_smoke, upper_smoke)
    smoke_ratio = cv2.countNonZero(mask_smoke) / total_pixels

    # Smoke requires larger area and specific texture
    if smoke_ratio > 0.15:  # More than 15% grayish area
        # Additional check: variance of the gray area (smoke has specific texture)
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        variance = np.var(gray[mask_smoke > 0]) if cv2.countNonZero(mask_smoke) > 0 else 0
        if 200 < variance < 3000:  # Smoke has moderate variance
            hazards.append({
                "type": "smoke",
                "confidence": round(min(smoke_ratio * 2, 0.8), 3),
                "area_percentage": round(smoke_ratio * 100, 1),
            })

    return hazards


ADVICE_TEXT = {
    "none": {
        "fr": "Aucun danger détecté.",
        "en": "No hazards detected.",
        "ar": "لم يتم اكتشاف أي خطر.",
    },
    "low": {
        "fr": "Risque faible détecté. Restez vigilant.",
        "en": "Low risk detected. Stay alert.",
        "ar": "تم اكتشاف خطر منخفض. ابقَ يقظاً.",
    },
    "medium": {
        "fr": "Risque moyen détecté. Éloignez-vous de la zone.",
        "en": "Medium risk detected. Move away from the area.",
        "ar": "تم اكتشاف خطر متوسط. ابتعد عن المنطقة.",
    },
    "high": {
        "fr": "Danger élevé ! Quittez la zone immédiatement.",
        "en": "High danger! Leave the area immediately.",
        "ar": "خطر مرتفع! غادر المنطقة فوراً.",
    },
    "critical": {
        "fr": "DANGER CRITIQUE ! Feu détecté ! Évacuez immédiatement et appelez les secours !",
        "en": "CRITICAL DANGER! Fire detected! Evacuate immediately and call emergency services!",
        "ar": "خطر حرج! تم اكتشاف حريق! قم بالإخلاء فوراً واتصل بخدمات الطوارئ!",
    },
}


class HazardService:
    async def detect_hazards(self, image: Image.Image, language: str = "fr") -> dict:
        try:
            import cv2
            import numpy as np
            loop = asyncio.get_event_loop()
            img_array = np.array(image)
            img_bgr = cv2.cvtColor(img_array, cv2.COLOR_RGB2BGR)

            # Heuristic fire/smoke detection
            hazards_raw = await loop.run_in_executor(None, lambda: _detect_fire_heuristic(img_bgr))

            # Translate hazard types
            hazards = []
            for h in hazards_raw:
                translated_type = HAZARD_TRANSLATIONS.get(h["type"], {}).get(language, h["type"])
                hazards.append({
                    "type": translated_type,
                    "type_en": h["type"],
                    "confidence": h["confidence"],
                    "area_percentage": h["area_percentage"],
                })

            # Determine severity
            if not hazards:
                severity = "none"
            else:
                max_conf = max(h["confidence"] for h in hazards)
                has_fire = any(h["type_en"] == "fire" for h in hazards)
                if has_fire and max_conf > 0.5:
                    severity = "critical"
                elif has_fire:
                    severity = "high"
                elif max_conf > 0.5:
                    severity = "medium"
                else:
                    severity = "low"

            advice = ADVICE_TEXT.get(severity, ADVICE_TEXT["none"]).get(language, "")

            return {
                "hazards": hazards,
                "severity": severity,
                "advice_text": advice,
                "language": language,
            }

        except Exception as e:
            logger.error(f"Hazard detection failed: {e}")
            return {
                "hazards": [],
                "severity": "none",
                "advice_text": ADVICE_TEXT["none"].get(language, ""),
                "language": language,
            }


hazard_service = HazardService()
