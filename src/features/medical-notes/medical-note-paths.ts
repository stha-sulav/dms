export const doctorMedicalNotesPath = "/doctor/medical-notes";
export const patientMedicalFeedbackPath = "/patient/medical-feedback";

export function doctorPatientMedicalNotesPath(patientId: string) {
  return `${doctorMedicalNotesPath}/${patientId}`;
}
