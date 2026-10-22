from __future__ import annotations

import logging
from typing import Dict

from taaib_workbench.domain.models import ActorContext

logger = logging.getLogger(__name__)


class HostIdentityAdapter:
    """Production IdentityPort implementation for TAAIB platform."""

    def __init__(self, default_user: str = "platform-user", default_role: str = "operator") -> None:
        self.default_user = default_user
        self.default_role = default_role

    async def actor_from_headers(self, headers: Dict[str, str]) -> ActorContext:
        # Case-insensitive header lookup
        hdr = {k.lower(): v for k, v in headers.items()}

        user_id = (
            hdr.get("x-forwarded-user")
            or hdr.get("x-taaib-user-id")
            or hdr.get("x-forwarded-email")
            or hdr.get("x-forwarded-preferred-username")
        )
        display_name = (
            hdr.get("x-forwarded-preferred-username")
            or hdr.get("x-forwarded-user")
            or hdr.get("x-forwarded-email")
        )

        roles = []
        raw_roles = hdr.get("x-forwarded-groups") or hdr.get("x-taaib-roles")
        if raw_roles:
            roles = [r.strip() for r in raw_roles.split(",") if r.strip()]
        if not roles:
            roles = [self.default_role]

        return ActorContext(
            user_id=user_id or self.default_user,
            display_name=display_name or user_id or self.default_user,
            roles=roles,
        )
