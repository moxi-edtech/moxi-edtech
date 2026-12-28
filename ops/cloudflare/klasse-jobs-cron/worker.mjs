// Cron existente klasse-jobs-cron (07:00 Africa/Luanda).
// Sem dados pessoais, corpo de e-mail ou token nos logs.
const origin = "https://app.klasse.ao";
export default {
  async scheduled(event, env) {
    const started = Date.now();
    const headers = {
      "x-job-token": env.OUTBOX_JOB_TOKEN,
      "content-type": "application/json",
    };
    let stage = "grade-deadlines";
    let failed = false;
    try {
      const response = await fetch(origin + "/api/jobs/grade-deadlines", {
        method: "POST", headers,
        body: JSON.stringify({ source: "cloudflare-cron", cron: event.cron }),
      });
      const job = await response.json().catch(() => null);
      const schools = Array.isArray(job?.escolas) ? job.escolas : [];
      const errors = schools.filter(s => s.erro && s.erro !== "gate_desligado").length;
      failed = !response.ok || job?.ok !== true || errors > 0;
      console.info("grade_deadline_cron_plan", { status: response.status,
        escolas: schools.length, escolas_com_erro: errors,
        accoes: typeof job?.accoes === "number" ? job.accoes : null });
      // Preservar o dreno da fila existente se o planeamento devolveu
      // erro HTTP/por escola. A falha fica visível no resultado final.
      stage = "outbox";
      for (let i = 0; i < 4; i++) {
        const out = await fetch(origin + "/api/jobs/outbox?topic=grade_deadline_digest_email", {
          method: "POST", headers, body: JSON.stringify({ source: "cloudflare-cron" }),
        });
        const data = await out.json().catch(() => null);
        const processed = typeof data?.processed === "number" ? data.processed : 0;
        const sent = typeof data?.sent === "number" ? data.sent : null;
        const failures = typeof data?.failed === "number" ? data.failed : null;
        failed ||= !out.ok || !data || (failures !== null && failures > 0);
        console.info("grade_deadline_cron_outbox", { batch: i + 1, status: out.status,
          processed, sent, failed: failures });
        if (!out.ok || processed === 0) break;
      }
    } catch {
      console.error("grade_deadline_cron_error", { stage, duracao_ms: Date.now() - started });
      throw new Error("GRADE_DEADLINE_CRON_FAILED");
    }
    console.info("grade_deadline_cron_finish", { ok: !failed, duracao_ms: Date.now() - started });
    if (failed) throw new Error("GRADE_DEADLINE_CRON_FAILED");
  },
};
