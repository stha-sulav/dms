export const notificationPath = "/notification-events";
export const notificationAudience = "notification-dispatch";
export const notificationTopicName = "dms-in-app-notification-events";
export const notificationTypes = Object.freeze([
  "USER_FIRST_LOGIN",
  "PATIENT_DOCTOR_ASSIGNED",
  "PATIENT_NUTRITIONIST_ASSIGNED",
  "PATIENT_DOCTOR_ASSIGNMENT_REVOKED",
  "PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED",
]);

export function parseNotificationEnvelope(body) {
  if (typeof body !== "string" || Buffer.byteLength(body) > 512) return null;
  try {
    const value = JSON.parse(body);
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    if (
      !value ||
      typeof value !== "object" ||
      Object.keys(value).length !== 4 ||
      value.version !== 1 ||
      !notificationTypes.includes(value.type) ||
      typeof value.eventId !== "string" ||
      !uuid.test(value.eventId) ||
      typeof value.attemptId !== "string" ||
      !uuid.test(value.attemptId)
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
