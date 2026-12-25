import { getMyReportDownload } from "@/features/reports/server/patient-reports";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ reportId: string }> },
) {
  const { reportId } = await params;
  const result = await getMyReportDownload(reportId);
  switch (result.status) {
    case "ready":
      return new Response(null, {
        status: 303,
        headers: { ...privateHeaders, Location: result.url },
      });
    case "unauthenticated":
    case "renewable":
      return Response.json(
        { message: "Sign in to download your report." },
        { status: 401, headers: privateHeaders },
      );
    case "forbidden":
      return Response.json(
        { message: "Access denied." },
        { status: 403, headers: privateHeaders },
      );
    case "unavailable":
      return Response.json(
        {
          message:
            "Report downloads are temporarily unavailable. Try again later.",
        },
        { status: 503, headers: privateHeaders },
      );
    case "not-found":
      return Response.json(
        { message: "This report is unavailable for download." },
        { status: 404, headers: privateHeaders },
      );
  }
}
