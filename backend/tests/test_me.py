import os

# Antes de importar la app: SQLite temporal y modo desarrollo sin claves de Clerk.
os.environ["DATABASE_URL"] = "sqlite:///./test-mesalista.db"
os.environ["ENV"] = "development"
os.environ.pop("CLERK_PUBLISHABLE_KEY", None)
os.environ.pop("CLERK_JWT_KEY", None)
os.environ.pop("CLERK_JWKS_URL", None)
os.environ.pop("CLERK_ISSUER", None)

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

import pytest  # noqa: E402


@pytest.fixture(scope="module")
def client():
    # El contexto ejecuta el lifespan (crea las tablas) antes de las pruebas.
    with TestClient(app) as test_client:
        yield test_client


def test_health_responde_ok(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_me_requiere_sesion_fuera_de_desarrollo(client, monkeypatch):
    monkeypatch.setenv("ENV", "production")
    response = client.get("/me")
    assert response.status_code == 401


def test_me_crea_usuario_y_hogar_propio(client):
    response = client.get("/me", headers={"X-Dev-User": "usuario_prueba_1"})
    assert response.status_code == 200
    data = response.json()
    assert len(data["households"]) == 1
    assert data["households"][0]["name"] == "Mi mesa"
    again = client.get("/me", headers={"X-Dev-User": "usuario_prueba_1"}).json()
    assert again["id"] == data["id"]
    assert len(again["households"]) == 1


def test_me_rechaza_usuario_de_desarrollo_invalido(client):
    response = client.get("/me", headers={"X-Dev-User": "../etc"})
    assert response.status_code == 400
