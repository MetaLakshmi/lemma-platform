from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError

from app.modules.identity.api.schemas.user_schemas import InterfaceLanguageRequest
from app.modules.identity.api.controllers.user_controller import _own_record
from app.modules.identity.domain.user_entities import UserEntity
from app.modules.identity.domain.user_preferences import (
    InterfaceLanguage,
    UserPreferences,
)
from app.modules.identity.services.user_service import UserService


@pytest.mark.parametrize("language", ["ru", "en"])
def test_language_is_kept_on_the_own_profile(language):
    user = UserEntity(
        email="language@example.com",
        preferences=UserPreferences(interface_language=language),
    )
    assert _own_record(user).interface_language == language
    assert (
        UserPreferences.model_validate_json(
            user.preferences.model_dump_json()
        ).interface_language
        == language
    )


@pytest.mark.parametrize("language", [None, "de", "", 42, {}])
def test_unrecognized_stored_language_does_not_make_an_account_unreadable(language):
    assert UserPreferences(interface_language=language).interface_language is None
    with pytest.raises(ValidationError):
        InterfaceLanguageRequest(language=language)


@pytest.mark.asyncio
async def test_language_reads_bypass_a_stale_user_cache():
    repository, cache = AsyncMock(), AsyncMock()
    user = UserEntity(
        email="language@example.com",
        preferences=UserPreferences(interface_language="en"),
    )
    repository.get.return_value = user
    service = UserService(repository, AsyncMock(), cache)
    assert await service.get_interface_language(user.id) == InterfaceLanguage.EN
    cache.get.assert_not_awaited()


@pytest.mark.asyncio
async def test_successful_save_updates_the_shared_user_cache():
    repository, cache = AsyncMock(), AsyncMock()
    user = UserEntity(
        email="language@example.com",
        preferences=UserPreferences(interface_language="en"),
    )
    repository.set_interface_language.return_value = user
    service = UserService(repository, AsyncMock(), cache)
    assert await service.set_interface_language(user.id, InterfaceLanguage.EN) == user
    cache.set.assert_awaited_once_with(user)
