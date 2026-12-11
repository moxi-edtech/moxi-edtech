import { admissionCutoverTimestamp, resolvePublicAdmissionCycle } from "./reserva";

/** Only a due cutover needs the extra canonical readiness read. No new public data is returned. */
export async function enforceScheduledAdmissionReadiness(
  db: {rpc: (name: any, args: any) => any},
  escolaId: string,
  intake: ReturnType<typeof resolvePublicAdmissionCycle>,
  now = Date.now(),
) {
  if (!intake.open || !intake.cutover || intake.year !== intake.cutover.year ||
      (admissionCutoverTimestamp(intake.cutover.starts_on) ?? Infinity) > now) return intake;
  const {data,error}=await db.rpc("get_school_operational_readiness",{p_escola_id:escolaId,p_ano_letivo:intake.year});
  if(error || !data?.ok || !data.badges?.curriculo_published_ok || !data.badges?.turmas_ok || !data.badges?.precos_ok)
    return {...intake,open:false};
  return intake;
}
