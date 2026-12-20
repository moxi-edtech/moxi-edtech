"""Conservative planning envelope. Estimates, not provider billing telemetry."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[2]
TARGET_USERS = 5000
DAYS = 31
DAILY_ACTIVE_RATIO = 0.30
REQUESTS_PER_ACTIVE_DAY = 40
CPU_MS_PER_REQUEST = 10
REQUEST_ALLOWANCE = 10_000_000
CPU_ALLOWANCE = 30_000_000
INNGEST_PLANNING_ALLOWANCE = 50_000
WARN_RATIO = 0.70
RECOVERY_WORKERS = {
    "crm-email-notifications.ts": 15,
    "school-welcome.ts": 15,
    "push-notifications.ts": 5,
}

def estimate(users=TARGET_USERS, active_ratio=DAILY_ACTIVE_RATIO,
             requests_per_day=REQUESTS_PER_ACTIVE_DAY, cpu_ms=CPU_MS_PER_REQUEST):
    if not 0 <= users <= TARGET_USERS or not 0 <= active_ratio <= 1:
        raise ValueError("Outside initial capacity envelope")
    if requests_per_day < 0 or cpu_ms < 0:
        raise ValueError("Negative workload")
    requests = users * active_ratio * requests_per_day * DAYS
    return {"requests": requests, "cpu_ms": requests * cpu_ms}

def check(root=ROOT):
    result = estimate()
    assert result["requests"] <= REQUEST_ALLOWANCE * WARN_RATIO
    assert result["cpu_ms"] <= CPU_ALLOWANCE * WARN_RATIO
    # All schedules in this function directory must be inventoried, not added silently.
    workers = root / "apps/web/src/inngest/functions"
    actual = {}
    for file in workers.glob("*.ts"):
        text = file.read_text()
        matches = re.findall(r'cron:\s*"\*/(\d+) \* \* \* \*"', text)
        all_crons = re.findall(r"\bcron\s*:", text)
        if len(matches) != len(all_crons) or len(matches) > 1:
            raise RuntimeError("Unreviewed schedule: " + file.name)
        if matches:
            actual[file.name] = int(matches[0])
    if actual != RECOVERY_WORKERS:
        raise RuntimeError("Unreviewed Inngest schedule change")
    invocations = DAYS * sum(1440 // interval for interval in actual.values())
    # Planning reserve of two units per empty recovery cycle; actual billable
    # units vary by provider rules, work performed, retries and events.
    reserve = 2 * invocations
    if reserve > INNGEST_PLANNING_ALLOWANCE * WARN_RATIO:
        raise RuntimeError("Recovery reserve exceeds planning envelope")
    result.update(scheduled_invocations=invocations, recovery_planning_units=reserve)
    return result

if __name__ == "__main__":
    print(json.dumps(check(), indent=2))
