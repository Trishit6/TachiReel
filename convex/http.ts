import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { convexStorageId } from "./lib/storage";

const http = httpRouter();

function mediaHeaders(): Headers {
  return new Headers({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Range",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, Content-Type",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
}

http.route({
  path: "/media",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { status: 204, headers: mediaHeaders() })),
});

http.route({
  path: "/media",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return new Response("Unauthorized", { status: 401, headers: mediaHeaders() });

    const storageId = convexStorageId(new URL(request.url).searchParams.get("storageId"));
    if (!storageId) return new Response("Not found", { status: 404, headers: mediaHeaders() });

    const authorized = await ctx.runQuery(internal.media.authorizePrivateMedia, {
      storageId,
      subject: identity.subject,
    });
    if (!authorized) return new Response("Not found", { status: 404, headers: mediaHeaders() });

    const sourceUrl = await ctx.storage.getUrl(storageId);
    if (!sourceUrl) return new Response("Not found", { status: 404, headers: mediaHeaders() });

    const range = request.headers.get("Range");
    const source = await fetch(sourceUrl, {
      headers: range ? { Range: range } : undefined,
    });
    if (!source.ok && source.status !== 206) {
      return new Response("Media unavailable", { status: 404, headers: mediaHeaders() });
    }

    const headers = mediaHeaders();
    headers.set("Content-Type", authorized.contentType);
    for (const name of ["Accept-Ranges", "Content-Length", "Content-Range"]) {
      const value = source.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(source.body, { status: source.status, headers });
  }),
});

export default http;
