# Local Whisper speech-to-text. The model is not downloaded here: run stt/download-model.ps1 on the
# host first; docker-compose shares stt/models with the container, which then needs no internet.
FROM python:3.12-slim
WORKDIR /stt
ENV PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1 HF_HUB_OFFLINE=1 MODELS_DIR=/stt/models
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# NVIDIA libraries, only for the GPU build (docker-compose.gpu.yml). About 1.5 GB.
ARG WITH_CUDA=false
RUN if [ "$WITH_CUDA" = "true" ]; then pip install --no-cache-dir "nvidia-cublas-cu12" "nvidia-cudnn-cu12==9.*"; fi
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.12/site-packages/nvidia/cublas/lib:/usr/local/lib/python3.12/site-packages/nvidia/cudnn/lib
COPY server.py .
RUN useradd --create-home stt
USER stt
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health')"
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8765"]
