# DataPilot API. Works on any host that runs containers; build from services/api.
#
# Run exactly ONE instance: uploaded files are held in this process's memory, so a second
# instance or worker would not find them.
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

WORKDIR /srv
COPY pyproject.toml ./
COPY app ./app
RUN pip install .

RUN useradd --create-home --uid 10001 datapilot
USER datapilot

EXPOSE 8000
# Hosts such as Northflank, Railway and Cloud Run set PORT; 8000 is the fallback.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
