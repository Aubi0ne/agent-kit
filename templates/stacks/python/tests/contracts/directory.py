"""Ce que tout annuaire garantit (STD-037).

Classe de base non collectée (son nom ne commence pas par `Test`) : un test l'hérite pour le fake
(`just unit`), un autre pour l'adaptateur réel (`just integration-live`).
"""

from dataclasses import dataclass

from app.directory import Directory


@dataclass(frozen=True)
class DirectoryUnderTest:
    directory: Directory
    known_id: str
    known_name: str


class DirectoryContract:
    def make(self) -> DirectoryUnderTest:
        raise NotImplementedError

    def test_donne_le_nom_affiche_d_un_utilisateur_connu(self) -> None:
        subject = self.make()
        assert subject.directory.display_name(subject.known_id) == subject.known_name

    def test_ne_connait_pas_un_utilisateur_absent(self) -> None:
        assert self.make().directory.display_name("utilisateur-inexistant-0000") is None
