import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import get_db
from app.main import app
from app.models.base import Base
from app.services.openai_voice_chat import process_voice_assistant_chat

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine(TEST_DB_URL, echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with session_factory() as session:
        yield session

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest_asyncio.fixture
async def client(db_session):
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()


def _register_voice_user_payload(email: str) -> dict:
    return {
        "email": email,
        "password": "Test123456",
        "full_name": "Voice User",
        "language": "en",
        "mode": "blind",
    }


@pytest.mark.asyncio
async def test_process_voice_assistant_chat_persists_local_mp3_and_returns_expo_payload(
    tmp_path,
    monkeypatch,
):
    async def fake_generate_reply(user_transcript, *, history=None, language=None):
        assert user_transcript == "Ou est la sortie"
        assert history is None
        assert language == "fr"
        return "La sortie est a droite.", "fr"

    async def fake_synthesize_speech(text, *, language):
        assert text == "La sortie est a droite."
        assert language == "fr"
        return b"mp3-reply-bytes", "audio/mpeg"

    monkeypatch.setattr("app.services.openai_voice_chat.LOCAL_MEDIA_DIR", str(tmp_path))
    monkeypatch.setattr(
        "app.services.openai_voice_chat.generate_voice_assistant_reply",
        fake_generate_reply,
    )
    monkeypatch.setattr(
        "app.services.openai_voice_chat.synthesize_voice_assistant_speech",
        fake_synthesize_speech,
    )

    payload = await process_voice_assistant_chat("  Ou est la sortie  ", language="fr")

    assert payload["status"] == "success"
    assert payload["transcript"] == "Ou est la sortie"
    assert payload["reply"] == "La sortie est a droite."
    assert payload["inline_audio"] is True
    assert payload["audio_url"].startswith("/media_uploads/ai/audio/")

    filename = payload["audio_url"].rsplit("/", 1)[-1]
    assert filename.endswith(".mp3")
    assert len(filename.removesuffix(".mp3")) == 32
    assert (tmp_path / "ai" / "audio" / filename).read_bytes() == b"mp3-reply-bytes"


@pytest.mark.asyncio
async def test_voice_chat_endpoint_returns_expo_ready_audio_payload(client: AsyncClient, monkeypatch):
    fake_audio = b"fake-audio" * 16
    expected_payload = {
        "status": "success",
        "transcript": "Where is the exit",
        "reply": "The exit is three steps ahead.",
        "audio_url": "/media_uploads/ai/audio/test-reply.mp3",
        "inline_audio": True,
    }

    async def fake_process_audio(audio_source, *, filename, content_type, language, history):
        assert audio_source == fake_audio
        assert filename == "question.wav"
        assert content_type == "audio/wav"
        assert language == "en"
        assert history == []
        return expected_payload

    async def should_not_save_media(*args, **kwargs):
        del args, kwargs
        raise AssertionError("voice_chat_endpoint should not save audio outside openai_voice_chat.py")

    monkeypatch.setattr(
        "app.api.ai.process_voice_assistant_audio",
        fake_process_audio,
    )
    monkeypatch.setattr(
        "app.api.ai._save_media",
        should_not_save_media,
    )

    register_response = await client.post(
        "/auth/register",
        json=_register_voice_user_payload("voice-chat-route@example.com"),
    )
    token = register_response.json()["access_token"]

    response = await client.post(
        "/ai/voice-assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        data={"language": "en", "history": "[]"},
        files={"file": ("question.wav", fake_audio, "audio/wav")},
    )

    assert response.status_code == 200
    assert response.json() == expected_payload
