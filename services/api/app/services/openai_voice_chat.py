from __future__ import annotations

import asyncio
import logging
import os
import re
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.core.storage import LOCAL_MEDIA_DIR
from app.services.gemini_voice_chat import (
    VoiceChatConfigurationError,
    VoiceChatHistoryMessage,
    VoiceChatServiceError,
    get_voice_chat_config_status,
    parse_voice_chat_history_json,
)
from app.services.transcription_service import (
    TranscriptionConfigurationError,
    TranscriptionServiceError,
    get_transcription_service,
)

logger = logging.getLogger(__name__)

try:
    import aiohttp
except ImportError:  # pragma: no cover
    aiohttp = None  # type: ignore[assignment]

try:
    import edge_tts
except ImportError:  # pragma: no cover
    edge_tts = None  # type: ignore[assignment]

try:
    import httpx
except ImportError:  # pragma: no cover
    httpx = None  # type: ignore[assignment]

try:
    from google import genai
    from google.genai import errors as gemini_errors
    from google.genai import types as gemini_types
except ImportError:  # pragma: no cover
    genai = None  # type: ignore[assignment]
    gemini_errors = None  # type: ignore[assignment]
    gemini_types = None  # type: ignore[assignment]

SUPPORTED_VOICE_CHAT_LANGUAGES = {"ar", "fr", "en"}
VOICE_CHAT_LANGUAGE_LABELS = {
    "ar": "Standard Arabic",
    "fr": "French",
    "en": "English",
}
VOICE_CHAT_TEXT_SANITIZER = re.compile(r"\s+")
VOICE_CHAT_INLINE_NUMBERING_SANITIZER = re.compile(r"(?<!\d)\b\d+\.\s*")
VOICE_CHAT_LIST_PREFIX_SANITIZER = re.compile(r"(^|\n)\s*(?:[-*•]+|\d+\.)\s*", flags=re.MULTILINE)
VOICE_CHAT_FORMATTING_SANITIZER = re.compile(r"[`*_#~<>{}|\\^]+")
VOICE_CHAT_SYMBOL_SANITIZER = re.compile(r"[\[\]\(\)<>/@$%^&+=~|\"“”]+")
VOICE_CHAT_COMMA_SANITIZER = re.compile(r"\s*,\s*")
VOICE_CHAT_PERIOD_SANITIZER = re.compile(r"\s*\.\s*")
VOICE_CHAT_DUPLICATE_COMMA_SANITIZER = re.compile(r"(?:,\s*){2,}")
VOICE_CHAT_DUPLICATE_PERIOD_SANITIZER = re.compile(r"(?:\.\s*){2,}")
VOICE_CHAT_COMMA_PERIOD_SANITIZER = re.compile(r",\s*\.")
VOICE_CHAT_ARABIC_SCRIPT_RE = re.compile(r"[\u0600-\u06FF]")
VOICE_CHAT_FRENCH_HINT_RE = re.compile(
    r"\b(?:bonjour|merci|avec|pour|quoi|comment|est|suis|sont|vous|nous|dans|une|des|les|que)\b",
    flags=re.IGNORECASE,
)
VOICE_CHAT_ENGLISH_HINT_RE = re.compile(
    r"\b(?:hello|please|what|how|with|for|the|and|you|are|can|this|that|have|from)\b",
    flags=re.IGNORECASE,
)
VOICE_CHAT_EMOJI_SANITIZER = re.compile(
    "["
    "\U0001F1E0-\U0001F1FF"
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F780-\U0001F7FF"
    "\U0001F800-\U0001F8FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\u2600-\u26FF"
    "\u2700-\u27BF"
    "]+",
    flags=re.UNICODE,
)
VOICE_CHAT_TTS_MIME_TYPE = "audio/mpeg"
VOICE_CHAT_MAX_REPLY_SENTENCES = 2
VOICE_CHAT_MAX_REPLY_CHARS = 240
VOICE_CHAT_GENERATION_MAX_TOKENS = 120
EDGE_TTS_CONNECT_TIMEOUT_SECONDS = 10
EDGE_TTS_RECEIVE_TIMEOUT_SECONDS = 30
VOICE_CHAT_PRIMARY_MODEL = "gemini-2.5-flash"
VOICE_CHAT_MODEL_FALLBACKS = (
    "gemini-2.5-flash-lite",
    "gemini-flash-latest",
)
VOICE_CHAT_AUDIO_SYSTEM_PROMPT = """
You are the voice interface for VisioGuard. Every answer is immediately synthesized to speech for a blind user, so screen-oriented formatting is forbidden.

Operational rules:
1. Detect whether the user's transcript is Standard Arabic, French, or English, and answer only in that exact language.
2. Silently repair phonetic or spelling mistakes introduced by local Whisper. Never mention the corrections.
3. Output plain spoken text only. Do not use Markdown, hashtags, bullets, numbering, emojis, decorative symbols, or list formatting. Use only normal words, commas, and periods.
4. Answer in one or two ultra-concise, direct sentences. Remove filler, greetings, and unnecessary explanation.
""".strip()

_gemini_client: Any | None = None
_gemini_client_api_key: str | None = None


@dataclass(slots=True, frozen=True)
class VoiceAssistantTurnResult:
    transcript_text: str
    reply_text: str
    audio_bytes: bytes
    audio_content_type: str
    detected_language: str
    reply_language: str


def _voice_settings():
    return get_settings()


def normalize_voice_chat_language(language: str | None) -> str:
    normalized = (language or "").strip().lower().replace("_", "-")
    if not normalized:
        return "en"

    aliases = {
        "ar": "ar",
        "ar-sa": "ar",
        "ar-tn": "ar",
        "arabic": "ar",
        "msa": "ar",
        "standard-arabic": "ar",
        "modern-standard-arabic": "ar",
        "fr": "fr",
        "fr-fr": "fr",
        "french": "fr",
        "en": "en",
        "en-us": "en",
        "en-gb": "en",
        "english": "en",
    }
    candidate = aliases.get(normalized, normalized.split("-", 1)[0])
    return candidate if candidate in SUPPORTED_VOICE_CHAT_LANGUAGES else "en"


def _sanitize_voice_text(value: str) -> str:
    return VOICE_CHAT_TEXT_SANITIZER.sub(" ", value or "").strip()


def _detect_voice_chat_language(value: str, fallback: str | None = None) -> str:
    normalized_fallback = normalize_voice_chat_language(fallback)
    cleaned = _sanitize_voice_text(value)
    if not cleaned:
        return normalized_fallback

    if VOICE_CHAT_ARABIC_SCRIPT_RE.search(cleaned):
        return "ar"

    lowered = cleaned.lower()
    if any(
        char in lowered
        for char in (
            "\u00e9",
            "\u00e8",
            "\u00ea",
            "\u00eb",
            "\u00e0",
            "\u00e2",
            "\u00e7",
            "\u00ee",
            "\u00ef",
            "\u00f4",
            "\u00f9",
            "\u00fb",
            "\u0153",
        )
    ):
        return "fr"

    french_score = len(VOICE_CHAT_FRENCH_HINT_RE.findall(lowered))
    english_score = len(VOICE_CHAT_ENGLISH_HINT_RE.findall(lowered))
    if french_score > english_score:
        return "fr"
    if english_score > french_score:
        return "en"

    return normalized_fallback


def _sanitize_voice_reply(
    value: str,
    *,
    apply_sentence_limit: bool = True,
    apply_char_limit: bool = True,
) -> str:
    sanitized = (value or "").replace("\r", "\n").replace("_", " ")
    sanitized = VOICE_CHAT_LIST_PREFIX_SANITIZER.sub(r"\1", sanitized)
    sanitized = VOICE_CHAT_INLINE_NUMBERING_SANITIZER.sub("", sanitized)
    sanitized = VOICE_CHAT_FORMATTING_SANITIZER.sub(" ", sanitized)
    sanitized = VOICE_CHAT_EMOJI_SANITIZER.sub(" ", sanitized)
    sanitized = VOICE_CHAT_SYMBOL_SANITIZER.sub(" ", sanitized)
    sanitized = sanitized.translate(
        str.maketrans(
            {
                "\n": " ",
                "\t": " ",
                "،": ",",
                "؛": ",",
                ";": ",",
                ":": ",",
                "?": ".",
                "؟": ".",
                "!": ".",
                "…": ".",
            }
        )
    )
    sanitized = sanitized.replace("\u200d", " ").replace("\ufe0f", " ")
    sanitized = VOICE_CHAT_COMMA_SANITIZER.sub(", ", sanitized)
    sanitized = VOICE_CHAT_PERIOD_SANITIZER.sub(". ", sanitized)
    sanitized = VOICE_CHAT_DUPLICATE_COMMA_SANITIZER.sub(", ", sanitized)
    sanitized = VOICE_CHAT_DUPLICATE_PERIOD_SANITIZER.sub(". ", sanitized)
    sanitized = VOICE_CHAT_COMMA_PERIOD_SANITIZER.sub(".", sanitized)
    sanitized = VOICE_CHAT_TEXT_SANITIZER.sub(" ", sanitized).strip(" ,.")

    if not sanitized:
        return ""

    sentences = [part.strip() for part in re.findall(r"[^.!?]+[.!?]?", sanitized) if part.strip()]
    if not sentences:
        return ""

    if apply_sentence_limit:
        sanitized = " ".join(sentences[:VOICE_CHAT_MAX_REPLY_SENTENCES]).strip()
    else:
        sanitized = " ".join(sentences).strip()

    if apply_char_limit and len(sanitized) > VOICE_CHAT_MAX_REPLY_CHARS:
        shortened = sanitized[:VOICE_CHAT_MAX_REPLY_CHARS].rstrip(" ,;:")
        last_stop = max(shortened.rfind("."), shortened.rfind("?"), shortened.rfind("!"))
        sanitized = shortened[: last_stop + 1].strip() if last_stop >= 40 else shortened.strip()

    if sanitized and sanitized[-1] not in ".!?":
        sanitized = f"{sanitized}."

    return sanitized


def _voice_chat_temp_dir() -> str:
    settings = _voice_settings()
    temp_dir = settings.VOICE_ASSISTANT_TEMP_DIR
    if not os.path.isabs(temp_dir):
        temp_dir = str((Path(__file__).resolve().parents[2] / temp_dir).resolve())
    os.makedirs(temp_dir, exist_ok=True)
    return temp_dir


def _voice_chat_audio_dir() -> Path:
    audio_dir = (Path(LOCAL_MEDIA_DIR) / "ai" / "audio").resolve()
    audio_dir.mkdir(parents=True, exist_ok=True)
    return audio_dir


def _build_voice_chat_audio_url(filename: str) -> str:
    normalized_filename = (filename or "").strip().replace("\\", "/")
    if not normalized_filename:
        return ""
    return f"/media_uploads/ai/audio/{normalized_filename}"


def _extract_provider_error_details(exc: Exception) -> dict[str, Any]:
    details: dict[str, Any] = {
        "exception_type": exc.__class__.__name__,
        "reason": str(exc),
    }
    for attr_name, detail_name in (
        ("code", "status_code"),
        ("status", "provider_status"),
        ("message", "provider_message"),
    ):
        value = getattr(exc, attr_name, None)
        if isinstance(value, (int, str)) and str(value).strip():
            details[detail_name] = value
    return details


def _map_provider_error(exc: Exception, *, stage: str, default_message: str) -> VoiceChatServiceError:
    details = _extract_provider_error_details(exc)
    message = str(details.get("provider_message") or exc)
    lower_message = message.lower()

    if gemini_errors is not None and isinstance(exc, gemini_errors.ClientError):
        code = int(getattr(exc, "code", 0) or 0)
        status = str(getattr(exc, "status", "") or "").upper()

        if code in {401, 403} or "api key" in lower_message or "permission" in lower_message:
            return VoiceChatServiceError(
                stage=stage,
                public_message="The configured GEMINI_API_KEY is invalid or unauthorized.",
                status_code=503,
                details=details,
            )

        if code == 404 or status == "NOT_FOUND" or "not found" in lower_message:
            return VoiceChatServiceError(
                stage=stage,
                public_message="The configured Gemini model is unavailable.",
                status_code=503,
                details=details,
            )

        if (
            code == 429
            or status == "RESOURCE_EXHAUSTED"
            or "quota" in lower_message
            or "rate limit" in lower_message
            or "resource exhausted" in lower_message
        ):
            return VoiceChatServiceError(
                stage=stage,
                public_message="Gemini API quota or rate limit reached. Please try again later.",
                status_code=503,
                details=details,
            )

    if httpx is not None and isinstance(exc, httpx.TimeoutException):
        return VoiceChatServiceError(
            stage=stage,
            public_message="The AI provider timed out. Please try again.",
            status_code=504,
            details=details,
        )

    if httpx is not None and isinstance(exc, httpx.HTTPError):
        return VoiceChatServiceError(
            stage=stage,
            public_message="Unable to reach the AI provider right now. Please try again.",
            status_code=503,
            details=details,
        )

    if aiohttp is not None and isinstance(exc, aiohttp.ClientError):
        return VoiceChatServiceError(
            stage=stage,
            public_message="Text-to-speech service is temporarily unavailable.",
            status_code=503,
            details=details,
        )

    if isinstance(exc, asyncio.TimeoutError):
        return VoiceChatServiceError(
            stage=stage,
            public_message="The AI provider timed out. Please try again.",
            status_code=504,
            details=details,
        )

    return VoiceChatServiceError(
        stage=stage,
        public_message=default_message,
        details=details,
    )


def _get_gemini_client() -> Any:
    global _gemini_client, _gemini_client_api_key

    settings = _voice_settings()
    if genai is None or gemini_types is None or not settings.GEMINI_API_KEY:
        raise VoiceChatConfigurationError(
            public_message="Gemini voice chat is unavailable.",
            details=get_voice_chat_config_status(),
        )

    if _gemini_client is None or _gemini_client_api_key != settings.GEMINI_API_KEY:
        _gemini_client = genai.Client(api_key=settings.GEMINI_API_KEY)
        _gemini_client_api_key = settings.GEMINI_API_KEY

    return _gemini_client


def _normalize_gemini_model_name(model_name: str | None) -> str:
    normalized = (model_name or "").strip()
    if normalized.startswith("models/"):
        normalized = normalized.split("/", 1)[1]
    return normalized


def _candidate_gemini_chat_models(preferred_model: str | None) -> list[str]:
    candidates: list[str] = []
    configured = _normalize_gemini_model_name(preferred_model)
    for candidate in (VOICE_CHAT_PRIMARY_MODEL, configured, *VOICE_CHAT_MODEL_FALLBACKS):
        if candidate and candidate not in candidates:
            candidates.append(candidate)
    return candidates


def _should_try_next_gemini_model(exc: Exception) -> bool:
    if gemini_errors is None or not isinstance(exc, gemini_errors.ClientError):
        return False

    code = int(getattr(exc, "code", 0) or 0)
    status = str(getattr(exc, "status", "") or "").upper()
    message = str(getattr(exc, "message", "") or exc).lower()

    return (
        code == 404
        or status == "NOT_FOUND"
        or code == 429
        or status == "RESOURCE_EXHAUSTED"
        or "not found" in message
        or "quota" in message
        or "rate limit" in message
        or "resource exhausted" in message
    )


def _build_system_prompt(language_hint: str | None) -> str:
    normalized_hint = normalize_voice_chat_language(language_hint)
    language_label = VOICE_CHAT_LANGUAGE_LABELS.get(normalized_hint)
    if not language_label:
        return VOICE_CHAT_AUDIO_SYSTEM_PROMPT

    return (
        f"{VOICE_CHAT_AUDIO_SYSTEM_PROMPT}\n\n"
        f"Client language hint: {language_label}. Use this only if the transcript language is ambiguous."
    )


def _build_history_contents(
    history: list[VoiceChatHistoryMessage],
    transcript_text: str,
) -> list[Any]:
    if gemini_types is None:
        return []

    contents: list[Any] = []
    for history_message in history:
        role = "user" if history_message.role == "user" else "model"
        contents.append(
            gemini_types.Content(
                role=role,
                parts=[gemini_types.Part.from_text(text=history_message.text)],
            )
        )

    contents.append(
        gemini_types.Content(
            role="user",
            parts=[gemini_types.Part.from_text(text=transcript_text)],
        )
    )
    return contents


def _extract_response_text(response: Any) -> str:
    candidates: list[str] = []

    text_value = getattr(response, "text", None)
    if isinstance(text_value, str) and text_value.strip():
        candidates.append(text_value.strip())

    for candidate in getattr(response, "candidates", []) or []:
        content = getattr(candidate, "content", None)
        if content is None:
            continue

        text_parts: list[str] = []
        for part in getattr(content, "parts", []) or []:
            part_text = getattr(part, "text", None)
            if isinstance(part_text, str) and part_text.strip():
                text_parts.append(part_text)

        if text_parts:
            candidates.append(" ".join(text_parts).strip())

    unique_candidates: list[str] = []
    for candidate_text in candidates:
        if candidate_text and candidate_text not in unique_candidates:
            unique_candidates.append(candidate_text)

    if not unique_candidates:
        return ""

    return max(unique_candidates, key=len)


def _resolve_edge_tts_voice(language: str) -> str:
    settings = _voice_settings()
    return {
        "en": settings.EDGE_TTS_VOICE_EN or "en-US-EmmaMultilingualNeural",
        "fr": settings.EDGE_TTS_VOICE_FR or "fr-FR-VivienneMultilingualNeural",
        "ar": settings.EDGE_TTS_VOICE_AR or "ar-TN-ReemNeural",
    }[language]


def _allocate_tts_temp_path() -> str:
    with tempfile.NamedTemporaryFile(
        dir=_voice_chat_temp_dir(),
        suffix=".mp3",
        delete=False,
    ) as temp_file:
        return temp_file.name


async def transcribe_voice_assistant_audio(
    audio_source: bytes | str | os.PathLike[str],
    *,
    filename: str | None,
    content_type: str | None,
    language: str | None,
) -> dict[str, Any]:
    try:
        result = await get_transcription_service().transcribe_audio(
            audio_source,
            filename=filename,
            content_type=content_type,
            language=normalize_voice_chat_language(language),
        )
    except TranscriptionConfigurationError as exc:
        raise VoiceChatConfigurationError(
            public_message="Audio transcription is unavailable.",
            details=exc.details,
        ) from exc
    except TranscriptionServiceError as exc:
        raise VoiceChatServiceError(
            stage="transcription",
            public_message=exc.public_message,
            details=exc.details,
        ) from exc

    return result.as_dict() if hasattr(result, "as_dict") else dict(result)


async def generate_voice_assistant_reply(
    user_transcript: str,
    *,
    history: list[VoiceChatHistoryMessage] | None = None,
    language: str | None = None,
) -> tuple[str, str]:
    cleaned_transcript = _sanitize_voice_text(user_transcript)
    if not cleaned_transcript:
        raise VoiceChatServiceError(
            stage="generation",
            public_message="Uploaded audio did not contain usable speech.",
            status_code=400,
            details={"reason": "empty_transcript"},
        )

    detected_language = _detect_voice_chat_language(cleaned_transcript, language)
    history_messages = history or []

    def _work() -> tuple[str, str]:
        client = _get_gemini_client()
        settings = _voice_settings()
        contents = _build_history_contents(history_messages, cleaned_transcript)
        config = gemini_types.GenerateContentConfig(
            system_instruction=_build_system_prompt(detected_language),
            temperature=0.3,
            max_output_tokens=VOICE_CHAT_GENERATION_MAX_TOKENS,
            response_mime_type="text/plain",
            candidate_count=1,
            automatic_function_calling=gemini_types.AutomaticFunctionCallingConfig(disable=True),
            thinking_config=gemini_types.ThinkingConfig(thinking_budget=0),
        )
        last_error: Exception | None = None

        for model_name in _candidate_gemini_chat_models(settings.GEMINI_CHAT_MODEL):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
            except Exception as exc:
                if _should_try_next_gemini_model(exc):
                    logger.warning(
                        "Voice assistant generation retrying with fallback Gemini model. model=%s reason=%s",
                        model_name,
                        exc,
                    )
                    last_error = exc
                    continue
                raise

            response_text = (getattr(response, "text", None) or "").strip()
            raw_reply_text = response_text or _extract_response_text(response)
            reply_text = _sanitize_voice_reply(raw_reply_text)
            if reply_text:
                reply_language = _detect_voice_chat_language(reply_text, detected_language)
                logger.info(
                    "Voice assistant generation succeeded. model=%s raw_chars=%s reply_chars=%s reply_language=%s",
                    model_name,
                    len(raw_reply_text),
                    len(reply_text),
                    reply_language,
                )
                return reply_text, detected_language

            last_error = VoiceChatServiceError(
                stage="generation",
                public_message="Assistant reply generation failed.",
                details={"reason": "empty_output", "model": model_name},
            )

        if last_error is not None:
            raise last_error

        raise VoiceChatServiceError(
            stage="generation",
            public_message="Assistant reply generation failed.",
            details={"reason": "no_candidate_models"},
        )

    try:
        return await asyncio.to_thread(_work)
    except VoiceChatConfigurationError:
        raise
    except VoiceChatServiceError:
        raise
    except Exception as exc:
        logger.exception("Voice assistant generation failed.")
        raise _map_provider_error(
            exc,
            stage="generation",
            default_message="Assistant reply generation failed.",
        ) from exc


async def synthesize_voice_assistant_speech(
    text: str,
    *,
    language: str,
) -> tuple[bytes, str]:
    normalized_language = normalize_voice_chat_language(language)
    spoken_text = _sanitize_voice_reply(
        text,
        apply_sentence_limit=False,
        apply_char_limit=False,
    )

    if edge_tts is None:
        raise VoiceChatServiceError(
            stage="tts",
            public_message="Text-to-speech synthesis is unavailable.",
            status_code=503,
            details={"reason": "missing_edge_tts"},
        )
    if not spoken_text:
        raise VoiceChatServiceError(
            stage="tts",
            public_message="Text-to-speech synthesis failed.",
            details={"reason": "empty_text"},
        )

    settings = _voice_settings()
    temp_path = _allocate_tts_temp_path()
    try:
        communicate = edge_tts.Communicate(
            spoken_text,
            voice=_resolve_edge_tts_voice(normalized_language),
            rate=settings.EDGE_TTS_RATE,
            connect_timeout=EDGE_TTS_CONNECT_TIMEOUT_SECONDS,
            receive_timeout=EDGE_TTS_RECEIVE_TIMEOUT_SECONDS,
        )
        await communicate.save(temp_path)
        audio_bytes = Path(temp_path).read_bytes()
        if not audio_bytes:
            raise VoiceChatServiceError(
                stage="tts",
                public_message="Text-to-speech synthesis failed.",
                details={"reason": "empty_audio"},
            )

        return audio_bytes, VOICE_CHAT_TTS_MIME_TYPE
    except VoiceChatServiceError:
        raise
    except Exception as exc:
        logger.warning(
            "Voice assistant TTS failed. exception_type=%s reason=%s",
            exc.__class__.__name__,
            exc,
        )
        raise _map_provider_error(
            exc,
            stage="tts",
            default_message="Text-to-speech synthesis failed.",
        ) from exc
    finally:
        try:
            os.remove(temp_path)
        except OSError:
            pass


async def persist_voice_assistant_audio(
    audio_bytes: bytes,
    *,
    content_type: str | None = None,
) -> str:
    del content_type

    if not audio_bytes:
        raise VoiceChatServiceError(
            stage="storage",
            public_message="Reply audio could not be saved.",
            status_code=503,
            details={"reason": "empty_audio"},
        )

    filename = f"{uuid.uuid4().hex}.mp3"
    target_path = _voice_chat_audio_dir() / filename

    def _work() -> None:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_bytes(audio_bytes)
        if target_path.stat().st_size <= 0:
            raise OSError("Synthesized audio file is empty.")

    try:
        await asyncio.to_thread(_work)
    except Exception as exc:
        try:
            target_path.unlink()
        except OSError:
            pass

        logger.exception(
            "Voice assistant audio persistence failed. filename=%s path=%s",
            filename,
            target_path,
        )
        details = _extract_provider_error_details(exc)
        details.update(
            {
                "filename": filename,
                "local_path": str(target_path),
            }
        )
        raise VoiceChatServiceError(
            stage="storage",
            public_message="Reply audio could not be saved.",
            status_code=503,
            details=details,
        ) from exc

    return _build_voice_chat_audio_url(filename)


async def process_voice_assistant_chat(
    user_transcript: str,
    *,
    history: list[VoiceChatHistoryMessage] | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    transcript_text = _sanitize_voice_text(user_transcript)
    if not transcript_text:
        raise VoiceChatServiceError(
            stage="generation",
            public_message="Uploaded audio did not contain usable speech.",
            status_code=400,
            details={"reason": "empty_transcript"},
        )

    reply_text, detected_language = await generate_voice_assistant_reply(
        transcript_text,
        history=history,
        language=language,
    )
    reply_language = _detect_voice_chat_language(reply_text, detected_language)
    audio_bytes, audio_content_type = await synthesize_voice_assistant_speech(
        reply_text,
        language=reply_language,
    )
    audio_url = await persist_voice_assistant_audio(
        audio_bytes,
        content_type=audio_content_type,
    )

    return {
        "status": "success",
        "transcript": transcript_text,
        "reply": reply_text,
        "audio_url": audio_url,
        "inline_audio": True,
    }


async def process_voice_assistant_audio(
    audio_source: bytes | str | os.PathLike[str],
    *,
    filename: str | None,
    content_type: str | None,
    language: str | None = None,
    history: list[VoiceChatHistoryMessage] | None = None,
) -> dict[str, Any]:
    transcription = await transcribe_voice_assistant_audio(
        audio_source,
        filename=filename,
        content_type=content_type,
        language=language,
    )
    transcript_text = _sanitize_voice_text(str(transcription.get("text") or ""))
    if not transcript_text:
        raise VoiceChatServiceError(
            stage="transcription",
            public_message="Uploaded audio did not contain usable speech.",
            status_code=400,
            details={"reason": "empty_transcript"},
        )

    return await process_voice_assistant_chat(
        transcript_text,
        history=history,
        language=str(transcription.get("language") or language or "en"),
    )


__all__ = [
    "VoiceAssistantTurnResult",
    "VoiceChatConfigurationError",
    "VoiceChatHistoryMessage",
    "VoiceChatServiceError",
    "generate_voice_assistant_reply",
    "get_voice_chat_config_status",
    "parse_voice_chat_history_json",
    "persist_voice_assistant_audio",
    "process_voice_assistant_audio",
    "process_voice_assistant_chat",
    "synthesize_voice_assistant_speech",
    "transcribe_voice_assistant_audio",
]
