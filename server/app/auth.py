"""Google sign-in, and the session cookie that follows it.

The browser gets an ID token from Google; the server verifies it and answers
with a signed cookie holding the email. Only the public OAuth client ID is
configured: there is no client secret. The token must carry the nonce that the
server gave to this browser, so a token taken elsewhere opens no session. Whether the account is still allowed is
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
NONCE_COOKIE = "nonce"
# Time left to sign in once the sign-in screen is shown.
NONCE_SECONDS = 3600

router = APIRouter(prefix="/api/auth")


class User(BaseModel):
    email: str
    admin: bool


class SignInConfig(BaseModel):
    google_client_id: str
    nonce: str


class Credential(BaseModel):
    credential: str


def _signer(purpose: str) -> TimestampSigner:
    """Signs with a key generated once and kept in the data directory.

    A value signed for one purpose is not accepted for another.
    """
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
    return TimestampSigner(key, salt=purpose)


def _signed(value: str | None, purpose: str, max_age: int) -> str | None:
    """The value of a cookie, if signed by this server and not expired."""
    if not value:
        return None
    try:
        return _signer(purpose).unsign(value, max_age=max_age).decode()
    except BadSignature:
        return None


def _set_cookie(response: Response, name: str, value: str, purpose: str, max_age: int) -> None:
    response.set_cookie(
        name,
        _signer(purpose).sign(value).decode(),
        max_age=max_age,
        httponly=True,
        # Browsers also accept it over plain HTTP on localhost.
        secure=True,
        samesite="lax",
    )


def _delete_cookie(response: Response, name: str) -> None:
    response.delete_cookie(name, httponly=True, secure=True, samesite="lax")


def _account(email: str) -> User | None:
    """The user with this email, if allowed."""
    if email in config.admin_emails():
        return User(email=email, admin=True)
    if email in accounts.allowed_emails():
        return User(email=email, admin=False)
    return None


def verified_email(credential: str, nonce: str) -> str:
    """The email of a Google ID token issued for this site and this nonce."""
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
    if claims.get("nonce") != nonce:
        raise HTTPException(401, "Invalid Google sign-in.")
    email = str(claims.get("email", "")).lower()
    # Google vouches for the owner of an address only for Gmail and for the
    # domains it hosts, which carry the "hd" claim.
    hosted = email.endswith("@gmail.com") or bool(claims.get("hd"))
    if claims.get("email_verified") is not True or not hosted:
        raise HTTPException(403, "Use a Gmail or Google Workspace account.")
    return email


def current_user(session: Annotated[str | None, Cookie()] = None) -> User:
    """Requires a session of an account that is still allowed."""
    email = _signed(session, "session", SESSION_SECONDS)
    if email and (user := _account(email)):
        return user
    raise HTTPException(401, "Sign in first.")


def administrator(user: Annotated[User, Depends(current_user)]) -> User:
    if not user.admin:
        raise HTTPException(403, "Administrators only.")
    return user


@router.get("/config")
def sign_in_config(
    response: Response, nonce: Annotated[str | None, Cookie()] = None
) -> SignInConfig:
    client_id = config.google_client_id()
    if not client_id:
        return SignInConfig(google_client_id="", nonce="")
    # Kept if still valid, so that a second tab does not spoil the first.
    value = _signed(nonce, "nonce", NONCE_SECONDS) or secrets.token_urlsafe(24)
    _set_cookie(response, NONCE_COOKIE, value, "nonce", NONCE_SECONDS)
    return SignInConfig(google_client_id=client_id, nonce=value)


@router.post("/login")
def login(
    body: Credential, response: Response, nonce: Annotated[str | None, Cookie()] = None
) -> User:
    expected = _signed(nonce, "nonce", NONCE_SECONDS)
    if not expected:
        raise HTTPException(401, "The sign-in page has expired.")
    email = verified_email(body.credential, expected)
    user = _account(email)
    if not user:
        raise HTTPException(403, f"{email} is not allowed. Ask the administrator.")
    _set_cookie(response, COOKIE, email, "session", SESSION_SECONDS)
    # One nonce, one session.
    _delete_cookie(response, NONCE_COOKIE)
    return user


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    _delete_cookie(response, COOKIE)


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)]) -> User:
    return user
