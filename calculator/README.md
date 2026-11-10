# TAAIB Industrial Calculator (CP12.2, kernel 0.7.2)

Files-only staging copy for branch `cp12.2-staging`. The application deploy job starts it with `-f calculator/compose.calculator.yml`.

- Image build context is this directory. The Dockerfile installs the bundled wheel `dist/taaib_industrial_kernel-0.7.2-py3-none-any.whl` with `pip --no-index --no-deps`. `pyproject.toml` lists no runtime Python dependencies.
- Compose overlay: `compose.calculator.yml`. The application job in `.gitlab-ci.yml` passes `-f calculator/compose.calculator.yml`. The Python image digest is pinned in that file.
- Spark stays off (`TAAIB_SPARK_ENABLED=false`). `Dockerfile.spark-client` is intentionally not included.
- HMAC secret comes from CALCULATOR_HMAC in the server .env (see Host setup). Never commit it. Because the container is read_only, Compose env secrets cannot be used; the value is passed as an env var, written at start into the tmpfs /tmp (mode 600), unset from the environment, and read via TAAIB_CALC_HMAC_SECRET_FILE.

## Host setup (.82)

The image digest is pinned in compose. Only CALCULATOR_HMAC is needed in the server .env (generate with: openssl rand -hex 32). The same value is used by Node-RED. To rotate: change it in .env, then restart taaib-calculator and nodered.
