"""papelera de menús: fecha de borrado

Revision ID: c4d8e2a71b95
Revises: b7c2d9e41f03
Create Date: 2026-12-07 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4d8e2a71b95'
down_revision: Union[str, Sequence[str], None] = 'b7c2d9e41f03'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('menus', sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True))
    # Los menús que ya estaban borrados entran a la papelera con la fecha de su último cambio.
    op.execute(sa.text("UPDATE menus SET deleted_at = updated_at WHERE deleted = :d").bindparams(d=True))


def downgrade() -> None:
    op.drop_column('menus', 'deleted_at')
