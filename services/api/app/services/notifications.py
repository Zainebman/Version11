import logging
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.models import AssistanceSession, Notification, User
from app.services.session_views import build_session_response

logger = logging.getLogger(__name__)
settings = get_settings()


async def send_push_notification(push_token: str, title: str, body: str, data: dict | None = None) -> bool:
    """Send push notification via Expo Push API."""
    if not push_token:
        return False

    payload = {
        "to": push_token,
        "title": title,
        "body": body,
        "sound": "default",
        "priority": "high",
    }
    if data:
        payload["data"] = data

    try:
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                settings.EXPO_PUSH_URL,
                json=payload,
                headers={"Content-Type": "application/json"},
                timeout=10,
            )
            resp.raise_for_status()
            return True
    except Exception as exc:
        logger.error("Push notification failed: %s", exc)
        return False


async def notify_assistant(db: AsyncSession, assistant_id: UUID, session: AssistanceSession) -> None:
    """Send push notification + create notification record for an assistant."""
    result = await db.execute(select(User).where(User.id == assistant_id))
    assistant = result.scalar_one_or_none()
    if not assistant:
        return

    blind_result = await db.execute(select(User).where(User.id == session.blind_user_id))
    blind_user = blind_result.scalar_one_or_none()
    blind_name = blind_user.full_name if blind_user else "User"

    title_map = {
        "help": f"{blind_name} needs help",
        "emergency": f"Emergency from {blind_name}",
    }
    body_map = {
        "help": "Tap to open the assistance session in VisionAssist.",
        "emergency": "Immediate assistance is requested in VisionAssist.",
    }

    title = title_map.get(session.session_type, title_map["help"])
    body = body_map.get(session.session_type, body_map["help"])

    notif = Notification(
        user_id=assistant_id,
        notification_type="push",
        title=title,
        body=body,
        sent=False,
    )
    db.add(notif)
    await db.flush()

    if assistant.push_token:
        sent = await send_push_notification(
            assistant.push_token,
            title,
            body,
            data={
                "session_id": str(session.id),
                "type": "session.created",
                "session_type": session.session_type,
            },
        )
        if sent:
            notif.sent = True
            await db.flush()

    try:
        from app.api.websocket import broadcast_to_user

        payload = build_session_response(session).model_dump(mode="json")
        await broadcast_to_user(str(assistant_id), {
            "type": "assistance_request",
            "session": payload,
        })
        await broadcast_to_user(str(assistant_id), {
            "type": "session.created",
            "session": payload,
        })
    except Exception as exc:
        logger.error("WebSocket broadcast failed: %s", exc)
