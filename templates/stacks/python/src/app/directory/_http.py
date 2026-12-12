import http.client
import json
from http import HTTPStatus
from urllib.parse import quote, urlsplit

from pydantic import BaseModel, ConfigDict, ValidationError

from app.directory.user_id import parse_user_id


class _UserResponse(BaseModel):
    """Réponse de l'annuaire lue par un schéma à la frontière (STD-011).

    Le type manipulé vient du modèle, jamais d'une recopie à la main. `strict` refuse les
    coercitions silencieuses, `frozen` fige la réponse parsée, `extra="ignore"` écarte les
    champs inconnus (parité du strip de zod côté TS).
    """

    model_config = ConfigDict(extra="ignore", frozen=True, strict=True)

    name: str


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
        parsed_id = parse_user_id(user_id)
        path = f"{self._url.path.rstrip('/')}/users/{quote(parsed_id, safe='')}"
        connection_class = (
            http.client.HTTPSConnection
            if self._url.scheme == "https"
            else http.client.HTTPConnection
        )
        connection = connection_class(self._url.netloc, timeout=10)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            if response.status == HTTPStatus.NOT_FOUND:
                return None
            if response.status != HTTPStatus.OK:
                raise DirectoryError(path, f"statut {response.status}")
            raw = response.read()
        finally:
            connection.close()
        # Entrée externe validée par un schéma au point d'entrée (STD-011).
        try:
            payload: object = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise DirectoryError(path, "corps non JSON") from error
        try:
            parsed = _UserResponse.model_validate(payload)
        except ValidationError as error:
            champs = ", ".join(
                ".".join(str(part) for part in erreur["loc"]) or "réponse"
                for erreur in error.errors()
            )
            raise DirectoryError(path, f"réponse hors schéma ({champs})") from error
        return parsed.name
