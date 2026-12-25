const patientProfileUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function reportPatientAccess(patientId, env = process.env) {
  if (env.REPORT_PATIENT_SCOPE === "all") return "allowed";
  if (env.REPORT_PATIENT_SCOPE !== "synthetic") return "misconfigured";

  const allowedIds = env.REPORT_SYNTHETIC_PATIENT_IDS?.split(",");
  if (
    !allowedIds?.length ||
    allowedIds.some((id) => id.length !== 36 || !patientProfileUuid.test(id))
  )
    return "misconfigured";

  return allowedIds.includes(patientId) ? "allowed" : "forbidden";
}
