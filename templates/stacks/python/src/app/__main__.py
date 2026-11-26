import sys

from app.greeting import greet


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    sys.stdout.write(f"{greet(args[0] if args else '')}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
