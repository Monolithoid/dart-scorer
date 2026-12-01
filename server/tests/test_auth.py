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
        """Stands for Google: the credential is "email nonce", or names a failure."""
        assert audience == "client-id"
        if credential == "forged":
            raise ValueError("bad signature")
        if credential == "offline":
            raise exceptions.TransportError("no network")
        email, _, nonce = credential.partition(" ")
        return {
            "email": email,
            "nonce": nonce,
            "email_verified": not email.startswith("unverified"),
        }

    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", verify)


def browser() -> TestClient:
    # HTTPS, so that the secure cookie is sent back.
    return TestClient(app, base_url="https://testserver")


def sign_in(client: TestClient, email: str):
    """What the page does: gets a nonce, then sends a token carrying it."""
    nonce = client.get("/api/auth/config").json()["nonce"]
    # A named failure is sent as it is.
    credential = email if email in ("forged", "offline") else f"{email} {nonce}"
    return client.post("/api/auth/login", json={"credential": credential})


def signed_in(email: str) -> TestClient:
    client = browser()
    assert sign_in(client, email).status_code == 200
    return client


def test_config_gives_the_client_id() -> None:
    client = browser()
    response = client.get("/api/auth/config")

    assert response.json()["google_client_id"] == "client-id"
    assert len(response.json()["nonce"]) >= 32
    cookie = response.headers["set-cookie"].lower()
    assert all(flag in cookie for flag in ("httponly", "secure", "samesite=lax"))
    # A second tab gets the same nonce; another browser, another one.
    assert client.get("/api/auth/config").json() == response.json()
    assert browser().get("/api/auth/config").json() != response.json()


def test_admin_signs_in() -> None:
    client = browser()
    response = sign_in(client, "ADMIN@gmail.com")

    assert response.json() == {"email": ADMIN, "admin": True}
    cookie = response.headers["set-cookie"].lower()
    assert all(flag in cookie for flag in ("httponly", "secure", "samesite=lax"))
    assert client.get("/api/auth/me").json() == {"email": ADMIN, "admin": True}
    assert "nonce" not in client.cookies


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
    client = browser()
    response = sign_in(client, credential)

    assert response.status_code == status
    assert "session" not in client.cookies


def test_hosted_domain_signs_in(monkeypatch) -> None:
    monkeypatch.setenv("ADMIN_EMAILS", "boss@example.com")
    client = browser()
    claims = {
        "email": "boss@example.com",
        "email_verified": True,
        "hd": "example.com",
        "nonce": client.get("/api/auth/config").json()["nonce"],
    }
    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", lambda *_: claims)

    response = client.post("/api/auth/login", json={"credential": "token"})

    assert response.status_code == 200


def test_unconfigured_server_refuses_sign_in(monkeypatch) -> None:
    client = browser()
    nonce = client.get("/api/auth/config").json()["nonce"]
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    response = client.post("/api/auth/login", json={"credential": f"{ADMIN} {nonce}"})

    assert response.status_code == 503


def test_token_taken_from_another_browser_is_refused() -> None:
    victim, thief = browser(), browser()
    token = f"{ADMIN} {victim.get('/api/auth/config').json()['nonce']}"

    # Without a nonce, then with its own.
    assert thief.post("/api/auth/login", json={"credential": token}).status_code == 401
    thief.get("/api/auth/config")
    assert thief.post("/api/auth/login", json={"credential": token}).status_code == 401
    # An unsigned cookie carrying the right nonce is worth nothing.
    forger = browser()
    forger.cookies.set("nonce", token.split()[1])
    assert forger.post("/api/auth/login", json={"credential": token}).status_code == 401


def test_nonce_expires(monkeypatch) -> None:
    client = browser()
    nonce = client.get("/api/auth/config").json()["nonce"]
    monkeypatch.setattr(auth, "NONCE_SECONDS", -1)
    response = client.post("/api/auth/login", json={"credential": f"{ADMIN} {nonce}"})

    assert response.status_code == 401


def test_nonce_cookie_is_no_session(monkeypatch) -> None:
    client = browser()
    client.get("/api/auth/config")
    # Even if any signed value named an allowed account.
    monkeypatch.setattr(auth, "_account", lambda value: auth.User(email=value, admin=True))
    client.cookies.set("session", client.cookies["nonce"])

    assert client.get("/api/auth/me").status_code == 401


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
