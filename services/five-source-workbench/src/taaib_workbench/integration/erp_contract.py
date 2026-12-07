"""Source-5 wire contracts; no deployment credentials or inferred source authority."""
from __future__ import annotations

from typing import Any, Literal
import re

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, model_validator

CONTRACT_VERSION = "1.1"
ERP_RELEASE = "8.5.2"
SOURCE_TYPE = "ERP_BUSINESS_OPERATING_REALITY"
BUSINESS_KEYS = frozenset({"sku", "assetKey", "productionRunKey", "scenarioId", "documentKey", "projectKey"})
Posture = Literal["INDEX", "LIVE", "PROHIBITED"]
Reality = Literal["ACTUAL", "HISTORICAL", "PLANNED", "PROJECTED", "COMMITTED", "HYPOTHETICAL"]


class ERPError(Exception):
    """Only this fixed code may leave the ERP boundary, never an upstream body."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class DocumentBinding(BaseModel):
    """Reviewed link from a local content version to an ERP governance record."""
    model_config = ConfigDict(extra="forbid", frozen=True)
    document_key: str = Field(min_length=1, max_length=200, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    version_label: str = Field(min_length=1, max_length=200, pattern=r"\S")
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class Binding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    tenant_id: str = Field(min_length=1, max_length=200, pattern=r"\S")
    vcpps_id: str = Field(min_length=1, max_length=200, pattern=r"\S")
    deployment_code: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
    base_url: str = "https://erp.tiemac.com/api/external/v1/intelligence/rag"
    api_key: SecretStr = Field(repr=False, exclude=True)
    business_keys: dict[str, str] = Field(default_factory=dict)
    # A saved workflow must have an explicit mapping; never borrow a different run's SKU.
    run_business_keys: dict[str, dict[str, str]] = Field(default_factory=dict)
    capability_resources: dict[str, list[str]] = Field(default_factory=dict)
    allowed_fields: dict[str, list[str]] = Field(default_factory=dict)
    document_bindings: dict[str, DocumentBinding] = Field(default_factory=dict, max_length=1000)
    callbacks_enabled: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def validate_binding(self):
        from urllib.parse import urlsplit
        url = urlsplit(self.base_url)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.query or url.fragment or url.path.rstrip("/") != "/api/external/v1/intelligence/rag"):
            raise ValueError("ERP requires a credential-free HTTPS Source-5 base URL")
        if not self.api_key.get_secret_value().strip():
            raise ValueError("ERP binding credential is required")
        if any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,199}", key) for key in self.document_bindings):
            raise ValueError("Invalid local document ID in ERP governance mapping")
        for keys in [self.business_keys, *self.run_business_keys.values()]:
            if set(keys) - BUSINESS_KEYS or any(
                not value.strip() or len(value) > 200 or any(ord(c) < 32 for c in value)
                or value in {".", ".."} for value in keys.values()
            ):
                raise ValueError("Invalid server-side ERP business-key mapping")
        for codes in self.capability_resources.values():
            if not 1 <= len(codes) <= 12 or len(set(codes)) != len(codes):
                raise ValueError("ERP resource selections must contain 1-12 distinct codes")
        for fields in self.allowed_fields.values():
            if len(fields) > 50 or any(not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,79}", value) for value in fields):
                raise ValueError("Invalid ERP field allowlist")
        return self


class Versioned(BaseModel):
    status: bool = Field(strict=True)
    contractVersion: Literal["1.1"]
    erpRelease: Literal["8.5.2"]

    @model_validator(mode="after")
    def successful(self):
        if self.status is not True:
            raise ValueError("ERP did not confirm success")
        return self


class Handshake(Versioned):
    sourceType: Literal["ERP_BUSINESS_OPERATING_REALITY"]
    capabilities: list[str]
    serviceName: str = Field(min_length=1)
    serverTime: AwareDatetime


class Resource(BaseModel):
    code: str = Field(min_length=1)
    posture: Posture
    freshnessBudgetSeconds: int = Field(ge=0, strict=True)


class Resources(Versioned):
    deploymentCode: str
    effectivePolicyHash: str = Field(min_length=1)
    items: list[Resource] = Field(max_length=100)


class Module(BaseModel):
    code: str = Field(min_length=1)
    resources: list[Resource] = Field(max_length=100)


class Modules(Versioned):
    deploymentCode: str
    effectivePolicy: dict[str, str]
    items: list[Module] = Field(max_length=100)


class Freshness(BaseModel):
    state: str
    mode: Posture
    budgetSeconds: int = Field(ge=0, strict=True)


class Provenance(BaseModel):
    retrievedAt: AwareDatetime
    correlationId: str = Field(min_length=1, max_length=300, pattern=r"\S")
    sourceModule: str | None = None


class Envelope(Versioned):
    deploymentCode: str
    resource: str
    asOf: AwareDatetime
    freshness: Freshness
    realityClass: Reality
    authoritativeSource: str = Field(min_length=1, pattern=r"\S")
    data: list[dict[str, Any]] | dict[str, Any]
    provenance: Provenance
    warnings: list[Any] = Field(max_length=100)


class EvidenceItem(BaseModel):
    model_config = ConfigDict(extra="allow")
    resourceUri: str = Field(min_length=1, max_length=2000, pattern=r"\S")
    businessKey: str = Field(min_length=1, max_length=500, pattern=r"\S")
    recordVersion: str = Field(min_length=1, max_length=300, pattern=r"\S")
    sourceModule: str = Field(min_length=1, max_length=200, pattern=r"\S")
    retrievedAt: AwareDatetime
    effectiveAt: AwareDatetime | None = None


class Change(BaseModel):
    cursor: int = Field(ge=0, strict=True)
    resourceCode: str
    resourceKey: str = Field(min_length=1, max_length=200)
    changeType: Literal["UPSERT", "DELETE"]
    realityClass: Reality
    changedAt: AwareDatetime


class ChangePage(Versioned):
    deploymentCode: str
    cursor: int = Field(ge=0, strict=True)
    items: list[Change] = Field(max_length=1000)
