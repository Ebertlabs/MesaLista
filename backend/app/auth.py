"""Sesión de Clerk: FastAPI verifica la firma del JWT; no emite tokens.

Adaptado de planner/backend/app/auth.py. En desarrollo sin claves de Clerk se acepta
el encabezado X-Dev-User; en cualquier otro entorno se exige un token válido.
"""

import base64
import os
import re
from functools import lru_cache

import jwt
from fastapi import HTTPException, Request
from jwt import PyJWKClient

from app.config import cors_origins, is_dev_environment

_DEV_USER = re.compile(r"[A-Za-z0-9_-]{1,80}")


def clerk_issuer() -> str | None:
    explicit = os.getenv("CLERK_ISSUER", "").strip().rstrip("/")
    if explicit:
        return explicit
    issuer = _issuer_from_publishable_key(os.getenv("CLERK_PUBLISHABLE_KEY", ""))
    return issuer


def clerk_configured() -> bool:
    return bool(os.getenv("CLERK_JWT_KEY", "").strip() or os.getenv("CLERK_JWKS_URL", "").strip() or clerk_issuer())


def require_clerk_id(request: Request) -> str:
    """Devuelve el `sub` del token de Clerk, o el usuario de desarrollo si corresponde."""
    if clerk_configured():
        token = _bearer(request)
        if not token:
            raise HTTPException(status_code=401, detail="Inicia sesión para continuar.")
        return verify_clerk_token(token)
    if is_dev_environment():
        raw = request.headers.get("x-dev-user", "dev_local").strip() or "dev_local"
        if _DEV_USER.fullmatch(raw) is None:
            raise HTTPException(status_code=400, detail="Usuario de desarrollo inválido.")
        return raw
    raise HTTPException(status_code=401, detail="Inicia sesión para continuar.")


def verify_clerk_token(token: str) -> str:
    issuer = clerk_issuer()
    decode_options = {"verify_aud": False, "require": ["exp", "sub"]}
    decode_kwargs: dict = {}
    if issuer:
        decode_kwargs["issuer"] = issuer
    else:
        decode_options["verify_iss"] = False
    try:
        payload = jwt.decode(
            token,
            _signing_key(token),
            algorithms=["RS256"],
            leeway=30,
            options=decode_options,
            **decode_kwargs,
        )
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Sesión inválida.") from exc
    azp = payload.get("azp")
    if isinstance(azp, str) and azp.rstrip("/") not in {origin.rstrip("/") for origin in cors_origins()}:
        raise HTTPException(status_code=401, detail="Sesión inválida.")
    subject = payload.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise HTTPException(status_code=401, detail="Sesión inválida.")
    return subject


def _signing_key(token: str):
    pem = os.getenv("CLERK_JWT_KEY", "").strip()
    if pem:
        return pem
    return _jwks_client().get_signing_key_from_jwt(token).key


def _jwks_client() -> PyJWKClient:
    url = os.getenv("CLERK_JWKS_URL", "").strip()
    if not url:
        issuer = clerk_issuer()
        if not issuer:
            raise HTTPException(status_code=401, detail="Sesión inválida.")
        url = f"{issuer}/.well-known/jwks.json"
    return _cached_jwks(url)


@lru_cache(maxsize=4)
def _cached_jwks(url: str) -> PyJWKClient:
    return PyJWKClient(url)


def _bearer(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return None
    token = header[7:].strip()
    return token or None


def _issuer_from_publishable_key(key: str) -> str | None:
    key = key.strip()
    if not key.startswith("pk_"):
        return None
    encoded = key.split("_", 2)[-1]
    padded = encoded + "=" * ((4 - len(encoded) % 4) % 4)
    for decoder in (base64.b64decode, base64.urlsafe_b64decode):
        try:
            host = decoder(padded).decode("utf-8").strip().rstrip("$")
        except (ValueError, UnicodeDecodeError):
            continue
        if host and " " not in host and "." in host:
            return f"https://{host}"
    return None
