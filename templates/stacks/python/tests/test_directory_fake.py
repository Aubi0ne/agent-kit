from app.directory.fake import FakeDirectory
from tests.contracts.directory import DirectoryContract, DirectoryUnderTest


class TestAnnuaireEnMemoire(DirectoryContract):
    def make(self) -> DirectoryUnderTest:
        return DirectoryUnderTest(FakeDirectory({"ada": "Ada Lovelace"}), "ada", "Ada Lovelace")
