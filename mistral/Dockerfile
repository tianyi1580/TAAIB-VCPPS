# Mistral LLM Server (llama.cpp backend with CUDA GPU acceleration)
#
# PREREQUISITES:
#   - NVIDIA GPU with drivers on the host
#   - NVIDIA Container Toolkit installed
#   - GGUF model file placed at /opt/ai/models/model.gguf on the host
#     (mounted into the container at /models/model.gguf)
#
#   Download the model (requires HuggingFace account token):
#     wget --header="Authorization: Bearer <HF_TOKEN>" \
#       https://huggingface.co/mistralai/Ministral-3-14B-Instruct-2512-GGUF/resolve/main/Ministral-3-14B-Instruct-2512-Q8_0.gguf \
#       -O /opt/ai/models/model.gguf
#     chmod 644 /opt/ai/models/model.gguf
#
# BUILD:
#   docker build -t ministral-engine .
#
# RUN:
# docker rm -f ministral-chat
#
# docker run -d --gpus all \
#   --runtime=nvidia \
#   --name ministral-chat \
#   -p 172.17.0.1:8000:8000 \
#   -v /opt/ai/models/model.gguf:/models/model.gguf:ro \
#   --restart unless-stopped \
#   ministral-engine
#
# NOTE: Port is bound to 172.17.0.1 (Docker bridge gateway) - NOT exposed to the internet.
#       The Spark worker runs on the same host and reaches the API via the Docker bridge network,
#       so no external access is needed and the service is only reachable from containers on
#       this host. This is intentional for security.
#
# API available at: http://172.17.0.1:8000 (Docker bridge, from containers on this host)
# llama.cpp commit pinned to: b7789

FROM nvidia/cuda:12.1.0-devel-ubuntu22.04

# Install build dependencies for llama.cpp
RUN apt-get update && apt-get install -y git cmake make g++ libopenblas-dev

WORKDIR /app

# Clone and build llama.cpp with CUDA support
# Flags used:
#   GGML_CUDA=ON               - enable GPU inference via CUDA
#   GGML_CUDA_FORCE_LIB_STUBS  - workaround for missing CUDA stub libs at link time
#   GGML_CUDA_NO_VMM           - disable virtual memory management (improves compat)
RUN git clone https://github.com/ggerganov/llama.cpp && \
    cd llama.cpp && \
    git checkout b7789 && \
    mkdir build && cd build && \
    cmake .. -DGGML_CUDA=ON \
             -DGGML_CUDA_FORCE_LIB_STUBS=ON \
             -DGGML_CUDA_NO_VMM=ON && \
    make -j$(nproc)

# Directory where the model file will be mounted from the host
RUN mkdir /models

# 8000 - llama.cpp HTTP API port
EXPOSE 8000

# Start the llama-server with the mounted model
CMD ["/app/llama.cpp/build/bin/llama-server", \
     "-m", "/models/model.gguf", \
     "--host", "0.0.0.0", \
     "--port", "8000", \
     "--n-gpu-layers", "99", \
     "--ctx-size", "32768"]
