import os

# Mismo entorno de prueba que test_me.py: SQLite temporal y modo desarrollo.
os.environ["DATABASE_URL"] = "sqlite:///./test-mesalista.db"
os.environ["ENV"] = "development"
os.environ.pop("CLERK_PUBLISHABLE_KEY", None)
os.environ.pop("CLERK_JWT_KEY", None)
os.environ.pop("CLERK_JWKS_URL", None)
os.environ.pop("CLERK_ISSUER", None)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import storage  # noqa: E402
from app.main import app  # noqa: E402

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100


class FakeR2:
    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put(self, key, data, content_type):
        self.objects[key] = (data, content_type)

    def url(self, key):
        return f"https://fake-r2.test/{key}?signed=1"


@pytest.fixture()
def fake_r2(monkeypatch):
    fake = FakeR2()
    monkeypatch.setattr(storage, "put_photo", fake.put)
    monkeypatch.setattr(storage, "photo_url", fake.url)
    return fake


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _subir(client, user, data=JPEG, content_type="image/jpeg"):
    return client.post(
        "/fotos",
        headers={"X-Dev-User": user},
        files={"archivo": ("foto.jpg", data, content_type)},
    )


def test_subir_foto_guarda_en_el_hogar_del_usuario(client, fake_r2):
    response = _subir(client, "usuario_foto_1")
    assert response.status_code == 201
    body = response.json()
    assert body["key"].startswith(body["household_id"] + "/")
    assert body["key"].endswith(".jpg")
    assert fake_r2.objects[body["key"]] == (JPEG, "image/jpeg")


def test_leer_foto_de_mi_hogar_devuelve_url(client, fake_r2):
    key = _subir(client, "usuario_foto_2").json()["key"]
    hogar_id, nombre = key.split("/", 1)
    response = client.get(f"/fotos/{hogar_id}/{nombre}", headers={"X-Dev-User": "usuario_foto_2"})
    assert response.status_code == 200
    assert response.json()["url"].startswith("https://fake-r2.test/")


def test_leer_foto_de_otro_hogar_no_se_permite(client, fake_r2):
    key = _subir(client, "usuario_foto_3").json()["key"]
    hogar_id, nombre = key.split("/", 1)
    response = client.get(f"/fotos/{hogar_id}/{nombre}", headers={"X-Dev-User": "usuario_foto_otro"})
    assert response.status_code == 404


def test_subir_rechaza_tipo_no_permitido(client, fake_r2):
    response = _subir(client, "usuario_foto_4", data=b"GIF89a", content_type="image/gif")
    assert response.status_code == 415
    assert fake_r2.objects == {}


def test_subir_rechaza_foto_mayor_de_5_mb(client, fake_r2):
    grande = b"0" * (5 * 1024 * 1024 + 1)
    response = _subir(client, "usuario_foto_5", data=grande)
    assert response.status_code == 413


def test_subir_requiere_sesion_fuera_de_desarrollo(client, fake_r2, monkeypatch):
    monkeypatch.setenv("ENV", "production")
    response = client.post("/fotos", files={"archivo": ("foto.jpg", JPEG, "image/jpeg")})
    assert response.status_code == 401


def test_subir_sin_configuracion_de_r2_responde_503(client, monkeypatch):
    monkeypatch.delenv("R2_ACCOUNT_ID", raising=False)
    response = _subir(client, "usuario_foto_6")
    assert response.status_code == 503


def test_subida_cruda_guarda_la_foto_en_el_hogar(client, fake_r2):
    response = client.post(
        "/fotos/subida",
        headers={"X-Dev-User": "usuario_foto_cruda", "Content-Type": "image/jpeg", "X-Nombre": "mi%20foto.jpg"},
        content=JPEG,
    )
    assert response.status_code == 201
    body = response.json()
    assert body["key"].startswith(body["household_id"] + "/")
    assert body["key"] in fake_r2.objects


def test_subida_cruda_rechaza_tipo_no_permitido(client, fake_r2):
    response = client.post(
        "/fotos/subida",
        headers={"X-Dev-User": "usuario_foto_cruda", "Content-Type": "video/mp4"},
        content=JPEG,
    )
    assert response.status_code == 415
