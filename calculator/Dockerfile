# One new service only. PYTHON_BASE must be an approved SHA256-pinned image.
# No mutable tag default; build fails until the exact digest is configured.
ARG PYTHON_BASE
FROM ${PYTHON_BASE}
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    TAAIB_CALC_SQLITE_PATH=/var/lib/taaib-calculator/jobs.sqlite \
    TAAIB_CALC_INTERACTIVE_WORKERS=2 TAAIB_CALC_BACKGROUND_WORKERS=1 \
    TAAIB_CALC_INTERACTIVE_QUEUE=4 TAAIB_CALC_SCAN_TIMEOUT_SEC=5
COPY dist/taaib_industrial_kernel-0.7.2-py3-none-any.whl /tmp/taaib_industrial_kernel-0.7.2-py3-none-any.whl
# A read-only copy of the exact installed wheel is needed ONLY when optional
# EXISTING Spark is independently qualified. This adds no service or scheduler.
COPY dist/taaib_industrial_kernel-0.7.2-py3-none-any.whl /opt/taaib/calculator/dist/taaib_industrial_kernel-0.7.2-py3-none-any.whl
COPY src/taaib_calculator/spark_driver.py /opt/taaib/calculator/spark_driver.py
RUN python -m pip install --no-index --no-deps /tmp/taaib_industrial_kernel-0.7.2-py3-none-any.whl \
    && rm -f /tmp/taaib_industrial_kernel-0.7.2-py3-none-any.whl \
    && groupadd --gid 10001 taaib && useradd --uid 10001 --gid 10001 --no-create-home taaib \
    && mkdir -p /var/lib/taaib-calculator && chown 10001:10001 /var/lib/taaib-calculator
USER 10001:10001
WORKDIR /var/lib/taaib-calculator
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8788/readyz',timeout=2).read()"
CMD ["taaib-calculator"]
