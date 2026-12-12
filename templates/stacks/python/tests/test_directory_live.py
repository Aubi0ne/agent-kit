import os

import pytest

from app.config.env import parse_env
from app.directory import HttpDirectory
from tests.contracts.directory import DirectoryContract, DirectoryUnderTest

# Marqueur `live` (just integration-live) : contre le vrai service ou sa sandbox. Jamais sauté :
# sans configuration, il échoue en disant quoi fournir.
pytestmark = pytest.mark.live

REQUIRED = "DIRECTORY_URL, DIRECTORY_KNOWN_ID, DIRECTORY_KNOWN_NAME"


class TestAnnuaireHttpReel(DirectoryContract):
    def make(self) -> DirectoryUnderTest:
        env = parse_env(os.environ)
        directory_url = env.directory_url
        known_id = env.directory_known_id
        known_name = env.directory_known_name
        if directory_url is None or known_id is None or known_name is None:
            valeurs = (
                ("DIRECTORY_URL", directory_url),
                ("DIRECTORY_KNOWN_ID", known_id),
                ("DIRECTORY_KNOWN_NAME", known_name),
            )
            manquante = next((nom for nom, valeur in valeurs if valeur is None), "DIRECTORY_URL")
            pytest.fail(
                f"{manquante} absent : just integration-live exige l'annuaire réel ({REQUIRED})"
            )
        return DirectoryUnderTest(HttpDirectory(directory_url), known_id, known_name)
