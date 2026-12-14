import unittest
from draft_ci_scope import should_run

class DraftScopeTests(unittest.TestCase):
    def test_independent_grade_fixture(self):
        self.assertFalse(should_run("ai", [
            "apps/web/visual-harness/grade-concurrency.tsx",
            "apps/web/src/lib/academico/grade-completeness.ts",
            "supabase/migration_candidates/raa_general_period_contract_v1.sql",
        ], verified=True))
    def test_shared_dependencies_never_deferred(self):
        for path in ("pnpm-lock.yaml", "apps/web/visual-harness/main.tsx",
                     "apps/web/visual-harness/fixture.css",
                     "apps/web/visual-harness/vite.config.mjs",
                     "apps/web/src/components/ai/AiChatWidget.tsx",
                     "apps/web/src/components/ui/button.tsx",
                     "apps/web/src/lib/assistant/chat-presentation.ts",
                     ".github/workflows/klasse-ai-usability.yml",
                     "scripts/ci/draft_ci_scope.py"):
            self.assertTrue(should_run("ai", [path], verified=True), path)
    def test_mixed_changes_and_unverified_diff_run(self):
        self.assertTrue(should_run("ai", ["apps/web/visual-harness/grade-concurrency.tsx",
                         "apps/web/src/components/ai/AiChatWidget.tsx"], verified=True))
        self.assertTrue(should_run("ai", [], verified=True))
        self.assertTrue(should_run("ai", ["docs/example.md"], verified=False))
        self.assertTrue(should_run("unknown", ["docs/example.md"], verified=True))
    def test_balcao_retains_grade_and_shared_paths(self):
        self.assertFalse(should_run("balcao", ["apps/web/visual-harness/timetable-persistence.tsx"], verified=True))
        self.assertTrue(should_run("balcao", ["apps/web/visual-harness/grade-concurrency.tsx"], verified=True))
        self.assertTrue(should_run("balcao", ["apps/web/src/lib/academico/grade-completeness.ts"], verified=True))
        self.assertTrue(should_run("balcao", ["docs/performance/budget.md"], verified=True))

if __name__ == "__main__":
    unittest.main()
