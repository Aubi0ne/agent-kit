from typing import cast

import pytest

from app.directory.user_id import InvalidUserIdError, parse_user_id


class TestParseUserId:
    def test_chaine_non_vide_devient_un_user_id(self) -> None:
        user_id = parse_user_id("ada")
        assert user_id == "ada"

    def test_chaine_vide_est_refusee(self) -> None:
        with pytest.raises(InvalidUserIdError):
            parse_user_id("")

    def test_non_chaine_est_refusee_au_runtime(self) -> None:
        with pytest.raises(InvalidUserIdError):
            parse_user_id(cast("str", 42))
