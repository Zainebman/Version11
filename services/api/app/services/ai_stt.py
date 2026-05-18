import logging

from app.services.transcription_service import (
    TranscriptionServiceError,
    get_transcription_service,
)

logger = logging.getLogger(__name__)


class STTService:
    async def transcribe_audio(
        self,
        audio_bytes: bytes,
        language: str = "fr",
        *,
        filename: str | None = None,
        content_type: str | None = None,
    ) -> dict:
        try:
            transcription = await get_transcription_service().transcribe_audio(
                audio_bytes,
                filename=filename,
                content_type=content_type,
                language=language,
            )
            return transcription.as_dict()
        except ValueError:
            raise
        except TranscriptionServiceError as exc:
            logger.error("STT transcription failed after provider routing. details=%s", exc.details)
            return {
                "text": "",
                "confidence": 0.0,
                "language": language,
                "provider": "none",
            }
        except Exception as exc:
            logger.exception("STT transcription failed unexpectedly: %s", exc)
            return {
                "text": "",
                "confidence": 0.0,
                "language": language,
                "provider": "none",
            }


stt_service = STTService()
