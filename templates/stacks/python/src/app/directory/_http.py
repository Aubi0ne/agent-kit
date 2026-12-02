import http.client
import json
from http import HTTPStatus
from typing import cast
from urllib.parse import quote, urlsplit


class DirectoryError(Exception):
    """L'annuaire réel a répondu hors contrat (statut ou corps inattendu)."""

    def __init__(self, path: str, detail: str) -> None:
        super().__init__(f"annuaire : {path} → {detail}")


class HttpDirectory:
    """Adaptateur réel : `GET <base_url>/users/<id>` → `{"name": str}`, 404 si inconnu."""

    def __init__(self, base_url: str) -> None:
        url = urlsplit(base_url)
        if url.scheme not in {"http", "https"} or not url.netloc:
            raise DirectoryError(base_url, "URL http(s) attendue")
        self._url = url

    def display_name(self, user_id: str) -> str | None:
        path = f"{self._url.path.rstrip('/')}/users/{quote(user_id, safe='')}"
        connection_class = (
            http.client.HTTPSConnection if self._url.scheme == "https" else http.client.HTTPConnection
        )
        connection = connection_class(self._url.netloc, timeout=10)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            if response.status == HTTPStatus.NOT_FOUND:
                return None
            if response.status != HTTPStatus.OK:
                raise DirectoryError(path, f"statut {response.status}")
            body: object = json.loads(response.read())
        finally:
            connection.close()
        # Entrée externe validée au point d'entrée (STD-011).
        name = cast("dict[str, object]", body).get("name") if isinstance(body, dict) else None
        if not isinstance(name, str):
            raise DirectoryError(path, "réponse sans nom")
        return name
