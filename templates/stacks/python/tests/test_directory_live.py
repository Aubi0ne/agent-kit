import os

import pytest

from app.directory import HttpDirectory
from tests.contracts.directory import DirectoryContract, DirectoryUnderTest

# Marqueur `live` (just integration-live) : contre le vrai service ou sa sandbox. Jamais sauté :
# sans configuration, il échoue en disant quoi fournir.
pytestmark = pytest.mark.live


REQUIRED = "DIRECTORY_URL, DIRECTORY_KNOWN_ID, DIRECTORY_KNOWN_NAME"


def _env(name: str) -> str:
    value = os.environ.get(name, "")
    if value == "":
        pytest.fail(f"{name} absent : just integration-live exige l'annuaire réel ({REQUIRED})")
    return value


class TestAnnuaireHttpReel(DirectoryContract):
    def make(self) -> DirectoryUnderTest:
        return DirectoryUnderTest(
            HttpDirectory(_env("DIRECTORY_URL")),
            _env("DIRECTORY_KNOWN_ID"),
            _env("DIRECTORY_KNOWN_NAME"),
        )
