"""Identifiant utilisateur marqué, produit uniquement par le parse à la frontière (STD-011).

`UserId` est un `NewType` sur `str` : pyright refuse une `str` brute là où un `UserId` est
attendu (canary `user-id-brand`). La validation runtime (`min_length=1`) vit dans le schéma
Pydantic derrière `parse_user_id` ; `Annotated` seul ne créerait pas un type distinct pour
le vérifieur, d'où la combinaison `NewType` + `TypeAdapter`.
"""

from typing import Annotated, NewType

from pydantic import Field, StrictStr, TypeAdapter, ValidationError

UserId = NewType("UserId", str)

_user_id_adapter = TypeAdapter(Annotated[StrictStr, Field(min_length=1)])


class InvalidUserIdError(Exception):
    """Identifiant utilisateur invalide : chaîne vide ou valeur non-chaîne."""

    def __init__(self) -> None:
        super().__init__("identifiant utilisateur invalide : chaîne non vide attendue")


def parse_user_id(value: str) -> UserId:
    """Parse une chaîne à la frontière et produit le `UserId` marqué."""
    try:
        validated = _user_id_adapter.validate_python(value)
    except ValidationError as error:
        raise InvalidUserIdError from error
    return UserId(validated)
