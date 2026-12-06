import os
from pathlib import Path

# Se ejecuta antes que cualquier prueba: base SQLite nueva en cada corrida y modo desarrollo.
_TEST_DB = Path(__file__).resolve().parent.parent / "test-mesalista.db"
if _TEST_DB.exists():
    _TEST_DB.unlink()

os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB.as_posix()}"
os.environ["ENV"] = "development"
for name in ("CLERK_PUBLISHABLE_KEY", "CLERK_JWT_KEY", "CLERK_JWKS_URL", "CLERK_ISSUER"):
    os.environ.pop(name, None)
