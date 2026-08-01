import {
  bodyObject,
  json,
  partnerRoute,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { withWorshipEnabled } from "@/lib/worship/http";
import {
  issueTemporaryWorshipAdminCookie,
  TEMPORARY_WORSHIP_ADMIN_COOKIE,
} from "@/lib/worship/temporary-public-access";

export const dynamic = "force-dynamic";

export const POST = withWorshipEnabled(
  partnerRoute(async (request) => {
    await enforceAuthRateLimit(request, "legacy_admin");
    const body = await bodyObject(request);
    const access = issueTemporaryWorshipAdminCookie(body.pin);
    const response = json({ ok: true });
    response.cookies.set({
      name: TEMPORARY_WORSHIP_ADMIN_COOKIE,
      value: access.value,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      expires: access.expiresAt,
      priority: "high",
    });
    return response;
  }, { write: true, loadActor: false }),
);

export const DELETE = withWorshipEnabled(
  partnerRoute(async () => {
    const response = json({ ok: true });
    response.cookies.set({
      name: TEMPORARY_WORSHIP_ADMIN_COOKIE,
      value: "",
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      expires: new Date(0),
      maxAge: 0,
      priority: "high",
    });
    return response;
  }, { write: true, loadActor: false }),
);
