from __future__ import annotations

from uuid import UUID

from fastapi import Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_token_subject_uuid,
    hash_password,
    verify_password,
)
from app.models.models import (
    ROLE_ASSISTANT,
    ROLE_CLIENT_BLIND,
    ROLE_CLIENT_LOW_VISION,
    User,
)
from app.repositories.user_repository import UserRepository
from app.schemas.schemas import (
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    PermissionStatusResponse,
    PermissionStatusUpdate,
    ProfileUpdateRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
    UserSettingsResponse,
    UserSettingsUpdate,
    LoginRequest,
)
from app.services.pairing_identity import (
    ensure_pairing_identity,
    ensure_user_pairing_code,
    pairing_identity_fields,
)

MODE_TO_ROLE = {
    "blind": ROLE_CLIENT_BLIND,
    "low_vision": ROLE_CLIENT_LOW_VISION,
    "assistant": ROLE_ASSISTANT,
}

ROLE_TO_MODE = {
    ROLE_CLIENT_BLIND: "blind",
    ROLE_CLIENT_LOW_VISION: "low_vision",
    ROLE_ASSISTANT: "assistant",
}


class AuthService:
    def __init__(
        self,
        *,
        db: AsyncSession,
        user_repository: UserRepository | None = None,
    ) -> None:
        self.db = db
        self.user_repository = user_repository or UserRepository(db)

    def _mode_for_user(self, user: User, fallback_mode: str | None = None) -> str:
        if fallback_mode:
            return fallback_mode
        return ROLE_TO_MODE.get(user.role, "blind")

    def _build_token_response(self, user: User, fallback_mode: str | None = None) -> TokenResponse:
        mode = self._mode_for_user(user, fallback_mode)
        access = create_access_token(
            user.id,
            {
                "role": user.role,
                "language": user.language,
                "mode": mode,
            },
        )
        refresh = create_refresh_token(user.id)
        if not access or not refresh:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Unable to create authentication tokens",
            )
        return TokenResponse(
            access_token=access,
            refresh_token=refresh,
            role=user.role,
            language=user.language,
            mode=mode,
        )

    async def _get_required_user(self, user_id: UUID) -> User:
        user = await self.user_repository.get_by_id(
            user_id,
            include_settings=True,
            include_permission_status=True,
            include_emergency_contacts=True,
        )
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        return user

    async def _hydrate_user_profile(self, user: User) -> User:
        expected_mode = ROLE_TO_MODE.get(user.role, "blind")
        await self.user_repository.ensure_settings(
            user,
            language=user.language,
            mode=expected_mode,
        )
        await self.user_repository.ensure_permission_status(user)
        pairings = await ensure_pairing_identity(self.db, user)
        for key, value in pairing_identity_fields(user, pairings).items():
            setattr(user, key, value)
        return user

    async def register(self, body: RegisterRequest) -> TokenResponse:
        email = str(body.email).strip().lower()
        if await self.user_repository.email_exists(email):
            raise HTTPException(status_code=409, detail="Email already registered")

        full_name = body.full_name.strip()
        if not full_name:
            raise HTTPException(status_code=422, detail="Full name is required")

        user = User(
            email=email,
            hashed_password=hash_password(body.password),
            full_name=full_name,
            role=MODE_TO_ROLE[body.mode],
            language=body.language,
        )
        await self.user_repository.add(user)
        await ensure_user_pairing_code(self.db, user)
        await self.user_repository.ensure_settings(
            user,
            language=body.language,
            mode=body.mode,
        )
        await self.user_repository.ensure_permission_status(user)
        return self._build_token_response(user, body.mode)

    async def login(self, body: LoginRequest) -> TokenResponse:
        email = str(body.email).strip().lower()
        user = await self.user_repository.get_by_email(email)

        if not user or not verify_password(body.password, user.hashed_password):
            raise HTTPException(status_code=401, detail="Invalid email or password")

        if not user.is_active:
            raise HTTPException(status_code=403, detail="Account is disabled")

        return self._build_token_response(user)

    async def forgot_password(self, body: ForgotPasswordRequest) -> ForgotPasswordResponse:
        email = str(body.email).strip().lower()
        await self.user_repository.get_by_email(email)
        return ForgotPasswordResponse()

    async def refresh_token(self, body: RefreshRequest) -> TokenResponse:
        payload = decode_token(body.refresh_token)
        if payload.get("type") != "refresh":
            raise HTTPException(status_code=401, detail="Invalid token type")

        user_id = get_token_subject_uuid(payload)
        user = await self.user_repository.get_by_id(user_id)
        if not user or not user.is_active:
            raise HTTPException(status_code=401, detail="Account is unavailable")

        return self._build_token_response(user)

    async def get_profile(self, user_id: UUID) -> UserResponse:
        user = await self._get_required_user(user_id)
        return await self._hydrate_user_profile(user)

    async def update_profile(self, user_id: UUID, body: ProfileUpdateRequest) -> UserResponse:
        user = await self._get_required_user(user_id)
        settings = await self.user_repository.ensure_settings(
            user,
            language=user.language,
            mode=ROLE_TO_MODE.get(user.role, "blind"),
        )
        await self.user_repository.ensure_permission_status(user)

        if body.full_name is not None:
            user.full_name = body.full_name
        if body.language is not None:
            user.language = body.language
            settings.language = body.language

        await self.user_repository.flush()
        refreshed_user = await self._get_required_user(user_id)
        return await self._hydrate_user_profile(refreshed_user)

    async def get_permissions(self, user_id: UUID) -> PermissionStatusResponse:
        user = await self._get_required_user(user_id)
        return await self.user_repository.ensure_permission_status(user)

    async def update_permissions(
        self,
        user_id: UUID,
        body: PermissionStatusUpdate,
    ) -> PermissionStatusResponse:
        user = await self._get_required_user(user_id)
        permission_status = await self.user_repository.ensure_permission_status(user)

        for key, value in body.model_dump(exclude_unset=True).items():
            setattr(permission_status, key, value)

        await self.user_repository.flush()
        return permission_status

    async def update_preferences(
        self,
        user_id: UUID,
        body: UserSettingsUpdate,
    ) -> UserSettingsResponse:
        user = await self._get_required_user(user_id)
        settings = await self.user_repository.ensure_settings(
            user,
            language=user.language,
            mode=ROLE_TO_MODE.get(user.role, "blind"),
        )

        update_data = body.model_dump(exclude_unset=True)
        for key, value in update_data.items():
            setattr(settings, key, value)
        settings.mode = ROLE_TO_MODE.get(user.role, settings.mode)

        if "language" in update_data:
            user.language = settings.language

        await self.user_repository.flush()
        return settings

    async def delete_account(self, user_id: UUID) -> None:
        user = await self.user_repository.get_by_id(user_id)
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        await self.user_repository.delete(user)


def get_auth_service_dependency(db: AsyncSession = Depends(get_db)) -> AuthService:
    return AuthService(db=db)
