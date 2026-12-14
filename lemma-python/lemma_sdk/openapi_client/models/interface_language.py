from enum import Enum


class InterfaceLanguage(str, Enum):
    EN = "en"
    RU = "ru"

    def __str__(self) -> str:
        return str(self.value)
