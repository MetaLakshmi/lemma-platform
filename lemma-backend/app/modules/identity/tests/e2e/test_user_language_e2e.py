"""A person's interface language follows their account, not their browser."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.core.infrastructure.db.uow import SqlAlchemyUnitOfWork
from app.modules.identity.domain.user_preferences import UserPreferences
from app.modules.identity.infrastructure.models.user_models import User
from app.modules.identity.infrastructure.user_repositories import UserRepository
from app.modules.test_support.e2e_authz import auth_headers

pytestmark = [pytest.mark.e2e, pytest.mark.asyncio]


async def test_a_language_is_saved_on_the_account_and_read_on_another_client(
    async_client, signup_user
):
    person = await signup_user()
    headers = auth_headers(person)
    before = await async_client.get("/users/me/language", headers=headers)
    assert before.status_code == 200
    assert before.json() == {"language": None}
    assert before.headers["cache-control"] == "private, no-store"
    saved = await async_client.put(
        "/users/me/language", headers=headers, json={"language": "en"}
    )
    assert saved.status_code == 200, saved.text
    assert saved.json() == {"language": "en"}
    fresh = await async_client.get("/users/me/language", headers=headers)
    assert fresh.json() == {"language": "en"}
    profile = await async_client.get("/users/me/profile", headers=headers)
    assert profile.json()["interface_language"] == "en"
    changed = await async_client.put(
        "/users/me/language", headers=headers, json={"language": "ru"}
    )
    assert changed.json() == {"language": "ru"}


async def test_only_the_signed_in_person_changes(async_client, signup_user):
    first, second = await signup_user(), await signup_user()
    await async_client.put(
        "/users/me/language", headers=auth_headers(first), json={"language": "en"}
    )
    other = await async_client.get("/users/me/language", headers=auth_headers(second))
    assert other.json() == {"language": None}
    unauthenticated = await async_client.put(
        "/users/me/language", json={"language": "en"}
    )
    assert unauthenticated.status_code in (401, 403)


@pytest.mark.parametrize("language", [None, "de", "", "EN", 42])
async def test_invalid_language_is_refused_without_changing_the_account(
    async_client, signup_user, language
):
    person = await signup_user()
    response = await async_client.put(
        "/users/me/language", headers=auth_headers(person), json={"language": language}
    )
    assert response.status_code == 422, response.text
    current = await async_client.get("/users/me/language", headers=auth_headers(person))
    assert current.json() == {"language": None}


async def test_language_writes_preserve_other_preferences_and_stale_migrations_do_not_override_it(
    async_client, signup_user, db_session
):
    person = await signup_user()
    uid = UUID(person["id"])
    surface = str(uuid4())
    user = await db_session.get(User, uid)
    user.preferences = {
        "default_surfaces": {"EMAIL": surface},
        "future_setting": {"keep": True},
    }
    await db_session.commit()
    headers = auth_headers(person)
    migrated = await async_client.put(
        "/users/me/language",
        headers=headers,
        json={"language": "en", "only_if_unset": True},
    )
    assert migrated.json() == {"language": "en"}
    stale = await async_client.put(
        "/users/me/language",
        headers=headers,
        json={"language": "ru", "only_if_unset": True},
    )
    assert stale.json() == {"language": "en"}
    await async_client.put(
        "/users/me/work", headers=headers, json={"jobs": ["ENGINEERING"]}
    )
    db_session.expire_all()
    stored = await db_session.scalar(select(User.preferences).where(User.id == uid))
    assert stored["default_surfaces"] == {"EMAIL": surface}
    assert stored["future_setting"] == {"keep": True}
    assert stored["interface_language"] == "en"
    assert stored["work"]["jobs"] == ["ENGINEERING"]
    stale_preferences = UserPreferences(default_surfaces={})
    await UserRepository(SqlAlchemyUnitOfWork(db_session)).set_preferences(
        uid, stale_preferences
    )
    await db_session.commit()
    db_session.expire_all()
    stored = await db_session.scalar(select(User.preferences).where(User.id == uid))
    assert stored["interface_language"] == "en"
    assert stored["future_setting"] == {"keep": True}
