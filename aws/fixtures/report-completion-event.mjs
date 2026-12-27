export function completionEvent(patientId, reportId) {
  return {
    version: "0",
    id: "17793124-05d4-b198-2fde-7ededc63b103",
    source: "aws.s3",
    "detail-type": "Object Created",
    account: "018872551527",
    region: "us-east-1",
    time: "2026-12-26T00:00:00Z",
    resources: ["arn:aws:s3:::dms-app-storage"],
    detail: {
      version: "0",
      bucket: { name: "dms-app-storage" },
      object: { key: `task2/report-events/${patientId}/${reportId}.json` },
    },
  };
}
