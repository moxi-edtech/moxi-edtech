"""Conservative draft-only scope. A ready PR always runs its original jobs.

Use the checked-out PR merge commit, not the 300-file GitHub paths window.
Unknown paths, an unexpected merge ref, an empty or failed diff => run.
Only explicitly classified unrelated changes are eligible for deferral.
"""
from pathlib import Path
import os
import subprocess
import sys

HARNESS = "apps/web/visual-harness/"
# Separate HTML entrypoints with their own fixture code; main.tsx, CSS,
# auth/navigation stubs and Vite config are intentionally NOT excluded.
INDEPENDENT_FIXTURES = frozenset(
    HARNESS + name + ext
    for name in ("grade-concurrency", "timetable-persistence", "drawer-history")
    for ext in (".tsx", ".html")
)
INDEPENDENT_SCRIPTS = frozenset(
    "apps/web/scripts/visual/" + name + ".mjs"
    for name in ("grade-concurrency", "timetable-persistence", "drawer-history")
)
# These are the isolated academic grade surfaces, not shared layout/auth,
# infrastructure, UI primitives, provider code or the general main fixture.
ACADEMIC_AI_UNRELATED = (
    "apps/web/src/components/professor/",
    "apps/web/src/components/secretaria/virada-ano/",
    "apps/web/src/app/api/professor/pauta/",
    "apps/web/src/app/api/secretaria/notas/",
    "apps/web/src/app/api/secretaria/operacoes-academicas/virada/notas/",
    "apps/web/src/lib/academico/",
    "supabase/",
)
AI_EXACT = frozenset({
    "apps/web/src/components/secretaria/EnrollmentPostActionModal.tsx",
    "apps/web/src/components/secretaria/PautaRapidaModal.tsx",
    "apps/web/src/components/secretaria/TurmaDetailClient.tsx",
    "apps/web/src/app/secretaria/(portal-secretaria)/rematricula/page.tsx",
    "apps/web/src/app/secretaria/(portal-secretaria)/notas/page.tsx",
    "apps/web/tests/unit/grade-completeness.spec.ts",
    "apps/web/tests/unit/raa-assessment-model-defaults.spec.ts",
})
def unrelated(domain: str, path: str) -> bool:
    if path.startswith("docs/") and not path.startswith("docs/performance/"):
        return True
    if domain == "ai":
        return (path in INDEPENDENT_FIXTURES or path in INDEPENDENT_SCRIPTS
                or path in AI_EXACT or path.startswith(ACADEMIC_AI_UNRELATED))
    if domain == "balcao":
        # Grade/drawer fixtures may exercise the Balcao's shared widgets;
        # only the standalone timetable fixture is excluded.
        return path in {HARNESS+"timetable-persistence.tsx",
                        HARNESS+"timetable-persistence.html",
                        "apps/web/scripts/visual/timetable-persistence.mjs"}
    return False

def should_run(domain: str, paths: list[str], *, verified: bool) -> bool:
    return (not verified or not paths or domain not in {"ai", "balcao"}
            or any(not unrelated(domain, path) for path in paths))

def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], stderr=subprocess.STDOUT)

def changed_paths() -> tuple[list[str], bool]:
    parents = git("show", "-s", "--format=%P", "HEAD").decode().strip().split()
    if parents != [os.environ["PR_BASE_SHA"], os.environ["PR_HEAD_SHA"]]:
        return [], False
    # --no-renames includes both old and new locations when a file moves.
    raw = git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD")
    return [p.decode("utf-8") for p in raw.split(b"\0") if p], True

def main() -> None:
    domain = sys.argv[1]
    try:
        paths, verified = changed_paths()
        run = should_run(domain, paths, verified=verified)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        run = True
    value = "true" if run else "false"
    print(f"Draft scope {domain}: run={value}. Full checks resume on ready_for_review.")
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as out:
        out.write(f"run={value}\n")

if __name__ == "__main__":
    main()
