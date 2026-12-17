export const nutritionistDietPlansPath = "/nutritionist/diet-plans";
export const patientDietPlansPath = "/patient/diet-plans";

export function assignedPatientDietPlansPath(patientId: string) {
  return `${nutritionistDietPlansPath}/${patientId}`;
}
