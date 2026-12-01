"""Management of the allowed accounts, for the administrators."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import accounts, config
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
