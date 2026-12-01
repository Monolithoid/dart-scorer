import pytest
from fastapi.testclient import TestClient
from google.auth import exceptions

from app import auth
from app.main import app

ADMIN = "admin@gmail.com"
PLAYER = "player@gmail.com"


@pytest.fixture(autouse=True)
def settings(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "client-id")
    monkeypatch.setenv("ADMIN_EMAILS", " Admin@gmail.com ,")

    def verify(credential, request, audience):
        """Stands for Google: the credential is the email, or names a failure."""
        assert audience == "client-id"
        if credential == "forged":
            raise ValueError("bad signature")
        if credential == "offline":
            raise exceptions.TransportError("no network")
        return {"email": credential, "email_verified": not credential.startswith("unverified")}

    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", verify)


def browser() -> TestClient:
    # HTTPS, so that the secure cookie is sent back.
    return TestClient(app, base_url="https://testserver")


def signed_in(email: str) -> TestClient:
    client = browser()
    assert client.post("/api/auth/login", json={"credential": email}).status_code == 200
    return client


def test_config_gives_the_client_id() -> None:
    assert browser().get("/api/auth/config").json() == {"google_client_id": "client-id"}


def test_admin_signs_in() -> None:
    client = browser()
    response = client.post("/api/auth/login", json={"credential": "ADMIN@gmail.com"})

    assert response.json() == {"email": ADMIN, "admin": True}
    cookie = response.headers["set-cookie"].lower()
    assert all(flag in cookie for flag in ("httponly", "secure", "samesite=lax"))
    assert client.get("/api/auth/me").json() == {"email": ADMIN, "admin": True}


@pytest.mark.parametrize(
    ("credential", "status"),
    [
        (PLAYER, 403),
        ("forged", 401),
        ("offline", 503),
        ("unverified@gmail.com", 403),
        ("someone@example.com", 403),
    ],
)
def test_refused_sign_in(monkeypatch, credential: str, status: int) -> None:
    monkeypatch.setenv("ADMIN_EMAILS", "unverified@gmail.com,someone@example.com")
    response = browser().post("/api/auth/login", json={"credential": credential})

    assert response.status_code == status
    assert "set-cookie" not in response.headers


def test_hosted_domain_signs_in(monkeypatch) -> None:
    monkeypatch.setenv("ADMIN_EMAILS", "boss@example.com")
    claims = {"email": "boss@example.com", "email_verified": True, "hd": "example.com"}
    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", lambda *_: claims)

    assert signed_in("boss@example.com")


def test_unconfigured_server_refuses_sign_in(monkeypatch) -> None:
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    response = browser().post("/api/auth/login", json={"credential": ADMIN})

    assert response.status_code == 503


@pytest.mark.parametrize("cookie", [None, ADMIN, f"{ADMIN}.AAAAAA.forged"])
def test_no_session_without_a_signed_cookie(cookie: str | None) -> None:
    client = browser()
    if cookie:
        client.cookies.set("session", cookie)

    assert client.get("/api/auth/me").status_code == 401


def test_session_expires(monkeypatch) -> None:
    client = signed_in(ADMIN)
    monkeypatch.setattr(auth, "SESSION_SECONDS", -1)

    assert client.get("/api/auth/me").status_code == 401


def test_sign_out() -> None:
    client = signed_in(ADMIN)

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_admin_allows_then_removes_an_account(tmp_path) -> None:
    admin = signed_in(ADMIN)
    added = admin.post("/api/admin/accounts", json={"email": " Player@gmail.com "})
    assert added.json() == {"admins": [ADMIN], "allowed": [PLAYER]}

    player = signed_in(PLAYER)
    assert player.get("/api/auth/me").json() == {"email": PLAYER, "admin": False}

    removed = admin.delete(f"/api/admin/accounts/{PLAYER}")
    assert removed.json() == {"admins": [ADMIN], "allowed": []}
    # The session opened before the removal is worth nothing any more.
    assert player.get("/api/auth/me").status_code == 401
    assert (tmp_path / "session.key").stat().st_mode & 0o777 == 0o600


def test_former_admin_loses_the_session(monkeypatch) -> None:
    client = signed_in(ADMIN)
    monkeypatch.setenv("ADMIN_EMAILS", "")

    assert client.get("/api/auth/me").status_code == 401


@pytest.mark.parametrize("email", ["", "player", "a@b", "a b@gmail.com", "a@@gmail.com"])
def test_not_an_email(email: str) -> None:
    response = signed_in(ADMIN).post("/api/admin/accounts", json={"email": email})

    assert response.status_code == 422


def test_form_cannot_add_an_account() -> None:
    """What another site could send without the browser asking the server first."""
    response = signed_in(ADMIN).post(
        "/api/admin/accounts",
        content=f'{{"email": "{PLAYER}"}}',
        headers={"content-type": "text/plain"},
    )

    assert response.status_code == 422


def test_administration_is_closed() -> None:
    admin_calls = [
        ("get", "/api/admin/accounts"),
        ("post", "/api/admin/accounts"),
        ("delete", f"/api/admin/accounts/{PLAYER}"),
    ]
    signed_in(ADMIN).post("/api/admin/accounts", json={"email": PLAYER})
    visitor, player = browser(), signed_in(PLAYER)

    for method, path in admin_calls:
        assert visitor.request(method, path).status_code == 401
        assert player.request(method, path).status_code == 403
    assert visitor.get("/openapi.json").status_code == 404
