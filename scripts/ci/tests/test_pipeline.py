from pathlib import Path
import json
import os
import subprocess
import sys

import yaml

ROOT = Path(__file__).parents[3]


def pipeline():
    return yaml.safe_load((ROOT / ".gitlab-ci.yml").read_text())


def test_yaml_and_shell_commands_parse_without_executing_deployments():
    config = pipeline()
    assert config["stages"] == ["test", "deploy"]
    for name, job in config.items():
        if not isinstance(job, dict):
            continue
        for key in ["before_script", "script", "after_script"]:
            commands = job.get(key, [])
            assert isinstance(commands, list), name
            assert all(isinstance(line, str) for line in commands), name
            result = subprocess.run(["bash", "-n"], input="\n".join(commands), text=True, capture_output=True)
            assert result.returncode == 0, f"Invalid shell syntax in {name}/{key}"
        if job.get("stage") == "deploy":
            assert job["only"] == ["main"], name


def test_required_checks_are_present_and_setup_does_not_ignore_errors():
    config = pipeline()
    for name in ["configuration", "backend", "rag-runtime", "workbench", "ingestion", "embeddings", "frontend", "rag-services"]:
        assert "check:" + name in config
    for name in ["credentials", "python-dependencies", "frontend-dependencies"]:
        assert "security:" + name in config
    for name, job in config.items():
        if isinstance(job, dict) and not name.startswith("deploy-"):
            assert not job.get("allow_failure", False), name
            for command in job.get("script", []) + job.get("before_script", []):
                assert "|| true" not in command, name
    assert "npm run test:workbench" in config["check:frontend"]["script"]
    assert any("test_platform_mount" in x or "services/ws-b-knowledge-rag/tests" in x
               for x in config["check:workbench"]["script"])


def test_validation_uses_dedicated_docker_runner_and_preserves_deployment_tags():
    config = pipeline()
    assert config["default"]["tags"] == ["intelligence-validation"]
    for name, job in config.items():
        if name.startswith("deploy-"):
            assert job["tags"] and "intelligence-validation" not in job["tags"]
        elif name.startswith(("check:", "security:")):
            assert job.get("tags", config["default"]["tags"]) == ["intelligence-validation"]


def test_real_parser_and_model_checks_cannot_silently_use_test_doubles():
    config = pipeline()
    ingestion = "\n".join(config["check:ingestion"]["script"])
    assert "java -version" in ingestion and "import opendataloader_pdf" in ingestion
    actual = config["check:rag-services"]
    assert len(actual["services"]) == 2
    assert any("verify_ingestion.py" in x for x in actual["script"])
    assert any("RAG_E2E=1" in x and "test_e2e_services.py" in x and "--junitxml=" in x
               for x in actual["script"])
    assert not actual.get("allow_failure", False)


def test_review_fixtures_resolve_inside_the_gitlab_checkout(tmp_path):
    program = """
import json, runpy
from pathlib import Path
module = runpy.run_path('scripts/sprint1-closeout/verify_ingestion.py')
args = module['argument_parser']().parse_args(['--out', 'reports/ingestion', '--source-commit', 'synthetic'])
root = Path(args.fixtures)
assert all((root / scope / 'manifest.json').is_file() for scope in ['tenant-a/line-01', 'tenant-a/line-02', 'tenant-b/line-03'])
print(json.dumps(str(root.resolve())))
"""
    environment = dict(os.environ, RAG_INGEST_SOURCE="services/rag-ingest", PYTHONDONTWRITEBYTECODE="1")
    result = subprocess.run([sys.executable, "-c", program], cwd=ROOT, env=environment,
                            text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert Path(json.loads(result.stdout)) == ROOT / "services/rag-ingest/fixtures/synthetic"
