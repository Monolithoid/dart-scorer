"""Google sign-in, and the session cookie that follows it.

The browser gets an ID token from Google; the server verifies it and answers
with a signed cookie holding the email. Only the public OAuth client ID is
configured: there is no client secret. Whether the account is still allowed is
checked at every request, so a removal applies at once.
"""

import os
import secrets
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from google.auth import exceptions
from google.auth.transport import requests
from google.oauth2 import id_token
from itsdangerous import BadSignature, TimestampSigner
from pydantic import BaseModel

from app import accounts, config

COOKIE = "session"
SESSION_SECONDS = 30 * 24 * 3600

router = APIRouter(prefix="/api/auth")


class User(BaseModel):
    email: str
    admin: bool


class Credential(BaseModel):
    credential: str


def _signer() -> TimestampSigner:
    """Signs with a key generated once and kept in the data directory."""
    path = config.data_dir() / "session.key"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f"session.key.{secrets.token_hex(4)}")
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as file:
            file.write(secrets.token_hex(32))
        try:
            # Never replaces a key written meanwhile by another request.
            os.link(temporary, path)
        except FileExistsError:
            pass
        finally:
            temporary.unlink()
    key = path.read_text().strip()
    if not key:
        raise RuntimeError(f"Empty session key: delete {path}")
    return TimestampSigner(key)


def _account(email: str) -> User | None:
    """The user with this email, if allowed."""
    if email in config.admin_emails():
        return User(email=email, admin=True)
    if email in accounts.allowed_emails():
        return User(email=email, admin=False)
    return None


def verified_email(credential: str) -> str:
    """The email of a Google ID token issued for this site."""
    client_id = config.google_client_id()
    if not client_id:
        raise HTTPException(503, "Google sign-in is not configured.")
    try:
        # Checks the signature, the expiry, the issuer and the audience.
        claims = id_token.verify_oauth2_token(credential, requests.Request(), client_id)
    except exceptions.TransportError as error:
        raise HTTPException(503, "Google is unreachable, try again.") from error
    except (ValueError, exceptions.GoogleAuthError) as error:
        raise HTTPException(401, "Invalid Google sign-in.") from error
    email = str(claims.get("email", "")).lower()
    # Google vouches for the owner of an address only for Gmail and for the
    # domains it hosts, which carry the "hd" claim.
    hosted = email.endswith("@gmail.com") or bool(claims.get("hd"))
    if claims.get("email_verified") is not True or not hosted:
        raise HTTPException(403, "Use a Gmail or Google Workspace account.")
    return email


def current_user(session: Annotated[str | None, Cookie()] = None) -> User:
    """Requires a session of an account that is still allowed."""
    if session:
        try:
            email = _signer().unsign(session, max_age=SESSION_SECONDS).decode()
        except BadSignature:
            pass
        else:
            if user := _account(email):
                return user
    raise HTTPException(401, "Sign in first.")


def administrator(user: Annotated[User, Depends(current_user)]) -> User:
    if not user.admin:
        raise HTTPException(403, "Administrators only.")
    return user


@router.get("/config")
def sign_in_config() -> dict[str, str]:
    return {"google_client_id": config.google_client_id()}


@router.post("/login")
def login(body: Credential, response: Response) -> User:
    email = verified_email(body.credential)
    user = _account(email)
    if not user:
        raise HTTPException(403, f"{email} is not allowed. Ask the administrator.")
    response.set_cookie(
        COOKIE,
        _signer().sign(email).decode(),
        max_age=SESSION_SECONDS,
        httponly=True,
        # Browsers also accept it over plain HTTP on localhost.
        secure=True,
        samesite="lax",
    )
    return user


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    response.delete_cookie(COOKIE, httponly=True, secure=True, samesite="lax")


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)]) -> User:
    return user
