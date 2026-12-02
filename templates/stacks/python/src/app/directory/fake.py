from collections.abc import Mapping


class FakeDirectory:
    """Le seul fake de l'annuaire (STD-037), en mémoire.

    Vérifié par la même suite de contrat que l'adaptateur réel.
    """

    def __init__(self, users: Mapping[str, str]) -> None:
        self._users = dict(users)

    def display_name(self, user_id: str) -> str | None:
        return self._users.get(user_id)
