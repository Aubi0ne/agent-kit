from app.greeting._lib.format import format_greeting


def greet(name: str) -> str:
    return format_greeting(name.strip() or "monde")


__all__ = ["greet"]
