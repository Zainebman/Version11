import asyncio
import base64
import logging
import sys
import time
import traceback
import uuid
from datetime import datetime, timedelta, timezone
from io import BytesIO

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user_id
from app.core.storage import (
    MediaStorageError,
    StorageService,
    get_media_access_details,
    get_storage_service_dependency,
    resolve_local_media_path,
    upload_file,
)
from app.models.models import (
    MEDIA_PROCESSING_STATUS_PENDING_AI,
    MediaAsset,
)
from app.schemas.schemas import (
    AIErrorResponse,
    AIMeta,
    EmergencyAlertRequest,
    ExpiryResponse,
    ExpiryResult,
    HazardItem,
    HazardResponse,
    HazardResult,
    IntentResponse,
    IntentResult,
    OCRResponse,
    OCRResult,
    SceneResponse,
    SceneResult,
    TranscribeResponse,
    TranscribeResult,
    VoiceAssistantResponse,
    VoiceAssistantResult,
    VoiceAssistantUploadResponse,
    VoiceAssistantUploadResult,
)
from app.services.ai_intent import intent_service
from app.services.ai_voice_assistant import (
    MIN_TRANSCRIBABLE_AUDIO_BYTES,
    VoiceAssistantConfigurationError,
    VoiceAssistantServiceError,
    get_voice_assistant_config_status,
    voice_assistant_service,
)
from app.services.emergency_service import get_emergency_user, trigger_emergency
from app.services.openai_voice_chat import (
    VoiceChatConfigurationError,
    VoiceChatServiceError,
    parse_voice_chat_history_json,
    process_voice_assistant_audio,
)

router = APIRouter(tags=["ai"])
logger = logging.getLogger(__name__)


def _safe_console_log(message: str) -> None:
    encoding = getattr(sys.stdout, "encoding", None) or "utf-8"
    safe_message = message.encode(encoding, errors="replace").decode(encoding, errors="replace")
    print(safe_message, flush=True)


MAX_IMAGE_SIZE = 10 * 1024 * 1024  # 10MB
MAX_AUDIO_SIZE = 25 * 1024 * 1024  # 25MB
VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS = 90
VOICE_ASSISTANT_TTS_TIMEOUT_SECONDS = 45
CONTENT_TYPE_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/m4a": "m4a",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
}


def _voice_debug(message: str, icon: str = "ℹ️", **context) -> None:
    details: list[str] = []
    for key, value in context.items():
        if value is None:
            continue
        if isinstance(value, str):
            compact = " ".join(value.split())
            if len(compact) > 180:
                compact = f"{compact[:177].rstrip()}..."
            rendered = compact
        elif isinstance(value, (bytes, bytearray)):
            rendered = f"<{len(value)} bytes>"
        else:
            rendered = str(value)
        details.append(f"{key}={rendered!r}")

    line = f"{icon} [voice-endpoint] {message}"
    if details:
        line = f"{line} | {' '.join(details)}"

    _safe_console_log(line)
    logger.info(line)


def _build_inline_audio_base64(audio_bytes: bytes, *, max_bytes: int) -> str | None:
    if not audio_bytes or max_bytes <= 0 or len(audio_bytes) > max_bytes:
        return None
    return base64.b64encode(audio_bytes).decode("ascii")


def _build_media_uploads_url(file_key: str) -> str:
    normalized = (file_key or "").strip().replace("\\", "/").lstrip("/")
    if not normalized:
        return ""
    return f"/media_uploads/{normalized}"


def _resolve_media_response_url(request: Request, value: str) -> str:
    trimmed = (value or "").strip()
    if not trimmed:
        return ""
    if trimmed.lower().startswith(("http://", "https://")):
        return trimmed
    if not trimmed.startswith("/"):
        trimmed = f"/{trimmed}"
    return f"{str(request.base_url).rstrip('/')}{trimmed}"


def _ai_error(error_code: str, message: str, status: int = 500, details: dict | None = None):
    trace_id = str(uuid.uuid4())
    return JSONResponse(
        status_code=status,
        content=AIErrorResponse(
            ok=False,
            error_code=error_code,
            message=message,
            details=details,
            trace_id=trace_id,
        ).model_dump(),
    )


def _voice_storage_error(
    *,
    stage: str,
    message: str,
    exc: Exception,
    extra_details: dict | None = None,
):
    details = {
        "stage": stage,
        "exception_type": exc.__class__.__name__,
        "reason": str(exc),
    }
    if isinstance(exc, MediaStorageError):
        details.update(exc.details)
    if extra_details:
        details.update(extra_details)

    return _ai_error("VOICE_STORAGE_FAILED", message, 503, details=details)


def _voice_precondition_error(exc: VoiceAssistantConfigurationError):
    return _ai_error(
        "VOICE_ASSISTANT_DISABLED",
        exc.public_message,
        412,
        details=exc.details,
    )


async def _commit_db_work(db: AsyncSession, *, stage: str) -> None:
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        logger.exception("AI database commit failed. stage=%s", stage)
        raise


async def _trigger_voice_emergency_alert(
    db: AsyncSession,
    *,
    user_id: str,
    transcript_text: str,
    language: str,
) -> dict[str, bool]:
    del language  # The spoken follow-up is generated separately after the trigger outcome is known.
    emergency_message = (transcript_text or "").strip()[:500] or None

    try:
        user = await get_emergency_user(db, uuid.UUID(user_id))
        _, session, dispatch, already_open = await trigger_emergency(
            db,
            user=user,
            body=EmergencyAlertRequest(
                alert_type="emergency",
                risk_level="HIGH",
                message=emergency_message,
                trigger_source="voice",
            ),
        )
        await _commit_db_work(db, stage="voice_assistant_emergency_alert")
        logger.warning(
            "Voice assistant triggered emergency alert. user_id=%s session_id=%s already_open=%s delivery_state=%s",
            user_id,
            getattr(session, "id", None),
            already_open,
            getattr(dispatch, "assistant_delivery_state", "unknown"),
        )
        return {
            "already_open": bool(already_open),
            "trigger_failed": False,
        }
    except HTTPException as exc:
        await db.rollback()
        logger.warning(
            "Voice assistant detected emergency but could not trigger the protocol. user_id=%s status=%s detail=%s",
            user_id,
            exc.status_code,
            exc.detail,
        )
        return {
            "already_open": False,
            "trigger_failed": True,
        }
    except Exception:
        await db.rollback()
        logger.exception(
            "Voice assistant emergency alert trigger failed unexpectedly. user_id=%s",
            user_id,
        )
        return {
            "already_open": False,
            "trigger_failed": True,
        }


def _load_image(file_bytes: bytes):
    try:
        from PIL import Image

        img = Image.open(BytesIO(file_bytes))
        img.verify()
        img = Image.open(BytesIO(file_bytes))  # reopen after verify
        return img.convert("RGB")
    except ImportError:
        raise HTTPException(status_code=501, detail="PIL/Pillow not installed - AI features unavailable")
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid image file")


async def _save_media(
    db: AsyncSession,
    user_id: str,
    file_bytes: bytes,
    media_type: str,
    content_type: str,
    *,
    file_key: str | None = None,
    processing_status: str = "skipped",
    storage_service: StorageService | None = None,
) -> MediaAsset:
    settings = get_settings()
    ext = CONTENT_TYPE_EXTENSIONS.get(content_type.lower()) if content_type else None
    if not ext:
        ext = "jpg" if media_type == "image" else "wav"

    s3_key = file_key or f"ai/{media_type}/{uuid.uuid4()}.{ext}"
    if storage_service is None:
        upload_file(file_bytes, s3_key, content_type=content_type)
    else:
        storage_service.store_bytes(file_bytes, s3_key, content_type=content_type)

    media = MediaAsset(
        user_id=uuid.UUID(user_id),
        s3_key=s3_key,
        media_type=media_type,
        content_type=content_type,
        file_size=len(file_bytes),
        processing_status=processing_status,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=settings.MEDIA_TTL_HOURS),
    )
    db.add(media)
    await db.flush()
    return media


def _build_voice_upload_message(*, storage: str, voice_enabled: bool) -> str:
    if not voice_enabled:
        if storage == "local":
            return "Audio saved locally for later review."
        return "Audio saved for later review."

    if storage == "local":
        return "Audio saved locally for later processing."
    return "Audio saved for later processing."


def _voice_upload_response(
    *,
    media: MediaAsset,
    media_access: dict,
    voice_enabled: bool,
    elapsed_ms: int,
) -> VoiceAssistantUploadResponse:
    storage = str(media_access.get("storage") or "local")
    return VoiceAssistantUploadResponse(
        ok=True,
        status="saved_locally" if storage == "local" else "saved",
        ai_processed=False,
        message=_build_voice_upload_message(storage=storage, voice_enabled=voice_enabled),
        result=VoiceAssistantUploadResult(
            media_asset_id=media.id,
            media_url=str(media_access["url"]),
            storage=storage,
            file_key=media.s3_key,
            content_type=media.content_type,
            file_size=media.file_size or 0,
            processing_status=media.processing_status,
            created_at=media.created_at,
        ),
        meta=AIMeta(processing_ms=elapsed_ms),
    )


@router.post("/ai/voice-assistant/chat")
async def voice_chat_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="en"),
    history: str = Form(default="[]"),
    current_user_id: str = Depends(get_current_user_id),
):
    del current_user_id

    file_bytes = await file.read()
    if len(file_bytes) < MIN_TRANSCRIBABLE_AUDIO_BYTES:
        return _ai_error("EMPTY_AUDIO", "File empty or too short to process", 400)
    if len(file_bytes) > MAX_AUDIO_SIZE:
        return _ai_error("INVALID_AUDIO", "Audio too large (max 25MB)", 413)

    try:
        parsed_history = parse_voice_chat_history_json(history)
    except ValueError as exc:
        return _ai_error("INVALID_HISTORY", str(exc), 400)

    input_content_type = file.content_type or "audio/mp4"

    try:
        result = await asyncio.wait_for(
            process_voice_assistant_audio(
                file_bytes,
                filename=file.filename,
                content_type=input_content_type,
                language=language,
                history=parsed_history,
            ),
            timeout=VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS,
        )
    except VoiceChatConfigurationError as exc:
        return _ai_error("VOICE_CHAT_DISABLED", exc.public_message, 412, details=exc.details)
    except TimeoutError:
        return _ai_error(
            "VOICE_CHAT_TIMEOUT",
            "Voice chat processing timed out.",
            504,
            details={
                "stage": "processing",
                "timeout_seconds": VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS,
                "filename": file.filename,
                "content_type": input_content_type,
            },
        )
    except ValueError as exc:
        return _ai_error("INVALID_AUDIO", str(exc), 400)
    except VoiceChatServiceError as exc:
        return _ai_error(
            f"VOICE_{exc.stage.upper()}_FAILED",
            exc.public_message,
            exc.status_code,
            details=exc.details,
        )
    except Exception as exc:
        logger.exception("Voice chat processing failed unexpectedly.")
        return _ai_error(
            "VOICE_CHAT_FAILED",
            "Voice chat processing failed unexpectedly.",
            500,
            details={
                "stage": "processing",
                "exception_type": exc.__class__.__name__,
                "reason": str(exc),
            },
        )

    return result


@router.post("/ai/ocr", response_model=OCRResponse)
async def ocr_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    file_bytes = await file.read()
    if len(file_bytes) > MAX_IMAGE_SIZE:
        return _ai_error("INVALID_IMAGE", "Image too large (max 10MB)", 413)

    await _save_media(db, user_id, file_bytes, "image", file.content_type or "image/jpeg")
    image = _load_image(file_bytes)

    t0 = time.monotonic()
    from app.services.ai_ocr import ocr_service

    raw = await ocr_service.read_text(image, language)
    elapsed = int((time.monotonic() - t0) * 1000)

    return OCRResponse(
        ok=True,
        language=language,
        confidence=raw.get("confidence", 0.0),
        result=OCRResult(
            full_text=raw.get("text", ""),
            blocks=raw.get("blocks", []),
        ),
        meta=AIMeta(processing_ms=elapsed),
    )


@router.post("/ai/scene", response_model=SceneResponse)
async def scene_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    file_bytes = await file.read()
    if len(file_bytes) > MAX_IMAGE_SIZE:
        return _ai_error("INVALID_IMAGE", "Image too large (max 10MB)", 413)

    await _save_media(db, user_id, file_bytes, "image", file.content_type or "image/jpeg")
    image = _load_image(file_bytes)

    t0 = time.monotonic()
    from app.services.ai_scene import scene_service

    raw = await scene_service.analyze_scene(image, language)
    elapsed = int((time.monotonic() - t0) * 1000)

    objects = raw.get("objects", [])
    avg_conf = sum(obj.get("confidence", 0) for obj in objects) / max(len(objects), 1)

    return SceneResponse(
        ok=True,
        language=language,
        confidence=round(avg_conf, 3),
        result=SceneResult(
            objects=objects,
            colors=raw.get("colors", []),
            summary_text=raw.get("caption", ""),
        ),
        meta=AIMeta(processing_ms=elapsed),
    )


@router.post("/ai/expiry", response_model=ExpiryResponse)
async def expiry_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    file_bytes = await file.read()
    if len(file_bytes) > MAX_IMAGE_SIZE:
        return _ai_error("INVALID_IMAGE", "Image too large (max 10MB)", 413)

    await _save_media(db, user_id, file_bytes, "image", file.content_type or "image/jpeg")
    image = _load_image(file_bytes)

    t0 = time.monotonic()
    from app.services.ai_expiry import expiry_service

    raw = await expiry_service.detect_expiry(image, language)
    elapsed = int((time.monotonic() - t0) * 1000)

    return ExpiryResponse(
        ok=True,
        language=language,
        confidence=raw.get("confidence", 0.0),
        result=ExpiryResult(
            expiry_date_iso=raw.get("best_guess"),
            is_expired=raw.get("is_expired"),
            days_remaining=raw.get("days_remaining"),
            all_dates=raw.get("dates", []),
            retry_hint=raw.get("retry_hint"),
        ),
        meta=AIMeta(processing_ms=elapsed),
    )


@router.post("/ai/hazard", response_model=HazardResponse)
async def hazard_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    file_bytes = await file.read()
    if len(file_bytes) > MAX_IMAGE_SIZE:
        return _ai_error("INVALID_IMAGE", "Image too large (max 10MB)", 413)

    await _save_media(db, user_id, file_bytes, "image", file.content_type or "image/jpeg")
    image = _load_image(file_bytes)

    t0 = time.monotonic()
    from app.services.ai_hazard import hazard_service

    raw = await hazard_service.detect_hazards(image, language)
    elapsed = int((time.monotonic() - t0) * 1000)

    hazards_list = [
        HazardItem(type=item.get("type", ""), confidence=item.get("confidence", 0.0))
        for item in raw.get("hazards", [])
    ]
    max_conf = max((item.confidence for item in hazards_list), default=0.0)

    return HazardResponse(
        ok=True,
        language=language,
        confidence=round(max_conf, 3),
        result=HazardResult(
            hazards=hazards_list,
            severity=raw.get("severity", "LOW").upper(),
            advice_text=raw.get("advice_text", ""),
        ),
        meta=AIMeta(processing_ms=elapsed),
    )


@router.post("/stt/transcribe", response_model=TranscribeResponse)
async def transcribe_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    file_bytes = await file.read()
    input_content_type = file.content_type or "audio/wav"
    if len(file_bytes) < MIN_TRANSCRIBABLE_AUDIO_BYTES:
        return _ai_error(
            "EMPTY_AUDIO",
            "File empty or too short to transcribe",
            400,
            details={
                "bytes_received": len(file_bytes),
                "minimum_bytes": MIN_TRANSCRIBABLE_AUDIO_BYTES,
                "filename": file.filename,
                "content_type": input_content_type,
            },
        )
    if len(file_bytes) > MAX_AUDIO_SIZE:
        return _ai_error("INVALID_AUDIO", "Audio too large (max 25MB)", 413)

    await _save_media(db, user_id, file_bytes, "audio", input_content_type)

    t0 = time.monotonic()
    from app.services.ai_stt import stt_service

    raw = await stt_service.transcribe_audio(
        file_bytes,
        language,
        filename=file.filename,
        content_type=input_content_type,
    )
    elapsed = int((time.monotonic() - t0) * 1000)

    return TranscribeResponse(
        ok=True,
        language=language,
        confidence=raw.get("confidence", 0.0),
        result=TranscribeResult(text=raw.get("text", "")),
        meta=AIMeta(processing_ms=elapsed),
    )


@router.post("/ai/voice-assistant", response_model=VoiceAssistantResponse)
async def voice_assistant_endpoint(
    request: Request,
    file: UploadFile = File(...),
    language: str = Form(default="ar"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    file_bytes = await file.read()
    _voice_debug(
        "Voice request received from client",
        icon="📥",
        bytes_received=len(file_bytes),
        filename=file.filename,
        content_type=file.content_type,
        language=language,
        user_id=user_id,
    )
    if len(file_bytes) < MIN_TRANSCRIBABLE_AUDIO_BYTES:
        _voice_debug(
            "Voice request rejected because audio is too short",
            icon="❌",
            bytes_received=len(file_bytes),
            minimum_bytes=MIN_TRANSCRIBABLE_AUDIO_BYTES,
            filename=file.filename,
        )
        return _ai_error(
            "EMPTY_AUDIO",
            "File empty or too short to transcribe",
            400,
            details={
                "bytes_received": len(file_bytes),
                "minimum_bytes": MIN_TRANSCRIBABLE_AUDIO_BYTES,
                "filename": file.filename,
                "content_type": file.content_type,
            },
        )
    if len(file_bytes) > MAX_AUDIO_SIZE:
        _voice_debug(
            "Voice request rejected because audio is too large",
            icon="❌",
            bytes_received=len(file_bytes),
            max_bytes=MAX_AUDIO_SIZE,
            filename=file.filename,
        )
        return _ai_error("INVALID_AUDIO", "Audio too large (max 25MB)", 413)

    input_content_type = file.content_type or "audio/wav"
    try:
        voice_assistant_service.assert_configured()
    except VoiceAssistantConfigurationError as exc:
        _voice_debug(
            "Voice assistant is not configured",
            icon="❌",
            details=exc.details,
        )
        logger.warning("Voice assistant request rejected: service disabled. details=%s", exc.details)
        return _voice_precondition_error(exc)

    try:
        input_audio_asset = await _save_media(db, user_id, file_bytes, "audio", input_content_type)
        _voice_debug(
            "Uploaded voice file persisted",
            icon="✅",
            storage_key=input_audio_asset.s3_key,
            content_type=input_content_type,
            bytes_received=len(file_bytes),
        )
    except MediaStorageError as exc:
        _voice_debug(
            "Failed to store uploaded voice file",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
            filename=file.filename,
        )
        traceback.print_exc()
        logger.exception(
            "Voice assistant input storage failed. filename=%s content_type=%s bytes=%s",
            file.filename,
            input_content_type,
            len(file_bytes),
        )
        return _voice_storage_error(
            stage="input_storage",
            message="Failed to store uploaded audio before processing.",
            exc=exc,
            extra_details={
                "filename": file.filename,
                "content_type": input_content_type,
                "bytes_received": len(file_bytes),
            },
        )
    except Exception as exc:
        _voice_debug(
            "Unexpected failure while storing uploaded voice file",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
            filename=file.filename,
        )
        traceback.print_exc()
        logger.exception(
            "Voice assistant input storage failed. filename=%s content_type=%s bytes=%s",
            file.filename,
            input_content_type,
            len(file_bytes),
        )
        return _voice_storage_error(
            stage="input_storage",
            message="Failed to store uploaded audio before processing.",
            exc=exc,
            extra_details={
                "filename": file.filename,
                "content_type": input_content_type,
                "bytes_received": len(file_bytes),
            },
        )

    try:
        # Release SQLite's write lock before the slow transcription and model calls start.
        await _commit_db_work(db, stage="voice_assistant_input_saved")
    except Exception as exc:
        _voice_debug(
            "Failed to finalize uploaded voice file before processing",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
            filename=file.filename,
        )
        return _voice_storage_error(
            stage="input_storage_commit",
            message="Failed to finalize uploaded audio before processing.",
            exc=exc,
            extra_details={
                "filename": file.filename,
                "content_type": input_content_type,
                "bytes_received": len(file_bytes),
            },
        )

    t0 = time.monotonic()
    input_audio_access = get_media_access_details(input_audio_asset.s3_key)
    audio_source = (
        resolve_local_media_path(input_audio_asset.s3_key, require_exists=True)
        if input_audio_access.get("storage") == "local"
        else None
    ) or input_audio_access.get("local_path") or file_bytes
    try:
        _voice_debug(
            "Starting voice pipeline processing",
            icon="🎙️",
            storage=input_audio_access.get("storage"),
            audio_source_type="bytes" if isinstance(audio_source, (bytes, bytearray)) else "path",
            filename=file.filename,
            language=language,
        )
        result = await asyncio.wait_for(
            voice_assistant_service.process_audio(
                audio_source,
                filename=file.filename,
                content_type=input_content_type,
                language=language,
            ),
            timeout=VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS,
        )
        _voice_debug(
            "Voice pipeline processing completed",
            icon="✅",
            transcript=result.transcript_text,
            reply=result.reply_text,
            detected_language=result.language,
            confidence=result.confidence,
            emergency_detected=result.emergency_detected,
        )
    except VoiceAssistantConfigurationError as exc:
        _voice_debug(
            "Voice assistant became unavailable during processing",
            icon="❌",
            details=exc.details,
        )
        logger.warning("Voice assistant service became disabled during processing. details=%s", exc.details)
        return _voice_precondition_error(exc)
    except TimeoutError:
        _voice_debug(
            "Voice assistant processing timed out",
            icon="❌",
            timeout_seconds=VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS,
            filename=file.filename,
            language=language,
        )
        return _ai_error(
            "VOICE_ASSISTANT_TIMEOUT",
            "Voice assistant processing timed out.",
            504,
            details={
                "stage": "processing",
                "timeout_seconds": VOICE_ASSISTANT_REQUEST_TIMEOUT_SECONDS,
                "filename": file.filename,
                "content_type": input_content_type,
            },
        )
    except ValueError as exc:
        _voice_debug(
            "Voice assistant rejected invalid audio",
            icon="❌",
            reason=str(exc),
            filename=file.filename,
        )
        return _ai_error("INVALID_AUDIO", str(exc), 400)
    except VoiceAssistantServiceError as exc:
        _voice_debug(
            "Voice assistant service error",
            icon="❌",
            stage=exc.stage,
            reason=exc.public_message,
            details=exc.details,
        )
        return _ai_error(
            f"VOICE_{exc.stage.upper()}_FAILED",
            exc.public_message,
            exc.status_code,
            details=exc.details,
        )
    except Exception as exc:
        _voice_debug(
            "Unexpected voice assistant processing failure",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
        )
        traceback.print_exc()
        logger.exception("Voice assistant processing failed unexpectedly.")
        return _ai_error(
            "VOICE_ASSISTANT_FAILED",
            "Voice assistant processing failed unexpectedly.",
            500,
            details={
                "stage": "processing",
                "exception_type": exc.__class__.__name__,
                "reason": str(exc),
            },
        )

    elapsed = int((time.monotonic() - t0) * 1000)
    audio_url = ""
    audio_base64 = None
    audio_mime_type = result.audio_content_type or ""

    if result.emergency_detected:
        emergency_status = await _trigger_voice_emergency_alert(
            db,
            user_id=user_id,
            transcript_text=result.transcript_text,
            language=result.language,
        )
        result.reply_text = await voice_assistant_service.generate_emergency_reply(
            result.transcript_text,
            language=result.language,
            already_open=emergency_status["already_open"],
            trigger_failed=emergency_status["trigger_failed"],
        )
        try:
            _voice_debug(
                "Emergency response text ready; starting TTS",
                icon="🚨",
                reply=result.reply_text,
            )
            result.audio_bytes, result.audio_content_type = await asyncio.wait_for(
                voice_assistant_service.synthesize_speech(result.reply_text),
                timeout=VOICE_ASSISTANT_TTS_TIMEOUT_SECONDS,
            )
            audio_mime_type = result.audio_content_type or ""
            _voice_debug(
                "Emergency TTS completed",
                icon="✅",
                bytes_generated=len(result.audio_bytes),
                mime_type=audio_mime_type,
            )
        except TimeoutError:
            _voice_debug(
                "Emergency TTS timed out; returning text-only response",
                icon="❌",
                timeout_seconds=VOICE_ASSISTANT_TTS_TIMEOUT_SECONDS,
            )
            result.audio_bytes = b""
            result.audio_content_type = ""
            audio_mime_type = ""
        except VoiceAssistantServiceError as exc:
            if exc.stage != "tts":
                _voice_debug(
                    "Emergency pipeline failed outside of TTS",
                    icon="❌",
                    stage=exc.stage,
                    reason=exc.public_message,
                    details=exc.details,
                )
                return _ai_error(
                    f"VOICE_{exc.stage.upper()}_FAILED",
                    exc.public_message,
                    exc.status_code,
                    details=exc.details,
                )

            logger.warning(
                "Voice assistant emergency TTS failed; returning text-only response. details=%s",
                exc.details,
            )
            _voice_debug(
                "Emergency TTS failed; returning text-only response",
                icon="⚠️",
                reason=exc.public_message,
                details=exc.details,
            )
            result.audio_bytes = b""
            result.audio_content_type = ""
            audio_mime_type = ""

    if result.audio_bytes:
        try:
            output_audio_asset = await _save_media(
                db,
                user_id,
                result.audio_bytes,
                "audio",
                result.audio_content_type,
            )
            _voice_debug(
                "Synthesized reply audio persisted",
                icon="✅",
                storage_key=output_audio_asset.s3_key,
                bytes_generated=len(result.audio_bytes),
                mime_type=result.audio_content_type,
            )
        except MediaStorageError as exc:
            _voice_debug(
                "Failed to persist synthesized reply audio",
                icon="❌",
                exception_type=exc.__class__.__name__,
                reason=str(exc),
                mime_type=result.audio_content_type,
            )
            traceback.print_exc()
            logger.exception(
                "Voice assistant output storage failed. content_type=%s bytes=%s",
                result.audio_content_type,
                len(result.audio_bytes),
            )
            return _voice_storage_error(
                stage="output_storage",
                message="Failed to store synthesized audio response.",
                exc=exc,
                extra_details={
                    "content_type": result.audio_content_type,
                    "bytes_generated": len(result.audio_bytes),
                },
            )
        except Exception as exc:
            _voice_debug(
                "Unexpected failure while persisting synthesized reply audio",
                icon="❌",
                exception_type=exc.__class__.__name__,
                reason=str(exc),
                mime_type=result.audio_content_type,
            )
            traceback.print_exc()
            logger.exception(
                "Voice assistant output storage failed. content_type=%s bytes=%s",
                result.audio_content_type,
                len(result.audio_bytes),
            )
            return _voice_storage_error(
                stage="output_storage",
                message="Failed to store synthesized audio response.",
                exc=exc,
                extra_details={
                    "content_type": result.audio_content_type,
                    "bytes_generated": len(result.audio_bytes),
                },
            )

        try:
            await _commit_db_work(db, stage="voice_assistant_output_saved")
        except Exception as exc:
            return _voice_storage_error(
                stage="output_storage_commit",
                message="Failed to finalize synthesized audio response.",
                exc=exc,
                extra_details={
                    "content_type": result.audio_content_type,
                    "bytes_generated": len(result.audio_bytes),
                },
            )

        audio_access = get_media_access_details(output_audio_asset.s3_key)
        audio_url = _resolve_media_response_url(request, str(audio_access["url"]))
        audio_base64 = _build_inline_audio_base64(
            result.audio_bytes,
            max_bytes=settings.VOICE_ASSISTANT_INLINE_AUDIO_MAX_BYTES,
        )
    else:
        _voice_debug(
            "No audio bytes generated; returning text-only reply",
            icon="⚠️",
            reply=result.reply_text,
            language=result.language,
        )
        logger.warning(
            "Voice assistant synthesized no audio; returning text-only response. filename=%s language=%s",
            file.filename,
            language,
        )

    response_payload = VoiceAssistantResponse(
        ok=True,
        language=result.language,
        confidence=result.confidence,
        result=VoiceAssistantResult(
            transcript_text=result.transcript_text,
            reply_text=result.reply_text,
            audio_url=audio_url,
            audio_base64=audio_base64,
            mime_type=audio_mime_type,
        ),
        meta=AIMeta(processing_ms=elapsed),
    )
    _voice_debug(
        "Sending final voice response to Expo",
        icon="📤",
        transcript=response_payload.result.transcript_text,
        reply=response_payload.result.reply_text,
        audio_url=response_payload.result.audio_url,
        inline_audio=bool(response_payload.result.audio_base64),
        mime_type=response_payload.result.mime_type,
        processing_ms=elapsed,
    )
    return response_payload


@router.post("/voice-assistant/upload", response_model=VoiceAssistantUploadResponse, include_in_schema=False)
@router.post("/ai/voice-assistant/upload", response_model=VoiceAssistantUploadResponse)
async def voice_assistant_upload_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="ar"),
    user_id: str = Depends(get_current_user_id),
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage_service_dependency),
):
    del language  # Reserved for future queued processing.

    file_bytes = await file.read()
    _voice_debug(
        "Upload-only voice request received from client",
        icon="📥",
        bytes_received=len(file_bytes),
        filename=file.filename,
        content_type=file.content_type,
        user_id=user_id,
    )
    if len(file_bytes) < MIN_TRANSCRIBABLE_AUDIO_BYTES:
        _voice_debug(
            "Upload-only voice request rejected because audio is too short",
            icon="❌",
            bytes_received=len(file_bytes),
            minimum_bytes=MIN_TRANSCRIBABLE_AUDIO_BYTES,
            filename=file.filename,
        )
        return _ai_error(
            "EMPTY_AUDIO",
            "File empty or too short to upload",
            400,
            details={
                "bytes_received": len(file_bytes),
                "minimum_bytes": MIN_TRANSCRIBABLE_AUDIO_BYTES,
                "filename": file.filename,
                "content_type": file.content_type,
            },
        )
    if len(file_bytes) > MAX_AUDIO_SIZE:
        _voice_debug(
            "Upload-only voice request rejected because audio is too large",
            icon="❌",
            bytes_received=len(file_bytes),
            max_bytes=MAX_AUDIO_SIZE,
            filename=file.filename,
        )
        return _ai_error("INVALID_AUDIO", "Audio too large (max 25MB)", 413)

    input_content_type = file.content_type or "audio/wav"
    t0 = time.monotonic()

    try:
        media = await _save_media(
            db,
            user_id,
            file_bytes,
            "audio",
            input_content_type,
            processing_status=MEDIA_PROCESSING_STATUS_PENDING_AI,
            storage_service=storage_service,
        )
        _voice_debug(
            "Upload-only voice file persisted",
            icon="✅",
            storage_key=media.s3_key,
            content_type=input_content_type,
            bytes_received=len(file_bytes),
        )
    except MediaStorageError as exc:
        _voice_debug(
            "Upload-only voice persistence failed",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
            filename=file.filename,
        )
        traceback.print_exc()
        logger.exception(
            "Voice assistant upload-only storage failed. filename=%s content_type=%s bytes=%s",
            file.filename,
            input_content_type,
            len(file_bytes),
        )
        return _voice_storage_error(
            stage="input_storage",
            message="Failed to store uploaded audio.",
            exc=exc,
            extra_details={
                "filename": file.filename,
                "content_type": input_content_type,
                "bytes_received": len(file_bytes),
            },
        )
    except Exception as exc:
        _voice_debug(
            "Unexpected upload-only voice persistence failure",
            icon="❌",
            exception_type=exc.__class__.__name__,
            reason=str(exc),
            filename=file.filename,
        )
        traceback.print_exc()
        logger.exception(
            "Voice assistant upload-only storage failed unexpectedly. filename=%s content_type=%s bytes=%s",
            file.filename,
            input_content_type,
            len(file_bytes),
        )
        return _voice_storage_error(
            stage="input_storage",
            message="Failed to store uploaded audio.",
            exc=exc,
            extra_details={
                "filename": file.filename,
                "content_type": input_content_type,
                "bytes_received": len(file_bytes),
            },
        )

    media_access = storage_service.get_media_access_details(media.s3_key)
    elapsed = int((time.monotonic() - t0) * 1000)
    voice_status = get_voice_assistant_config_status()

    response_payload = _voice_upload_response(
        media=media,
        media_access=media_access,
        voice_enabled=bool(voice_status.get("enabled")),
        elapsed_ms=elapsed,
    )
    _voice_debug(
        "Sending upload-only voice response to Expo",
        icon="📤",
        media_url=response_payload.result.media_url,
        storage=response_payload.result.storage,
        processing_status=response_payload.result.processing_status,
        processing_ms=elapsed,
    )
    return response_payload


@router.post("/ai/intent", response_model=IntentResponse)
async def intent_endpoint(
    text: str = Form(...),
    language: str = Form(default="fr"),
    user_id: str = Depends(get_current_user_id),
):
    del user_id  # Intent still requires auth, but the user id is not needed by the classifier.

    t0 = time.monotonic()
    raw = await intent_service.classify_intent(text, language)
    elapsed = int((time.monotonic() - t0) * 1000)

    return IntentResponse(
        ok=True,
        language=language,
        confidence=raw.get("confidence", 0.0),
        result=IntentResult(
            intent=raw.get("intent", "unknown"),
            extracted_params=raw.get("extracted_params", {}),
        ),
        meta=AIMeta(processing_ms=elapsed),
    )
