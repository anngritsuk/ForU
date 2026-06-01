# =====================================================================
# Dockerfile для Python ML-сервиса.
#
# Образ собирается из python:3.12-slim (~120 МБ базы) и обогащается
# зависимостями из requirements.txt. Главный «тяжёлый» пакет — PyTorch
# (тянется как зависимость sentence-transformers).
#
# Apple Silicon (arm64): обычный `torch` уже без CUDA — отдельный CPU-индекс
# не нужен и даже сломает сборку, т.к. `+cpu` wheel'ы публикуются только
# для x86_64.
#
# Модели HuggingFace в образ НЕ копируются — они скачиваются при первом
# обращении в /root/.cache/huggingface, который смонтирован как
# именованный volume foru-ml-hf-cache (см. docker-compose.yml).
# =====================================================================
FROM python:3.12-slim

WORKDIR /app

# build-essential нужен на тот случай, если какое-то колесо собирается
# из исходников (на slim-образах редко, но страхуемся).
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
