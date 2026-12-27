import { readMyNotificationFeed } from "@/features/notifications/server/notification-repository";
import { reportServerError } from "@/server/report-server-error";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const rawPage = new URL(request.url).searchParams.get("page");
  if (rawPage !== null && !/^[1-9]\d{0,5}$/.test(rawPage)) {
    return Response.json({ status: "invalid-page" }, { status: 400, headers });
  }

  try {
    const result = await readMyNotificationFeed(
      rawPage ? Number(rawPage) : undefined,
    );
    switch (result.status) {
      case "ready":
        return Response.json(result.feed, { headers });
      case "unauthenticated":
      case "renewable":
        return Response.json(
          { status: result.status },
          { status: 401, headers },
        );
      case "forbidden":
        return Response.json(
          { status: result.status },
          { status: 403, headers },
        );
      default:
        break;
    }
  } catch (error) {
    reportServerError("Load notification feed failed", error);
  }
  return Response.json({ status: "unavailable" }, { status: 503, headers });
}
