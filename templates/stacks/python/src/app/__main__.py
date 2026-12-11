import os
import sys

from app.config.env import parse_env
from app.greeting import greet


def main(argv: list[str] | None = None) -> int:
    # L'environnement est validé une fois, au démarrage, par le module propriétaire
    # (STD-025) : invalide, l'app ne démarre pas.
    parse_env(os.environ)
    args = sys.argv[1:] if argv is None else argv
    sys.stdout.write(f"{greet(args[0] if args else '')}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
