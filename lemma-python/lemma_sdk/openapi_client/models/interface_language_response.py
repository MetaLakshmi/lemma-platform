from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.interface_language import InterfaceLanguage
from ..types import UNSET, Unset

T = TypeVar("T", bound="InterfaceLanguageResponse")


@_attrs_define
class InterfaceLanguageResponse:
    """
    Attributes:
        language (InterfaceLanguage | None | Unset):
    """

    language: InterfaceLanguage | None | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        language: None | str | Unset
        if isinstance(self.language, Unset):
            language = UNSET
        elif isinstance(self.language, InterfaceLanguage):
            language = self.language.value
        else:
            language = self.language

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({})
        if language is not UNSET:
            field_dict["language"] = language

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)

        def _parse_language(data: object) -> InterfaceLanguage | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                language_type_0 = InterfaceLanguage(data)

                return language_type_0
            except TypeError, ValueError, AttributeError, KeyError:
                pass
            return cast(InterfaceLanguage | None | Unset, data)

        language = _parse_language(d.pop("language", UNSET))

        interface_language_response = cls(
            language=language,
        )

        interface_language_response.additional_properties = d
        return interface_language_response

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
