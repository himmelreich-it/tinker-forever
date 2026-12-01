FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 TINKER_DATA=/data
WORKDIR /app
COPY ahwatch.py tgnotify.py web.py config.example.toml ./
COPY static ./static
USER 1000:1000
CMD ["python", "ahwatch.py", "loop"]
