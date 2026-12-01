"""Allowed accounts and vision model, managed by the administrators."""

from typing import get_args

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import accounts, config, vision_settings
from app.auth import administrator

router = APIRouter(prefix="/api/admin", dependencies=[Depends(administrator)])


class Accounts(BaseModel):
    admins: list[str]
    allowed: list[str]


class Account(BaseModel):
    email: str = Field(max_length=254)


def _listing() -> Accounts:
    admins = config.admin_emails()
    return Accounts(admins=sorted(admins), allowed=sorted(accounts.allowed_emails() - admins))


@router.get("/accounts")
def list_accounts() -> Accounts:
    return _listing()


@router.post("/accounts")
def add_account(account: Account) -> Accounts:
    email = account.email.strip().lower()
    name, at, domain = email.partition("@")
    if not (name and at and "." in domain) or "@" in domain or any(c.isspace() for c in email):
        raise HTTPException(422, "Not an email address.")
    accounts.allow(email)
    return _listing()


@router.delete("/accounts/{email}")
def remove_account(email: str) -> Accounts:
    accounts.revoke(email.lower())
    return _listing()


class Vision(vision_settings.Settings):
    """The settings in use, and what they can be."""

    # Whether the server has a key: without it the settings have no effect.
    enabled: bool
    models: list[str]
    efforts: list[str]


def _vision() -> Vision:
    return Vision(
        **vision_settings.load().model_dump(),
        enabled=bool(config.vision_api_key()),
        models=list(get_args(vision_settings.Model)),
        efforts=list(get_args(vision_settings.Effort)),
    )


@router.get("/vision")
def vision() -> Vision:
    return _vision()


@router.put("/vision")
def set_vision(settings: vision_settings.Settings) -> Vision:
    vision_settings.save(settings)
    return _vision()
