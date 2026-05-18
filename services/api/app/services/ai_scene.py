import asyncio
import logging
from typing import Optional

from PIL import Image

logger = logging.getLogger(__name__)

# YOLOv8 lazy loading
_yolo_model = None


def _get_yolo():
    global _yolo_model
    if _yolo_model is None:
        from ultralytics import YOLO
        _yolo_model = YOLO("yolov8n.pt")  # nano model, downloads automatically
    return _yolo_model


# Color name mappings
COLOR_NAMES = {
    "fr": {
        "red": "rouge", "green": "vert", "blue": "bleu", "yellow": "jaune",
        "orange": "orange", "purple": "violet", "pink": "rose", "brown": "marron",
        "black": "noir", "white": "blanc", "gray": "gris", "cyan": "cyan",
    },
    "ar": {
        "red": "أحمر", "green": "أخضر", "blue": "أزرق", "yellow": "أصفر",
        "orange": "برتقالي", "purple": "بنفسجي", "pink": "وردي", "brown": "بني",
        "black": "أسود", "white": "أبيض", "gray": "رمادي", "cyan": "سماوي",
    },
    "en": {
        "red": "red", "green": "green", "blue": "blue", "yellow": "yellow",
        "orange": "orange", "purple": "purple", "pink": "pink", "brown": "brown",
        "black": "black", "white": "white", "gray": "gray", "cyan": "cyan",
    },
}

# Object name translations (common COCO classes)
OBJECT_NAMES = {
    "fr": {
        "person": "personne", "car": "voiture", "chair": "chaise", "dog": "chien",
        "cat": "chat", "bottle": "bouteille", "cup": "tasse", "phone": "téléphone",
        "book": "livre", "table": "table", "door": "porte", "tv": "télévision",
        "laptop": "ordinateur portable", "keyboard": "clavier", "mouse": "souris",
        "bicycle": "vélo", "bus": "bus", "truck": "camion", "motorcycle": "moto",
        "train": "train", "airplane": "avion", "bird": "oiseau", "horse": "cheval",
        "backpack": "sac à dos", "umbrella": "parapluie", "handbag": "sac à main",
        "bed": "lit", "toilet": "toilettes", "couch": "canapé", "potted plant": "plante",
        "dining table": "table à manger", "cell phone": "téléphone portable",
    },
    "ar": {
        "person": "شخص", "car": "سيارة", "chair": "كرسي", "dog": "كلب",
        "cat": "قط", "bottle": "زجاجة", "cup": "كوب", "phone": "هاتف",
        "book": "كتاب", "table": "طاولة", "door": "باب", "tv": "تلفاز",
        "laptop": "حاسوب محمول", "bicycle": "دراجة", "bus": "حافلة",
        "bird": "طائر", "backpack": "حقيبة ظهر", "umbrella": "مظلة",
        "bed": "سرير", "couch": "أريكة", "potted plant": "نبتة",
        "cell phone": "هاتف محمول",
    },
}

CAPTION_TEMPLATES = {
    "fr": "Je vois {objects}. Les couleurs dominantes sont {colors}.",
    "en": "I see {objects}. The dominant colors are {colors}.",
    "ar": "أرى {objects}. الألوان السائدة هي {colors}.",
}


def _classify_color(rgb: tuple) -> str:
    r, g, b = rgb
    if r > 200 and g < 80 and b < 80:
        return "red"
    if r < 80 and g > 150 and b < 80:
        return "green"
    if r < 80 and g < 80 and b > 200:
        return "blue"
    if r > 200 and g > 200 and b < 80:
        return "yellow"
    if r > 200 and g > 100 and b < 80:
        return "orange"
    if r > 100 and g < 80 and b > 150:
        return "purple"
    if r > 200 and g > 100 and b > 150:
        return "pink"
    if r > 100 and g > 60 and b < 60:
        return "brown"
    if r < 50 and g < 50 and b < 50:
        return "black"
    if r > 200 and g > 200 and b > 200:
        return "white"
    if abs(r - g) < 30 and abs(g - b) < 30:
        return "gray"
    if g > 150 and b > 150 and r < 100:
        return "cyan"
    return "gray"


def _get_dominant_colors(image, k: int = 3) -> list[dict]:
    import cv2
    import numpy as np
    pixels = image.reshape(-1, 3).astype(np.float32)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0)
    _, labels, centers = cv2.kmeans(pixels, k, None, criteria, 5, cv2.KMEANS_RANDOM_CENTERS)

    counts = np.bincount(labels.flatten())
    total = sum(counts)

    colors = []
    for i, center in enumerate(centers):
        rgb = tuple(int(c) for c in center)
        name = _classify_color(rgb)
        colors.append({
            "name": name,
            "rgb": rgb,
            "percentage": round(counts[i] / total * 100, 1),
        })

    return sorted(colors, key=lambda c: c["percentage"], reverse=True)


def _translate_object(name: str, lang: str) -> str:
    names = OBJECT_NAMES.get(lang, {})
    return names.get(name, name)


def _translate_color(name: str, lang: str) -> str:
    names = COLOR_NAMES.get(lang, COLOR_NAMES["en"])
    return names.get(name, name)


class SceneService:
    async def analyze_scene(self, image: Image.Image, language: str = "fr") -> dict:
        try:
            import cv2
            import numpy as np
            loop = asyncio.get_event_loop()
            img_array = np.array(image)

            # Object detection with YOLO
            model = _get_yolo()
            results = await loop.run_in_executor(None, lambda: model(img_array, verbose=False))

            objects = []
            warnings = []
            for r in results:
                for box in r.boxes:
                    cls_id = int(box.cls[0])
                    conf = float(box.conf[0])
                    name = model.names[cls_id]
                    if conf > 0.3:
                        translated = _translate_object(name, language)
                        coords = box.xyxy[0].tolist()
                        objects.append({
                            "name": translated,
                            "name_en": name,
                            "confidence": round(conf, 3),
                            "bbox": [int(c) for c in coords],
                        })

            # Color detection (use RGB array directly)
            colors_raw = await loop.run_in_executor(None, lambda: _get_dominant_colors(img_array))
            colors = [
                {**c, "name": _translate_color(c["name"], language)}
                for c in colors_raw
            ]

            # Build caption
            if objects:
                obj_names = list(set(o["name"] for o in objects))
                obj_str = ", ".join(obj_names[:5])
            else:
                obj_str = {"fr": "aucun objet identifié", "en": "no identified objects", "ar": "لا توجد أجسام محددة"}.get(language, "no objects")

            color_str = ", ".join(c["name"] for c in colors[:3])
            template = CAPTION_TEMPLATES.get(language, CAPTION_TEMPLATES["en"])
            caption = template.format(objects=obj_str, colors=color_str)

            return {
                "caption": caption,
                "objects": objects,
                "colors": colors,
                "warnings": warnings,
                "language": language,
            }

        except Exception as e:
            logger.error(f"Scene analysis failed: {e}")
            return {
                "caption": {"fr": "Analyse impossible.", "en": "Analysis unavailable.", "ar": "التحليل غير متاح."}.get(language, "Analysis unavailable."),
                "objects": [],
                "colors": [],
                "warnings": [str(e)],
                "language": language,
            }


scene_service = SceneService()
