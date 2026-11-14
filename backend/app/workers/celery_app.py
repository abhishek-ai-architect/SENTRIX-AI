import os
from celery import Celery
from celery.schedules import crontab
from app.core.config import settings

celery_app = Celery(
    "sentrix_tasks",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
    include=["app.workers.tasks"]
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_time_limit=300,
    worker_concurrency=4,
    beat_schedule={
        "clean-expired-sessions-every-hour": {
            "task": "app.workers.tasks.clean_expired_sessions_task",
            "schedule": crontab(minute=0),
        },
        "periodic-simulated-event-every-15s": {
            "task": "app.workers.tasks.simulate_events_task",
            "schedule": 15.0,
        }
    }
)

