import re
from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker

from app.main import app
from app.core.database import get_db
from app.core.security import decode_token
from app.models.base import Base
from app.models.models import (
    CONNECTION_STATUS_ACTIVE,
    PAIRING_STATUS_ACTIVE,
    AssistantPairing,
    Connection,
    EmergencyAlert,
    AssistanceSession,
    User,
)

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"
PAIRING_CODE_PATTERN = re.compile(r"^\d{6}$")


async def _register_paired_emergency_users(client: AsyncClient, suffix: str) -> tuple[dict, dict]:
    blind = await client.post("/auth/register", json={
        "email": f"{suffix}-blind@example.com",
        "password": "Test123456",
        "full_name": f"{suffix} Blind",
        "mode": "blind",
    })
    blind_headers = {"Authorization": f"Bearer {blind.json()['access_token']}"}

    assistant = await client.post("/auth/register", json={
        "email": f"{suffix}-assistant@example.com",
        "password": "Test123456",
        "full_name": f"{suffix} Assistant",
        "mode": "assistant",
    })
    assistant_headers = {"Authorization": f"Bearer {assistant.json()['access_token']}"}

    invite = await client.post("/pairing/invite", headers=blind_headers)
    await client.post(
        "/pairing/accept",
        json={"invite_code": invite.json()["invite_code"]},
        headers=assistant_headers,
    )

    return blind_headers, assistant_headers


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


@pytest.mark.asyncio
async def test_health(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(
        "app.main.check_storage_backend",
        lambda: {
            "mode": "hybrid",
            "s3_configured": True,
            "s3_available": True,
            "endpoint": "http://localhost:9000",
            "bucket": "visioguard-media",
            "local_dir": "C:/temp/media",
        },
    )
    monkeypatch.setattr(
        "app.main.get_voice_assistant_config_status",
        lambda: {
            "configured": True,
            "enabled": True,
            "status": "loaded",
            "missing": [],
            "disabled_reason": None,
            "env_files": ["C:/fake/.env"],
            "temp_dir": "C:/fake/temp",
            "instructions": "Ready",
        },
    )

    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"
    assert resp.json()["storage"]["minio_status"] == "connected"
    assert resp.json()["voice_assistant"]["status"] == "loaded"
    assert resp.json()["voice_assistant"]["enabled"] is True


@pytest.mark.asyncio
async def test_register(client: AsyncClient):
    resp = await client.post("/auth/register", json={
        "email": "test@example.com",
        "password": "Test123456",
        "full_name": "Test User",
        "language": "fr",
        "mode": "blind",
    })
    assert resp.status_code == 201
    data = resp.json()
    assert "access_token" in data
    assert "refresh_token" in data
    assert data["role"] == "CLIENT_BLIND"
    assert data["language"] == "fr"
    assert data["mode"] == "blind"
    payload = decode_token(data["access_token"])
    assert payload["role"] == "CLIENT_BLIND"
    assert payload["language"] == "fr"
    assert payload["mode"] == "blind"


@pytest.mark.asyncio
async def test_register_duplicate(client: AsyncClient):
    body = {
        "email": "dup@example.com",
        "password": "Test123456",
        "full_name": "Dup User",
    }
    await client.post("/auth/register", json=body)
    resp = await client.post("/auth/register", json=body)
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_login(client: AsyncClient):
    await client.post("/auth/register", json={
        "email": "login@example.com",
        "password": "Test123456",
        "full_name": "Login User",
        "language": "en",
        "mode": "low_vision",
    })
    resp = await client.post("/auth/login", json={
        "email": "login@example.com",
        "password": "Test123456",
    })
    assert resp.status_code == 200
    data = resp.json()
    assert "access_token" in data
    assert data["role"] == "CLIENT_LOW_VISION"
    assert data["language"] == "en"
    assert data["mode"] == "low_vision"
    payload = decode_token(data["access_token"])
    assert payload["role"] == "CLIENT_LOW_VISION"
    assert payload["language"] == "en"
    assert payload["mode"] == "low_vision"


@pytest.mark.asyncio
async def test_login_wrong_password(client: AsyncClient):
    await client.post("/auth/register", json={
        "email": "wrong@example.com",
        "password": "Test123456",
        "full_name": "Wrong User",
    })
    resp = await client.post("/auth/login", json={
        "email": "wrong@example.com",
        "password": "WrongPassword",
    })
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_get_me(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "me@example.com",
        "password": "Test123456",
        "full_name": "Me User",
    })
    token = reg.json()["access_token"]
    resp = await client.get("/users/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json()["email"] == "me@example.com"
    assert resp.json()["role"] == "CLIENT_BLIND"
    assert PAIRING_CODE_PATTERN.fullmatch(resp.json()["pairing_code"])


@pytest.mark.asyncio
async def test_pairing_codes_are_only_assigned_to_blind_and_low_vision_users(client: AsyncClient):
    blind = await client.post("/auth/register", json={
        "email": "pairing-blind@example.com",
        "password": "Test123456",
        "full_name": "Pairing Blind",
        "mode": "blind",
    })
    low_vision = await client.post("/auth/register", json={
        "email": "pairing-lowvision@example.com",
        "password": "Test123456",
        "full_name": "Pairing Low Vision",
        "mode": "low_vision",
    })
    assistant = await client.post("/auth/register", json={
        "email": "pairing-assistant@example.com",
        "password": "Test123456",
        "full_name": "Pairing Assistant",
        "mode": "assistant",
    })

    blind_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind.json()['access_token']}"},
    )
    low_vision_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {low_vision.json()['access_token']}"},
    )
    assistant_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {assistant.json()['access_token']}"},
    )

    blind_code = blind_profile.json()["pairing_code"]
    low_vision_code = low_vision_profile.json()["pairing_code"]
    assistant_code = assistant_profile.json()["pairing_code"]

    assert blind_profile.status_code == 200
    assert low_vision_profile.status_code == 200
    assert assistant_profile.status_code == 200
    assert PAIRING_CODE_PATTERN.fullmatch(blind_code)
    assert PAIRING_CODE_PATTERN.fullmatch(low_vision_code)
    assert assistant_code is None
    assert blind_code != low_vision_code


@pytest.mark.asyncio
async def test_pairing_code_collision_retries(client: AsyncClient, monkeypatch):
    from app.services import pairing_identity

    generated_codes = iter(["123456", "123456", "654321"])
    monkeypatch.setattr(
        pairing_identity,
        "generate_pairing_code_candidate",
        lambda: next(generated_codes),
    )

    blind_one = await client.post("/auth/register", json={
        "email": "collision-one@example.com",
        "password": "Test123456",
        "full_name": "Collision One",
        "mode": "blind",
    })
    blind_two = await client.post("/auth/register", json={
        "email": "collision-two@example.com",
        "password": "Test123456",
        "full_name": "Collision Two",
        "mode": "low_vision",
    })

    blind_one_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_one.json()['access_token']}"},
    )
    blind_two_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_two.json()['access_token']}"},
    )

    assert blind_one_profile.json()["pairing_code"] == "123456"
    assert blind_two_profile.json()["pairing_code"] == "654321"


@pytest.mark.asyncio
async def test_update_settings(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "settings@example.com",
        "password": "Test123456",
        "full_name": "Settings User",
    })
    token = reg.json()["access_token"]
    resp = await client.patch(
        "/users/me/settings",
        json={"language": "ar"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["language"] == "ar"
    assert resp.json()["mode"] == "blind"

    resp = await client.patch(
        "/users/me/settings",
        json={"mode": "low_vision"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 422

    resp = await client.patch(
        "/users/me/settings",
        json={
            "sos_enabled": False,
            "sos_share_location": False,
            "sos_notify_contacts": False,
            "sos_notify_assistant": False,
            "emergency_message": "Call my family first",
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["sos_enabled"] is False
    assert resp.json()["emergency_message"] == "Call my family first"

    resp = await client.get("/users/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json()["role"] == "CLIENT_BLIND"
    assert resp.json()["settings"]["mode"] == "blind"


@pytest.mark.asyncio
async def test_profile_update_rejects_role_mutation(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "profile-lock@example.com",
        "password": "Test123456",
        "full_name": "Profile Lock",
        "mode": "low_vision",
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    resp = await client.patch(
        "/auth/profile",
        json={"full_name": "Updated Profile", "language": "en"},
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.json()["full_name"] == "Updated Profile"
    assert resp.json()["language"] == "en"
    assert resp.json()["role"] == "CLIENT_LOW_VISION"
    assert resp.json()["settings"]["mode"] == "low_vision"

    resp = await client.patch(
        "/auth/profile",
        json={"mode": "assistant"},
        headers=headers,
    )
    assert resp.status_code == 422

    resp = await client.patch(
        "/auth/preferences",
        json={"role": "ASSISTANT"},
        headers=headers,
    )
    assert resp.status_code == 422

    resp = await client.get("/users/me", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["role"] == "CLIENT_LOW_VISION"
    assert resp.json()["settings"]["mode"] == "low_vision"


@pytest.mark.asyncio
async def test_contacts_crud(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "contacts@example.com",
        "password": "Test123456",
        "full_name": "Contacts User",
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Create
    resp = await client.post("/contacts", json={
        "name": "Mom",
        "email": "mom@example.com",
        "phone": "+1234567890",
        "is_primary": True,
    }, headers=headers)
    assert resp.status_code == 201
    contact_id = resp.json()["id"]

    # List
    resp = await client.get("/contacts", headers=headers)
    assert resp.status_code == 200
    assert len(resp.json()) == 1

    # Update
    resp = await client.patch(f"/contacts/{contact_id}", json={
        "name": "Mother",
    }, headers=headers)
    assert resp.status_code == 200
    assert resp.json()["name"] == "Mother"

    # Delete
    resp = await client.delete(f"/contacts/{contact_id}", headers=headers)
    assert resp.status_code == 204


@pytest.mark.asyncio
async def test_refresh_token(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "refresh@example.com",
        "password": "Test123456",
        "full_name": "Refresh User",
    })
    refresh = reg.json()["refresh_token"]
    resp = await client.post("/auth/refresh", json={"refresh_token": refresh})
    assert resp.status_code == 200
    assert "access_token" in resp.json()


@pytest.mark.asyncio
async def test_unauthorized_access(client: AsyncClient):
    resp = await client.get("/users/me")
    assert resp.status_code == 403  # No token


@pytest.mark.asyncio
async def test_pairing_flow(client: AsyncClient, db_session: AsyncSession):
    # Register blind user
    blind = await client.post("/auth/register", json={
        "email": "blind@example.com",
        "password": "Test123456",
        "full_name": "Blind User",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]

    # Register assistant
    assistant = await client.post("/auth/register", json={
        "email": "assistant@example.com",
        "password": "Test123456",
        "full_name": "Assistant User",
        "mode": "assistant",
    })
    assistant_token = assistant.json()["access_token"]

    blind_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assistant_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    blind_code = blind_profile.json()["pairing_code"]
    assistant_code = assistant_profile.json()["pairing_code"]
    assert PAIRING_CODE_PATTERN.fullmatch(blind_code)
    assert assistant_code is None

    # Create invite
    resp = await client.post(
        "/pairing/invite",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assert resp.status_code == 201
    invite_code = resp.json()["invite_code"]
    assert invite_code == blind_code

    # Accept invite
    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": invite_code},
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "active"

    pairing_result = await db_session.execute(
        select(AssistantPairing).where(
            AssistantPairing.invite_code == invite_code,
            AssistantPairing.status == PAIRING_STATUS_ACTIVE,
        )
    )
    pairing_record = pairing_result.scalar_one()
    assert pairing_record.accepted_at is not None
    assert pairing_record.expires_at is not None
    assert str(pairing_record.blind_user_id) == blind_profile.json()["id"]
    assert str(pairing_record.assistant_user_id) == assistant_profile.json()["id"]

    connection_result = await db_session.execute(
        select(Connection).where(
            Connection.source_pairing_id == pairing_record.id,
            Connection.status == CONNECTION_STATUS_ACTIVE,
        )
    )
    connection_record = connection_result.scalar_one()
    assert str(connection_record.blind_user_id) == blind_profile.json()["id"]
    assert str(connection_record.assistant_user_id) == assistant_profile.json()["id"]

    # Blind users can still retrieve their code while actively paired.
    resp = await client.post(
        "/pairing/invite",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assert resp.status_code == 201
    assert resp.json()["invite_code"] == blind_code

    blind_login = await client.post("/auth/login", json={
        "email": "blind@example.com",
        "password": "Test123456",
    })
    assistant_login = await client.post("/auth/login", json={
        "email": "assistant@example.com",
        "password": "Test123456",
    })
    assert blind_login.status_code == 200
    assert assistant_login.status_code == 200

    blind_me_after_login = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_login.json()['access_token']}"},
    )
    assistant_me_after_login = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {assistant_login.json()['access_token']}"},
    )
    assert blind_me_after_login.status_code == 200
    assert assistant_me_after_login.status_code == 200
    assert blind_me_after_login.json()["connection_status"] == "active"
    assert blind_me_after_login.json()["assistant_id"] == assistant_profile.json()["id"]
    assert {item["id"] for item in blind_me_after_login.json()["paired_users"]} == {
        assistant_profile.json()["id"]
    }
    assert {item["id"] for item in assistant_me_after_login.json()["paired_users"]} == {
        blind_profile.json()["id"]
    }
    assert assistant_me_after_login.json()["pairing_code"] is None

    # Check status
    resp = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assert resp.status_code == 200
    assert len(resp.json()) == 1
    assert resp.json()[0]["blind_user_name"] == "Blind User"
    assert resp.json()[0]["invite_code"] == invite_code

    resp = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()[0]["invite_code"] is None

    # Assistant can unlink and the blind user can generate a fresh code.
    resp = await client.delete(
        "/pairing/unlink",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["unlinked"] is True
    assert resp.json()["count"] == 1
    assert resp.json()["pairings"][0]["status"] == "unlinked"

    resp = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 200
    assert all(item["status"] != "active" for item in resp.json())

    resp = await client.post(
        "/pairing/invite",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assert resp.status_code == 201
    assert resp.json()["invite_code"] == blind_code


@pytest.mark.asyncio
async def test_pairing_role_checks(client: AsyncClient):
    blind = await client.post("/auth/register", json={
        "email": "role-blind@example.com",
        "password": "Test123456",
        "full_name": "Role Blind",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]

    assistant = await client.post("/auth/register", json={
        "email": "role-assistant@example.com",
        "password": "Test123456",
        "full_name": "Role Assistant",
        "mode": "assistant",
    })
    assistant_token = assistant.json()["access_token"]

    resp = await client.post(
        "/pairing/invite",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 403

    invite = await client.post(
        "/pairing/invite",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    resp = await client.post(
        "/pairing/accept",
        json={"pairing_code": invite.json()["invite_code"]},
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_pairing_allows_non_exclusive_links_and_deduplicates_exact_pair(
    client: AsyncClient,
):
    blind_one = await client.post("/auth/register", json={
        "email": "duplicate-blind-one@example.com",
        "password": "Test123456",
        "full_name": "Duplicate Blind One",
        "mode": "blind",
    })
    blind_one_token = blind_one.json()["access_token"]

    blind_two = await client.post("/auth/register", json={
        "email": "duplicate-blind-two@example.com",
        "password": "Test123456",
        "full_name": "Duplicate Blind Two",
        "mode": "low_vision",
    })
    blind_two_token = blind_two.json()["access_token"]

    assistant_one = await client.post("/auth/register", json={
        "email": "duplicate-assistant-one@example.com",
        "password": "Test123456",
        "full_name": "Duplicate Assistant One",
        "mode": "assistant",
    })
    assistant_one_token = assistant_one.json()["access_token"]

    assistant_two = await client.post("/auth/register", json={
        "email": "duplicate-assistant-two@example.com",
        "password": "Test123456",
        "full_name": "Duplicate Assistant Two",
        "mode": "assistant",
    })
    assistant_two_token = assistant_two.json()["access_token"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": "BAD"},
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assert resp.status_code == 422

    blind_one_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_one_token}"},
    )
    blind_two_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_two_token}"},
    )
    blind_one_code = blind_one_profile.json()["pairing_code"]
    blind_two_code = blind_two_profile.json()["pairing_code"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_one_code},
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "active"
    first_pairing_id = resp.json()["id"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_two_code},
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "active"

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_one_code},
        headers={"Authorization": f"Bearer {assistant_two_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "active"

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_one_code},
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assert resp.status_code == 200
    assert resp.json()["id"] == first_pairing_id

    blind_one_status = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {blind_one_token}"},
    )
    assistant_one_status = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assistant_two_status = await client.get(
        "/pairing/status",
        headers={"Authorization": f"Bearer {assistant_two_token}"},
    )

    assert blind_one_status.status_code == 200
    assert assistant_one_status.status_code == 200
    assert assistant_two_status.status_code == 200
    assert len([item for item in blind_one_status.json() if item["status"] == "active"]) == 2
    assert len([item for item in assistant_one_status.json() if item["status"] == "active"]) == 2
    assert len([item for item in assistant_two_status.json() if item["status"] == "active"]) == 1

    blind_one_me = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_one_token}"},
    )
    assistant_one_me = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {assistant_one_token}"},
    )
    assert blind_one_me.status_code == 200
    assert assistant_one_me.status_code == 200
    assert len(blind_one_me.json()["paired_users"]) == 2
    assert len(assistant_one_me.json()["paired_users"]) == 2


@pytest.mark.asyncio
async def test_assistant_unlink_preserves_other_active_connections(
    client: AsyncClient,
    db_session: AsyncSession,
):
    blind = await client.post("/auth/register", json={
        "email": "unlink-blind@example.com",
        "password": "Test123456",
        "full_name": "Unlink Blind",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]
    blind_headers = {"Authorization": f"Bearer {blind_token}"}

    assistant_one = await client.post("/auth/register", json={
        "email": "unlink-assistant-one@example.com",
        "password": "Test123456",
        "full_name": "Unlink Assistant One",
        "mode": "assistant",
    })
    assistant_one_token = assistant_one.json()["access_token"]
    assistant_one_headers = {"Authorization": f"Bearer {assistant_one_token}"}

    assistant_two = await client.post("/auth/register", json={
        "email": "unlink-assistant-two@example.com",
        "password": "Test123456",
        "full_name": "Unlink Assistant Two",
        "mode": "assistant",
    })
    assistant_two_token = assistant_two.json()["access_token"]
    assistant_two_headers = {"Authorization": f"Bearer {assistant_two_token}"}

    blind_profile = await client.get("/users/me", headers=blind_headers)
    blind_code = blind_profile.json()["pairing_code"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers=assistant_one_headers,
    )
    assert resp.status_code == 200

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers=assistant_two_headers,
    )
    assert resp.status_code == 200
    assistant_two_pairing_id = resp.json()["id"]

    resp = await client.delete("/pairing/unlink", headers=assistant_one_headers)
    assert resp.status_code == 200
    assert resp.json()["count"] == 1

    blind_status = await client.get("/pairing/status", headers=blind_headers)
    assert blind_status.status_code == 200
    active_pairings = [item for item in blind_status.json() if item["status"] == "active"]
    assert len(active_pairings) == 1
    assert active_pairings[0]["id"] == assistant_two_pairing_id

    result = await db_session.execute(
        select(User).where(User.email == "unlink-blind@example.com")
    )
    blind_user = result.scalar_one()
    connection_result = await db_session.execute(
        select(Connection).where(
            Connection.blind_user_id == blind_user.id,
            Connection.status == CONNECTION_STATUS_ACTIVE,
        )
    )
    active_connections = connection_result.scalars().all()
    assert len(active_connections) == 1
    assert str(active_connections[0].assistant_user_id) == active_pairings[0]["assistant_user_id"]


@pytest.mark.asyncio
async def test_assistance_session_creation_supports_multiple_active_pairings(
    client: AsyncClient,
):
    blind = await client.post("/auth/register", json={
        "email": "session-multipair-blind@example.com",
        "password": "Test123456",
        "full_name": "Session Multi Blind",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]
    blind_headers = {"Authorization": f"Bearer {blind_token}"}

    assistant_one = await client.post("/auth/register", json={
        "email": "session-multipair-assistant-one@example.com",
        "password": "Test123456",
        "full_name": "Session Multi Assistant One",
        "mode": "assistant",
    })
    assistant_two = await client.post("/auth/register", json={
        "email": "session-multipair-assistant-two@example.com",
        "password": "Test123456",
        "full_name": "Session Multi Assistant Two",
        "mode": "assistant",
    })

    blind_profile = await client.get("/users/me", headers=blind_headers)
    blind_code = blind_profile.json()["pairing_code"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers={"Authorization": f"Bearer {assistant_one.json()['access_token']}"},
    )
    assert resp.status_code == 200
    first_assistant_id = resp.json()["assistant_user_id"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers={"Authorization": f"Bearer {assistant_two.json()['access_token']}"},
    )
    assert resp.status_code == 200
    second_assistant_id = resp.json()["assistant_user_id"]

    resp = await client.post(
        "/assist/sessions",
        json={"session_type": "help"},
        headers=blind_headers,
    )
    assert resp.status_code == 201
    assert resp.json()["assistant_user_id"] in {first_assistant_id, second_assistant_id}


@pytest.mark.asyncio
async def test_pairing_code_generation_handles_reused_invite_codes(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    from app.services import pairing_identity

    blind = await client.post("/auth/register", json={
        "email": "reuse-code-blind@example.com",
        "password": "Test123456",
        "full_name": "Reuse Code Blind",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]

    assistant_one = await client.post("/auth/register", json={
        "email": "reuse-code-assistant-one@example.com",
        "password": "Test123456",
        "full_name": "Reuse Code Assistant One",
        "mode": "assistant",
    })
    assistant_two = await client.post("/auth/register", json={
        "email": "reuse-code-assistant-two@example.com",
        "password": "Test123456",
        "full_name": "Reuse Code Assistant Two",
        "mode": "assistant",
    })

    blind_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    blind_code = blind_profile.json()["pairing_code"]

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers={"Authorization": f"Bearer {assistant_one.json()['access_token']}"},
    )
    assert resp.status_code == 200

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers={"Authorization": f"Bearer {assistant_two.json()['access_token']}"},
    )
    assert resp.status_code == 200

    result = await db_session.execute(
        select(User).where(User.email == "reuse-code-blind@example.com")
    )
    blind_user = result.scalar_one()
    blind_user.pairing_code = None
    blind_user.pairing_code_expires_at = None
    await db_session.commit()

    generated_codes = iter([blind_code, blind_code, "654321"])
    monkeypatch.setattr(
        pairing_identity,
        "generate_pairing_code_candidate",
        lambda: next(generated_codes),
    )

    next_blind = await client.post("/auth/register", json={
        "email": "reuse-code-second-blind@example.com",
        "password": "Test123456",
        "full_name": "Reuse Code Second Blind",
        "mode": "blind",
    })
    assert next_blind.status_code == 201

    next_blind_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {next_blind.json()['access_token']}"},
    )
    assert next_blind_profile.status_code == 200
    assert next_blind_profile.json()["pairing_code"] == "654321"


@pytest.mark.asyncio
async def test_pairing_rejects_expired_code(
    client: AsyncClient,
    db_session: AsyncSession,
):
    blind = await client.post("/auth/register", json={
        "email": "expired-blind@example.com",
        "password": "Test123456",
        "full_name": "Expired Blind",
        "mode": "blind",
    })
    assistant = await client.post("/auth/register", json={
        "email": "expired-assistant@example.com",
        "password": "Test123456",
        "full_name": "Expired Assistant",
        "mode": "assistant",
    })

    blind_token = blind.json()["access_token"]
    assistant_token = assistant.json()["access_token"]
    blind_profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {blind_token}"},
    )
    blind_code = blind_profile.json()["pairing_code"]

    result = await db_session.execute(
        select(User).where(User.email == "expired-blind@example.com")
    )
    blind_user = result.scalar_one()
    blind_user.pairing_code_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db_session.commit()

    resp = await client.post(
        "/pairing/link",
        json={"pairing_code": blind_code},
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert resp.status_code == 410


@pytest.mark.asyncio
async def test_profile_clears_legacy_assistant_pairing_code(
    client: AsyncClient,
    db_session: AsyncSession,
):
    assistant = await client.post("/auth/register", json={
        "email": "legacy-assistant@example.com",
        "password": "Test123456",
        "full_name": "Legacy Assistant",
        "mode": "assistant",
    })
    assistant_token = assistant.json()["access_token"]

    result = await db_session.execute(
        select(User).where(User.email == "legacy-assistant@example.com")
    )
    assistant_user = result.scalar_one()
    assistant_user.pairing_code = "654321"
    await db_session.commit()

    profile = await client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {assistant_token}"},
    )
    assert profile.status_code == 200
    assert profile.json()["pairing_code"] is None


@pytest.mark.asyncio
async def test_sos_records_without_contacts_or_assistant(client: AsyncClient):
    reg = await client.post("/auth/register", json={
        "email": "sos-empty@example.com",
        "password": "Test123456",
        "full_name": "SOS Empty",
        "mode": "blind",
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    resp = await client.post(
        "/alerts/emergency",
        json={"latitude": 36.8, "longitude": 10.1, "risk_level": "HIGH"},
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "recorded"
    assert data["sent_to"] == []
    assert data["alert_id"]
    assert data["session_id"]

    resp = await client.get("/alerts", headers=headers)
    assert resp.status_code == 200
    alerts = resp.json()
    assert len(alerts) == 1
    assert alerts[0]["risk_level"] == "HIGH"


@pytest.mark.asyncio
async def test_sos_notifies_contacts_and_assistant(client: AsyncClient, monkeypatch):
    sent_emails = []
    sent_pushes = []
    broadcasts = []

    async def fake_email(**kwargs):
        sent_emails.append(kwargs["to_email"])

    async def fake_push(push_token, title, body, data=None):
        sent_pushes.append({"token": push_token, "title": title, "data": data})
        return True

    async def fake_broadcast(user_id, data):
        broadcasts.append({"user_id": user_id, "data": data})
        return 1

    monkeypatch.setattr("app.services.emergency_service.send_emergency_email", fake_email)
    monkeypatch.setattr("app.services.emergency_service.send_push_notification", fake_push)
    monkeypatch.setattr("app.api.websocket.broadcast_to_user", fake_broadcast)

    blind = await client.post("/auth/register", json={
        "email": "sos-blind@example.com",
        "password": "Test123456",
        "full_name": "SOS Blind",
        "mode": "blind",
    })
    blind_token = blind.json()["access_token"]
    blind_headers = {"Authorization": f"Bearer {blind_token}"}

    assistant = await client.post("/auth/register", json={
        "email": "sos-assistant@example.com",
        "password": "Test123456",
        "full_name": "SOS Assistant",
        "mode": "assistant",
    })
    assistant_token = assistant.json()["access_token"]
    assistant_headers = {"Authorization": f"Bearer {assistant_token}"}

    await client.post(
        "/push/register-token",
        json={"token": "ExponentPushToken[test]"},
        headers=assistant_headers,
    )
    await client.post(
        "/contacts",
        json={"name": "Trusted", "email": "trusted@example.com", "is_primary": True},
        headers=blind_headers,
    )
    invite = await client.post("/pairing/invite", headers=blind_headers)
    await client.post(
        "/pairing/accept",
        json={"invite_code": invite.json()["invite_code"]},
        headers=assistant_headers,
    )

    resp = await client.post(
        "/alerts/emergency",
        json={"latitude": 36.8, "longitude": 10.1, "accuracy": 8, "risk_level": "HIGH"},
        headers=blind_headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "sent"
    assert data["sent_to"] == ["trusted@example.com"]
    assert data["assistant_notified"] is True
    assert data["push_notified"] is True
    assert data["websocket_notified"] is True
    assert sent_emails == ["trusted@example.com"]
    assert sent_pushes
    assert any(item["data"]["type"] == "alert.created" for item in broadcasts)

    assistant_alerts = await client.get("/alerts", headers=assistant_headers)
    assert assistant_alerts.status_code == 200
    alert_id = assistant_alerts.json()[0]["id"]

    ack = await client.post(f"/alerts/{alert_id}/acknowledge", headers=assistant_headers)
    assert ack.status_code == 200
    assert ack.json()["status"] == "acknowledged"


@pytest.mark.asyncio
async def test_assistant_can_dismiss_resolved_alert(client: AsyncClient, db_session: AsyncSession, monkeypatch):
    broadcasts = []

    async def fake_broadcast(user_id, data, *, allow_queue=True):
        broadcasts.append({"user_id": user_id, "data": data, "allow_queue": allow_queue})
        return 1

    monkeypatch.setattr("app.api.websocket.broadcast_to_user", fake_broadcast)

    blind_headers, assistant_headers = await _register_paired_emergency_users(client, "dismiss")

    emergency = await client.post(
        "/alerts/emergency",
        json={"latitude": 36.8, "longitude": 10.1, "risk_level": "HIGH"},
        headers=blind_headers,
    )
    assert emergency.status_code == 200
    payload = emergency.json()
    session_id = payload["session_id"]
    alert_id = payload["alert_id"]

    accept = await client.post(f"/assist/sessions/{session_id}/accept", headers=assistant_headers)
    assert accept.status_code == 200
    end = await client.post(f"/assist/sessions/{session_id}/end", headers=assistant_headers)
    assert end.status_code == 200

    dismiss = await client.patch(f"/alerts/{alert_id}/dismiss", headers=assistant_headers)
    assert dismiss.status_code == 200
    dismiss_body = dismiss.json()
    assert dismiss_body["alert_id"] == alert_id
    assert dismiss_body["status"] == "dismissed"
    assert dismiss_body["dismissed_at"]

    alerts = await client.get("/alerts", headers=assistant_headers)
    assert alerts.status_code == 200
    assert alerts.json() == []

    result = await db_session.execute(select(EmergencyAlert).where(EmergencyAlert.id == UUID(alert_id)))
    alert = result.scalar_one()
    assert alert.dismissed_at is not None
    assert any(
        item["data"]["type"] == "alert.dismissed" and item["data"]["alert_id"] == alert_id
        for item in broadcasts
    )


@pytest.mark.asyncio
async def test_assistant_can_clear_historical_emergency_call(client: AsyncClient, db_session: AsyncSession, monkeypatch):
    broadcasts = []

    async def fake_broadcast(user_id, data, *, allow_queue=True):
        broadcasts.append({"user_id": user_id, "data": data, "allow_queue": allow_queue})
        return 1

    monkeypatch.setattr("app.api.websocket.broadcast_to_user", fake_broadcast)

    blind_headers, assistant_headers = await _register_paired_emergency_users(client, "clear")

    emergency = await client.post(
        "/alerts/emergency",
        json={"latitude": 36.8, "longitude": 10.1, "risk_level": "HIGH"},
        headers=blind_headers,
    )
    assert emergency.status_code == 200
    payload = emergency.json()
    session_id = payload["session_id"]
    alert_id = payload["alert_id"]

    accept = await client.post(f"/assist/sessions/{session_id}/accept", headers=assistant_headers)
    assert accept.status_code == 200
    end = await client.post(f"/assist/sessions/{session_id}/end", headers=assistant_headers)
    assert end.status_code == 200

    clear = await client.patch(f"/assist/sessions/{session_id}/clear", headers=assistant_headers)
    assert clear.status_code == 200
    clear_body = clear.json()
    assert clear_body["call_id"] == session_id
    assert clear_body["status"] == "cleared"
    assert alert_id in clear_body["alert_ids"]

    sessions = await client.get("/assist/sessions", headers=assistant_headers)
    assert sessions.status_code == 200
    assert sessions.json() == []

    alerts = await client.get("/alerts", headers=assistant_headers)
    assert alerts.status_code == 200
    assert alerts.json() == []

    result = await db_session.execute(select(AssistanceSession).where(AssistanceSession.id == UUID(session_id)))
    session = result.scalar_one()
    assert session.cleared_at is not None
    assert any(
        item["data"]["type"] == "emergency.cleared" and item["data"]["call_id"] == session_id
        for item in broadcasts
    )


@pytest.mark.asyncio
async def test_assistant_cannot_clear_live_emergency_or_dismiss_live_alert(client: AsyncClient):
    blind_headers, assistant_headers = await _register_paired_emergency_users(client, "live-guard")

    emergency = await client.post(
        "/alerts/emergency",
        json={"latitude": 36.8, "longitude": 10.1, "risk_level": "HIGH"},
        headers=blind_headers,
    )
    assert emergency.status_code == 200
    payload = emergency.json()
    session_id = payload["session_id"]
    alert_id = payload["alert_id"]

    clear = await client.patch(f"/assist/sessions/{session_id}/clear", headers=assistant_headers)
    assert clear.status_code == 409

    dismiss = await client.patch(f"/alerts/{alert_id}/dismiss", headers=assistant_headers)
    assert dismiss.status_code == 409
