from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.interface_language import InterfaceLanguage
from ..types import UNSET, Unset

T = TypeVar("T", bound="InterfaceLanguageRequest")


@_attrs_define
class InterfaceLanguageRequest:
    """
    Attributes:
        language (InterfaceLanguage):
        only_if_unset (bool | Unset):  Default: False.
    """

    language: InterfaceLanguage
    only_if_unset: bool | Unset = False
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        language = self.language.value

        only_if_unset = self.only_if_unset

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "language": language,
            }
        )
        if only_if_unset is not UNSET:
            field_dict["only_if_unset"] = only_if_unset

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        language = InterfaceLanguage(d.pop("language"))

        only_if_unset = d.pop("only_if_unset", UNSET)

        interface_language_request = cls(
            language=language,
            only_if_unset=only_if_unset,
        )

        interface_language_request.additional_properties = d
        return interface_language_request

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
