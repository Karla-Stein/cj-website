"""Gunicorn reads this file automatically (it's in the folder Railway runs
from).

It starts the reminder loop (manage.py reminder_loop) as a separate process
next to the web server, and
stops it when gunicorn stops. One loop per server, so no extra Railway service
or cron setup is needed.
Set REMINDER_CHECK_MINUTES=0 to turn the loop off (e.g. if reminders later move
to a Railway cron job).
"""

import os
import subprocess
import sys

_loop = None


def when_ready(server):
    global _loop
    if os.environ.get("REMINDER_CHECK_MINUTES", "60") == "0":
        server.log.info("Reminder loop off (REMINDER_CHECK_MINUTES=0)")
        return
    _loop = subprocess.Popen([sys.executable, "manage.py", "reminder_loop"])
    server.log.info("Reminder loop started (pid %s)", _loop.pid)


def on_exit(server):
    if _loop and _loop.poll() is None:
        _loop.terminate()
