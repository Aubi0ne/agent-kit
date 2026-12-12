import http.client
import json
from typing import ClassVar

import pytest

from app.directory import DirectoryError, HttpDirectory
from app.directory.user_id import InvalidUserIdError


class _Reponse:
    def __init__(self, status: int, body: bytes) -> None:
        self.status = status
        self._body = body

    def read(self) -> bytes:
        return self._body


class _Connexion:
    """Double de transport à la frontière : aucun réseau (STD-032)."""

    status: ClassVar[int] = 200
    body: ClassVar[bytes] = b'{"name": "Ada Lovelace"}'
    instances: ClassVar[int] = 0
    chemins: ClassVar[list[str]] = []

    def __init__(self, host: str, timeout: float | None = None) -> None:
        self.host = host
        self.timeout = timeout
        type(self).instances += 1

    def request(self, method: str, path: str) -> None:
        self.method = method
        type(self).chemins.append(path)

    def getresponse(self) -> _Reponse:
        return _Reponse(type(self).status, type(self).body)

    def close(self) -> None:
        return None


@pytest.fixture
def annuaire(monkeypatch: pytest.MonkeyPatch) -> HttpDirectory:
    _Connexion.status = 200
    _Connexion.body = b'{"name": "Ada Lovelace"}'
    _Connexion.instances = 0
    _Connexion.chemins = []
    monkeypatch.setattr(http.client, "HTTPConnection", _Connexion)
    return HttpDirectory("http://annuaire.test")


class TestReponseAuSchema:
    def test_nom_lu_et_champs_inconnus_ignores(self, annuaire: HttpDirectory) -> None:
        _Connexion.body = json.dumps({"name": "Ada Lovelace", "extra": 1}).encode()
        assert annuaire.display_name("ada") == "Ada Lovelace"
        assert _Connexion.chemins == ["/users/ada"]

    @pytest.mark.parametrize(
        "body",
        [
            b'{"nom": "Ada Lovelace"}',
            b'{"name": 42}',
            b'{"name": null}',
            b'"Ada Lovelace"',
            b"null",
            b"pas-json",
        ],
    )
    def test_reponse_malformee_leve_l_erreur_nommee(
        self, annuaire: HttpDirectory, body: bytes
    ) -> None:
        _Connexion.body = body
        with pytest.raises(DirectoryError):
            annuaire.display_name("ada")

    def test_404_reste_none(self, annuaire: HttpDirectory) -> None:
        _Connexion.status = 404
        assert annuaire.display_name("inconnu") is None

    def test_statut_500_leve_l_erreur_nommee(self, annuaire: HttpDirectory) -> None:
        _Connexion.status = 500
        with pytest.raises(DirectoryError):
            annuaire.display_name("ada")

    def test_user_id_vide_refuse_avant_la_requete(self, annuaire: HttpDirectory) -> None:
        with pytest.raises(InvalidUserIdError):
            annuaire.display_name("")
        assert _Connexion.instances == 0
