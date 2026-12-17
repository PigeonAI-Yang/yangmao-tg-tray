"""Account registry helpers on top of db.Database."""

from __future__ import annotations

import os
from dataclasses import dataclass

from .db import Database


@dataclass
class AccountRow:
    user_id: int
    session_path: str
    phone: str | None
    username: str | None
    first_name: str | None
    login_at: str | None
    last_msg_at: str | None
    new_today: int

    @property
    def display_name(self) -> str:
        return self.first_name or self.username or self.phone or str(self.user_id)

    @property
    def ident(self) -> str:
        if self.username:
            return f"@{self.username}"
        if self.phone:
            return f"+{self.phone}"
        return str(self.user_id)


def session_path_for(accounts_dir: str, user_id: int | str) -> str:
    return os.path.join(accounts_dir, f"{user_id}.session")


def register_login(db: Database, accounts_dir: str, info: dict) -> AccountRow:
    """Persist a fresh login result into the accounts table."""
    path = session_path_for(accounts_dir, info["user_id"])
    db.upsert_account(
        user_id=info["user_id"],
        session_path=path,
        phone=info.get("phone"),
        username=info.get("username"),
        first_name=info.get("first_name"),
    )
    return AccountRow(**db.get_account(info["user_id"]))


def list_accounts(db: Database) -> list[AccountRow]:
    return [AccountRow(**r) for r in db.list_accounts()]


def remove_account(db: Database, user_id: int, delete_session: bool = False) -> None:
    acc = db.get_account(user_id)
    db.delete_account(user_id)
    if delete_session and acc and os.path.exists(acc["session_path"]):
        for suffix in ("", "-journal"):
            p = acc["session_path"] + suffix
            if os.path.exists(p):
                os.remove(p)
