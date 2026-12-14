from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error_response import ErrorResponse
from ...models.interface_language_request import InterfaceLanguageRequest
from ...models.interface_language_response import InterfaceLanguageResponse
from ...types import Response


def _get_kwargs(
    *,
    body: InterfaceLanguageRequest,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "put",
        "url": "/users/me/language",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> ErrorResponse | InterfaceLanguageResponse | None:
    if response.status_code == 200:
        response_200 = InterfaceLanguageResponse.from_dict(response.json())

        return response_200

    if response.status_code == 422:
        response_422 = ErrorResponse.from_dict(response.json())

        return response_422

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[ErrorResponse | InterfaceLanguageResponse]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient | Client,
    body: InterfaceLanguageRequest,
) -> Response[ErrorResponse | InterfaceLanguageResponse]:
    """Save The Current User's Interface Language

     Save the language on the current user's profile for every device. Only this preference changes.
    only_if_unset migrates a browser choice without replacing an existing account choice.

    Args:
        body (InterfaceLanguageRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[ErrorResponse | InterfaceLanguageResponse]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient | Client,
    body: InterfaceLanguageRequest,
) -> ErrorResponse | InterfaceLanguageResponse | None:
    """Save The Current User's Interface Language

     Save the language on the current user's profile for every device. Only this preference changes.
    only_if_unset migrates a browser choice without replacing an existing account choice.

    Args:
        body (InterfaceLanguageRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        ErrorResponse | InterfaceLanguageResponse
    """

    return sync_detailed(
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient | Client,
    body: InterfaceLanguageRequest,
) -> Response[ErrorResponse | InterfaceLanguageResponse]:
    """Save The Current User's Interface Language

     Save the language on the current user's profile for every device. Only this preference changes.
    only_if_unset migrates a browser choice without replacing an existing account choice.

    Args:
        body (InterfaceLanguageRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[ErrorResponse | InterfaceLanguageResponse]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient | Client,
    body: InterfaceLanguageRequest,
) -> ErrorResponse | InterfaceLanguageResponse | None:
    """Save The Current User's Interface Language

     Save the language on the current user's profile for every device. Only this preference changes.
    only_if_unset migrates a browser choice without replacing an existing account choice.

    Args:
        body (InterfaceLanguageRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        ErrorResponse | InterfaceLanguageResponse
    """

    return (
        await asyncio_detailed(
            client=client,
            body=body,
        )
    ).parsed
