import pytest

from app.config.env import InvalidEnvError, parse_env


class TestParseEnv:
    def test_source_vide_donne_les_defauts(self) -> None:
        env = parse_env({})
        assert env.app_name == "app"
        assert env.directory_url is None

    def test_variables_lues_depuis_la_source_injectee(self) -> None:
        env = parse_env({"APP_NAME": "demo", "DIRECTORY_URL": "https://annuaire.test"})
        assert env.app_name == "demo"
        assert env.directory_url == "https://annuaire.test"

    def test_variable_vide_est_invalide_et_nommee(self) -> None:
        with pytest.raises(InvalidEnvError) as erreur:
            parse_env({"APP_NAME": ""})
        assert erreur.value.variables == ("APP_NAME",)

    def test_variables_inconnues_ignorees(self) -> None:
        env = parse_env({"INCONNUE": "x", "APP_NAME": "demo"})
        assert env.app_name == "demo"

    def test_non_chaine_est_invalide_et_nommee(self) -> None:
        with pytest.raises(InvalidEnvError) as erreur:
            parse_env({"APP_NAME": 42})
        assert erreur.value.variables == ("APP_NAME",)
