export const doctorPrescriptionsPath = "/doctor/prescriptions";
export const patientPrescriptionsPath = "/patient/prescriptions";

export function doctorPatientPrescriptionsPath(patientId: string) {
  return `${doctorPrescriptionsPath}/${patientId}`;
}
