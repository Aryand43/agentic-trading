"""Structured log helper: one event name plus JSON fields per line."""

from __future__ import annotations

import json
import logging
from typing import Any


def log_event(logger: logging.Logger, level: int, event: str, **fields: Any) -> None:
    """Emit ``<event> {json}`` and attach the fields to the record.

    Handlers that understand structure can read ``record.event`` and
    ``record.event_fields``; plain handlers still get a greppable line.
    """
    if not logger.isEnabledFor(level):
        return
    payload = {k: v for k, v in fields.items() if v is not None}
    logger.log(
        level,
        "%s %s",
        event,
        json.dumps(payload, default=str, sort_keys=True),
        extra={"event": event, "event_fields": payload},
    )
