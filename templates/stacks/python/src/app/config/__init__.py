"""Configuration : l'environnement est lu, validé et parsé ici, une seule fois (STD-025).

Le point d'entrée injecte la source (`os.environ`), ce module la valide par schéma et
expose le type parsé ; aucun autre module ne lit de variable d'environnement.
"""

from app.config.env import Env, InvalidEnvError, parse_env

__all__ = ["Env", "InvalidEnvError", "parse_env"]
