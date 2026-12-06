"""Configuración por variables de entorno. Los secretos viven en Railway, nunca en el repo."""

import os


def environment() -> str:
    return os.getenv("ENV", "production").strip().lower()


def is_dev_environment() -> bool:
    return environment() == "development"


def database_url() -> str:
    # En desarrollo local sin Docker se usa SQLite; en Railway, DATABASE_URL apunta a Postgres.
    url = os.getenv("DATABASE_URL", "sqlite:///./mesalista-dev.db").strip()
    # Railway entrega postgresql://; usamos el driver psycopg 3 instalado.
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def cors_origins() -> list[str]:
    raw = os.getenv(
        "FRONTEND_ORIGINS",
        "https://mesalista.ebertlast.com,http://localhost:8000,http://127.0.0.1:8000",
    )
    return [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
