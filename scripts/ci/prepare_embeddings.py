"""Download the exact model revision used by the existing embeddings image."""
import os
from huggingface_hub import snapshot_download

snapshot_download(os.environ["EMBEDDING_MODEL"], revision=os.environ["EMBEDDING_MODEL_REVISION"],
                  local_dir=os.environ["EMBEDDING_MODEL_PATH"],
                  allow_patterns=["*.json", "*.txt", "model.safetensors"])
