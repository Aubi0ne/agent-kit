"""Propriétaire unique des variables d'environnement (STD-025).

`parse_env` valide une source injectée (`Mapping`), jamais lue en douce dans le code
métier : le point d'entrée passe `os.environ`, les tests passent un dictionnaire. Exemple
à adapter : déclarez vos variables, gardez les noms d'environnement en majuscules.
"""

from collections.abc import Mapping
from typing import Annotated

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, ValidationError


class Env(BaseModel):
    """Environnement parsé au démarrage : le type vient du modèle, jamais recopié."""

    model_config = ConfigDict(extra="ignore", frozen=True, populate_by_name=True)

    app_name: Annotated[
        str,
        Field(validation_alias=AliasChoices("APP_NAME", "app_name"), min_length=1),
    ] = "app"
    directory_url: Annotated[
        str | None,
        Field(
            validation_alias=AliasChoices("DIRECTORY_URL", "directory_url"),
            min_length=1,
        ),
    ] = None
    directory_known_id: Annotated[
        str | None,
        Field(
            validation_alias=AliasChoices("DIRECTORY_KNOWN_ID", "directory_known_id"),
            min_length=1,
        ),
    ] = None
    directory_known_name: Annotated[
        str | None,
        Field(
            validation_alias=AliasChoices("DIRECTORY_KNOWN_NAME", "directory_known_name"),
            min_length=1,
        ),
    ] = None


class InvalidEnvError(Exception):
    """Environnement invalide au démarrage : noms des variables fautives (STD-013)."""

    def __init__(self, variables: tuple[str, ...]) -> None:
        self.variables = variables
        super().__init__(f"Variables d'environnement invalides : {', '.join(variables)}")


def parse_env(source: Mapping[str, object]) -> Env:
    """Parse une source d'environnement.

    Lève `InvalidEnvError` nommant chaque variable invalide.
    """
    try:
        return Env.model_validate(source)
    except ValidationError as error:
        variables = tuple(
            dict.fromkeys(
                ".".join(str(part) for part in erreur["loc"]) or "source"
                for erreur in error.errors()
            )
        )
        raise InvalidEnvError(variables) from error
