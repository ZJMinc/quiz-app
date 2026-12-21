# 构建上下文为项目根目录 quiz-app/（见 docker-compose.yml）
FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app.py ./backend/app.py
COPY backend/questions.json ./backend/questions.json
COPY backend/answers_seed.json ./backend/answers_seed.json
# 前端文件在项目根目录（项目移到桌面后不再有 frontend/ 子目录）
COPY index.html styles.css config.js app.js ./frontend/

RUN mkdir -p /app/backend/data
ENV DB_PATH=/app/backend/data/quiz.db

EXPOSE 8000

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--app-dir", "/app/backend"]
