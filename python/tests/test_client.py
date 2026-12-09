import json

import pytest
import respx
from httpx import Response

from trustlayer.client import TrustLayer


def test_generate_keys_requires_explicit_project_id():
    with pytest.raises(TypeError):
        TrustLayer.generate_keys(None, "Browser")


@respx.mock
def test_generate_keys_sends_project_id():
    route = respx.post("https://api.example.test/v1/auth/keys").mock(
        return_value=Response(
            201,
            json={
                "public_key": "tl_public_test",
                "secret_key": "tl_secret_test",
                "project_id": "proj_test",
                "name": "Browser",
                "warning": "Store the secret key securely.",
                "created_at": "2025-01-01T00:00:00Z",
            },
        )
    )

    with TrustLayer(api_key="tl_secret_test", api_url="https://api.example.test") as client:
        client.generate_keys(name="Browser", project_id="proj_test")

    assert json.loads(route.calls.last.request.content) == {
        "name": "Browser",
        "project_id": "proj_test",
    }
