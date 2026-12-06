"""nube: menús, fotos, invitaciones y enlaces para compartir

Revision ID: b7c2d9e41f03
Revises: 14a1ce0a5954
Create Date: 2026-12-07 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7c2d9e41f03'
down_revision: Union[str, Sequence[str], None] = '14a1ce0a5954'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('active_household_id', sa.String(length=36), nullable=True))

    op.create_table('menus',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('household_id', sa.String(length=36), nullable=False),
    sa.Column('kind', sa.String(length=12), nullable=False),
    sa.Column('data', sa.Text(), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('deleted', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_menus_household_id'), 'menus', ['household_id'], unique=False)
    op.create_index(op.f('ix_menus_updated_at'), 'menus', ['updated_at'], unique=False)

    op.create_table('menu_photos',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('household_id', sa.String(length=36), nullable=False),
    sa.Column('key', sa.String(length=200), nullable=False),
    sa.Column('name', sa.String(length=200), nullable=False),
    sa.Column('content_type', sa.String(length=40), nullable=False),
    sa.Column('size', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('household_id', 'key', name='uq_menu_photo_household_key')
    )
    op.create_index(op.f('ix_menu_photos_household_id'), 'menu_photos', ['household_id'], unique=False)
    op.create_index(op.f('ix_menu_photos_key'), 'menu_photos', ['key'], unique=False)

    op.create_table('household_invites',
    sa.Column('code', sa.String(length=40), nullable=False),
    sa.Column('household_id', sa.String(length=36), nullable=False),
    sa.Column('created_by', sa.String(length=36), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ),
    sa.PrimaryKeyConstraint('code')
    )
    op.create_index(op.f('ix_household_invites_household_id'), 'household_invites', ['household_id'], unique=False)

    op.create_table('menu_shares',
    sa.Column('code', sa.String(length=40), nullable=False),
    sa.Column('menu_id', sa.String(length=36), nullable=False),
    sa.Column('household_id', sa.String(length=36), nullable=False),
    sa.Column('created_by', sa.String(length=36), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ),
    sa.PrimaryKeyConstraint('code')
    )
    op.create_index(op.f('ix_menu_shares_menu_id'), 'menu_shares', ['menu_id'], unique=False)
    op.create_index(op.f('ix_menu_shares_household_id'), 'menu_shares', ['household_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_menu_shares_household_id'), table_name='menu_shares')
    op.drop_index(op.f('ix_menu_shares_menu_id'), table_name='menu_shares')
    op.drop_table('menu_shares')
    op.drop_index(op.f('ix_household_invites_household_id'), table_name='household_invites')
    op.drop_table('household_invites')
    op.drop_index(op.f('ix_menu_photos_key'), table_name='menu_photos')
    op.drop_index(op.f('ix_menu_photos_household_id'), table_name='menu_photos')
    op.drop_table('menu_photos')
    op.drop_index(op.f('ix_menus_updated_at'), table_name='menus')
    op.drop_index(op.f('ix_menus_household_id'), table_name='menus')
    op.drop_table('menus')
    op.drop_column('users', 'active_household_id')
