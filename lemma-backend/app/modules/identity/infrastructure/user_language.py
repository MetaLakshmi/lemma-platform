"""Write only the interface-language preference, keeping concurrent preferences."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import Text, case, func, literal, update
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity.domain.user_preferences import (
    InterfaceLanguage,
    UserPreferences,
)
from app.modules.identity.infrastructure.models.user_models import User


async def record_interface_language(
    session: AsyncSession,
    *,
    user_id: UUID,
    language: InterfaceLanguage,
    only_if_unset: bool = False,
) -> None:
    empty = literal({}, JSONB)
    base = case(
        (func.jsonb_typeof(User.preferences) == "object", User.preferences),
        else_=empty,
    )
    statement = update(User).where(
        User.id == user_id,
        User.is_active.is_(True),
        User.is_deleted.is_(False),
    )
    if only_if_unset:
        current = User.preferences["interface_language"].astext
        statement = statement.where(current.is_(None) | current.not_in(["ru", "en"]))
    await session.execute(
        statement.values(
            preferences=func.jsonb_set(
                base,
                literal(["interface_language"], ARRAY(Text)),
                literal(str(language), JSONB),
            )
        )
    )


async def replace_other_preferences(
    session: AsyncSession, *, user_id: UUID, preferences: UserPreferences
) -> None:
    base = case(
        (func.jsonb_typeof(User.preferences) == "object", User.preferences),
        else_=literal({}, JSONB),
    )
    # Only the dedicated language writer owns this key. An older snapshot of
    # another preference must not undo a language saved on another device.
    values = preferences.model_dump(mode="json", exclude={"interface_language"})
    await session.execute(
        update(User)
        .where(User.id == user_id)
        .values(preferences=base.op("||")(literal(values, JSONB)))
    )
