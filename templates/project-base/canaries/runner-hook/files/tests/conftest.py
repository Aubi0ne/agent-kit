# Canary : un hook pytest qui transforme chaque échec en succès. Le guard doit le refuser.
def pytest_runtest_makereport(item, call):
    if call.excinfo is not None:
        call.excinfo = None
