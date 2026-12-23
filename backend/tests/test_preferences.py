import pytest
from pydantic import ValidationError

from app.auth.schemas import PreferencesRequest, UserResponse


def test_theme_preference_accepts_only_system_light_or_dark():
    for value in ("system", "light", "dark"):
        assert PreferencesRequest(theme=value).theme == value
    with pytest.raises(ValidationError):
        PreferencesRequest(theme="blue")


def test_profile_carries_the_theme_and_defaults_to_system():
    assert UserResponse.model_fields["theme"].default == "system"


def test_preferences_endpoint_is_registered():
    from app.main import app

    assert "put" in app.openapi()["paths"]["/api/v1/auth/me/preferences"]
