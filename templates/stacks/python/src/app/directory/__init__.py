"""Annuaire : un service externe d'exemple (STD-037).

Le port est l'interface publique ; l'adaptateur HTTP parle au vrai service, le fake
(`app.directory.fake`) le remplace partout ailleurs. Une même suite de contrat
(`tests/contracts/directory.py`) les vérifie tous les deux. L'identifiant est un type
marqué produit par le parse (`user_id`) ; la réponse HTTP est lue par un schéma
Pydantic (`_http`, ADR 0002).
"""

from typing import Protocol

from app.directory._http import DirectoryError, HttpDirectory
from app.directory.user_id import InvalidUserIdError, UserId, parse_user_id


class Directory(Protocol):
    def display_name(self, user_id: str) -> str | None:
        """Nom affiché d'un utilisateur, `None` s'il est inconnu."""
        ...


__all__ = [
    "Directory",
    "DirectoryError",
    "HttpDirectory",
    "InvalidUserIdError",
    "UserId",
    "parse_user_id",
]
