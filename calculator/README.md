# TAAIB Industrial Calculator (CP12.2, kernel 0.7.2)

Files-only staging copy for branch `cp12.2-staging`. Nothing here is wired into CI or started by the existing compose files.

- Image build context is this directory. The Dockerfile installs the bundled wheel `dist/taaib_industrial_kernel-0.7.2-py3-none-any.whl` with `pip --no-index --no-deps`. `pyproject.toml` lists no runtime Python dependencies.
- Optional compose overlay: `compose.calculator.yml`. It is **not** referenced by `.gitlab-ci.yml` or `overrides/<role>/docker-compose.override.yml`. It does nothing until someone adds `-f calculator/compose.calculator.yml` and creates the host HMAC file.
- Spark stays off (`TAAIB_SPARK_ENABLED=false`). `Dockerfile.spark-client` is intentionally not included.
- Put the HMAC secret outside the repo, for example `/root/taaib-secrets/calculator_hmac` on .82. Never commit it.

## Host setup (.82)

Add CALCULATOR_HMAC to the server .env (generate with: openssl rand -hex 32). The same value is used by Node-RED. To rotate: change it in .env, then restart taaib-calculator and nodered.
