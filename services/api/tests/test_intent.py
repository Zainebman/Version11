import pytest
from app.services.ai_intent import intent_service


@pytest.mark.asyncio
async def test_intent_ocr_fr():
    result = await intent_service.classify_intent("lis ce texte", "fr")
    assert result["intent"] == "ocr"
    assert result["confidence"] > 0


@pytest.mark.asyncio
async def test_intent_scene_en():
    result = await intent_service.classify_intent("what is in front of me", "en")
    assert result["intent"] == "scene"


@pytest.mark.asyncio
async def test_intent_navigate_fr():
    result = await intent_service.classify_intent("aller à la gare", "fr")
    assert result["intent"] == "navigate"
    assert "destination" in result["extracted_params"]


@pytest.mark.asyncio
async def test_intent_help_ar():
    result = await intent_service.classify_intent("أحتاج مساعدة", "ar")
    assert result["intent"] == "help"


@pytest.mark.asyncio
async def test_intent_expiry():
    result = await intent_service.classify_intent("is this expired", "en")
    assert result["intent"] == "expiry"


@pytest.mark.asyncio
async def test_intent_unknown():
    result = await intent_service.classify_intent("", "en")
    assert result["intent"] == "unknown"
