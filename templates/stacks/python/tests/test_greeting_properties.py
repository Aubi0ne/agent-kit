import re

from hypothesis import given, settings
from hypothesis import strategies as st

from app.greeting import greet

# Invariants de greet sur des noms arbitraires (STD-039). Exploration dérandomisée : un échec se
# rejoue tel quel (STD-032), sans base d'exemples locale.
deterministic = settings(derandomize=True, database=None, max_examples=200)
blanks = st.text(alphabet=" \t\n")


@deterministic
@given(st.text(), blanks, blanks)
def test_des_blancs_autour_du_nom_ne_changent_pas_la_salutation(name: str, before: str, after: str) -> None:
    assert greet(f"{before}{name}{after}") == greet(name)


@deterministic
@given(st.text())
def test_toute_salutation_est_une_phrase_complete(name: str) -> None:
    assert re.fullmatch(r"Bonjour, \S.* !", greet(name), flags=re.DOTALL)
