from uuid import UUID

from fastapi import APIRouter, Depends, status

from app.core.security import get_current_user_uuid
from app.schemas.schemas import (
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    PermissionStatusResponse,
    PermissionStatusUpdate,
    ProfileUpdateRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
    UserSettingsResponse,
    UserSettingsUpdate,
)
from app.services.auth_service import AuthService, get_auth_service_dependency

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
@router.post("/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest,
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.register(body)


@router.post("/login", response_model=TokenResponse, status_code=status.HTTP_200_OK)
async def login(
    body: LoginRequest,
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.login(body)


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def forgot_password(
    body: ForgotPasswordRequest,
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.forgot_password(body)


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(
    body: RefreshRequest,
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.refresh_token(body)


@router.get("/profile", response_model=UserResponse)
async def get_profile(
    user_id: UUID = Depends(get_current_user_uuid),
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.get_profile(user_id)


@router.patch("/profile", response_model=UserResponse)
async def update_profile(
    body: ProfileUpdateRequest,
    user_id: UUID = Depends(get_current_user_uuid),
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.update_profile(user_id, body)


@router.get("/permissions", response_model=PermissionStatusResponse)
async def get_permissions(
    user_id: UUID = Depends(get_current_user_uuid),
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.get_permissions(user_id)


@router.patch("/permissions", response_model=PermissionStatusResponse)
async def update_permissions(
    body: PermissionStatusUpdate,
    user_id: UUID = Depends(get_current_user_uuid),
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.update_permissions(user_id, body)


@router.patch("/preferences", response_model=UserSettingsResponse)
async def update_preferences(
    body: UserSettingsUpdate,
    user_id: UUID = Depends(get_current_user_uuid),
    auth_service: AuthService = Depends(get_auth_service_dependency),
):
    return await auth_service.update_preferences(user_id, body)
