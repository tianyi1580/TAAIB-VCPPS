"""Build source adapters only, without creating another execution service or store."""
import json
import os
from dataclasses import replace
from taaib_workbench.adapters.factory import build_configured_adapters
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.saved_run_descriptive import SavedRunDescriptiveAdapter


def build_platform_sources(bindings_file):
    settings = AppSettings.from_env()
    if not settings.verify_tls:
        raise ValueError("Platform source TLS must be verified")
    config = json.loads(bindings_file.read_text())
    urls = {SourceCode[key]: value for key, value in config.get("base_urls", {}).items()}
    urls.update({key: value for key,value in settings.source_base_urls.items() if value})
    bindings = {SourceCode[key].value: value for key,value in config.get("capability_bindings", {}).items()}
    bindings.update(settings.source_capability_bindings)
    settings = replace(settings, source_base_urls=urls, source_capability_bindings=bindings)
    adapters = build_configured_adapters(settings, SourceRegistry())
    adapters[SourceCode.DESCRIPTIVE_AI] = SavedRunDescriptiveAdapter()
    return adapters
