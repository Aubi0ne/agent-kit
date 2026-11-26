import pytest

from app.__main__ import main
from app.greeting import greet


def test_une_personne_nommee_est_saluee_par_son_nom() -> None:
    assert greet("Ada") == "Bonjour, Ada !"


def test_un_nom_vide_salue_le_monde() -> None:
    assert greet("  ") == "Bonjour, monde !"


def test_la_cli_salue_le_nom_passe_en_argument(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["Ada"]) == 0
    assert capsys.readouterr().out == "Bonjour, Ada !\n"
