# Optional OCR server for rag-ingest: OpenDataLoader hybrid mode (docling + EasyOCR), CPU only.
# rag-ingest sends a PDF here only when it has no usable text layer and INGEST_OCR_URL is set.
# The models are downloaded on first start into /models; mount a volume there to keep them.
FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV HF_HOME=/models/huggingface
ENV EASYOCR_MODULE_PATH=/models/easyocr

COPY services/rag-ocr/requirements.txt /tmp/requirements.txt
# CPU wheels of torch: the default index would pull the CUDA build.
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r /tmp/requirements.txt

RUN useradd --create-home --uid 10001 ocr && mkdir -p /models && chown ocr /models
USER ocr
VOLUME /models
EXPOSE 5002

ENTRYPOINT ["opendataloader-pdf-hybrid", "--host", "0.0.0.0", "--port", "5002", "--device", "cpu"]
CMD ["--ocr-lang", "en"]
