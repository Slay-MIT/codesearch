# syntax=docker/dockerfile:1
# CodeSearch ingestion worker: fetch repos, chunk, embed, write OpenSearch + pgvector.
# A batch job, not a server. Build from this folder:
#   docker build -t codesearch-worker services/ingestion-worker
# Run any module: the image's entrypoint is `python -m`, the default command `src.cli`:
#   docker run --rm ... codesearch-worker                       # index every repo in config/repos.yaml
#   docker run --rm ... codesearch-worker src.cli --repo psf/requests --max-files 5
#   docker run --rm ... codesearch-worker src.reembed

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/opt/huggingface

WORKDIR /app

# CPU-only PyTorch, same version as the dev venv. The default wheel bundles CUDA libraries
# (gigabytes) that a CPU container never uses. Installed first: it is the slowest, most stable layer.
RUN pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt .
RUN pip install -r requirements.txt

# Bake the embedding model (must match the api's and EMBEDDING_DIM), then forbid downloads at run
# time: the container needs network access to GitHub only.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('all-MiniLM-L6-v2')"
ENV HF_HUB_OFFLINE=1

COPY config ./config
COPY src ./src

RUN useradd --create-home --uid 10001 worker
USER worker

ENTRYPOINT ["python", "-m"]
CMD ["src.cli"]
