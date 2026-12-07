"""Almacenamiento de fotos en Cloudflare R2 (API compatible con S3).

Las credenciales viven en variables de Railway; nunca en el repo.
Variables: R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
"""

import os
from functools import lru_cache

import boto3
from botocore.config import Config

PHOTO_URL_TTL_SECONDS = 3600


class StorageNotConfigured(RuntimeError):
    pass


def _setting(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise StorageNotConfigured(f"Falta la variable {name}.")
    return value


@lru_cache(maxsize=1)
def _client():
    account_id = _setting("R2_ACCOUNT_ID")
    return boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=_setting("R2_ACCESS_KEY_ID"),
        aws_secret_access_key=_setting("R2_SECRET_ACCESS_KEY"),
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )


def bucket_name() -> str:
    return _setting("R2_BUCKET")


def put_photo(key: str, data: bytes, content_type: str) -> None:
    _client().put_object(Bucket=bucket_name(), Key=key, Body=data, ContentType=content_type)


def delete_photo(key: str) -> None:
    # Borrar un objeto que ya no existe no es error en R2.
    _client().delete_object(Bucket=bucket_name(), Key=key)


def photo_url(key: str) -> str:
    return _client().generate_presigned_url(
        "get_object",
        Params={"Bucket": bucket_name(), "Key": key},
        ExpiresIn=PHOTO_URL_TTL_SECONDS,
    )
