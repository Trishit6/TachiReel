import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { isB2ObjectKey } from "./lib/mediaPolicy";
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

function copyRangeHeaders(headers: Headers, source: Response) {
  headers.set("Content-Type", source.headers.get("content-type") ?? "application/octet-stream");
  for (const name of ["Accept-Ranges", "Content-Length", "Content-Range"]) {
    const value = source.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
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
    const requested = new URL(request.url).searchParams.get("storageId");
    const range = request.headers.get("Range");

    // Legacy Convex File Storage (pre-B2 avatars, posts and attachments).
    const storageId = convexStorageId(requested);
    if (storageId) {
      if (!identity) return new Response("Unauthorized", { status: 401, headers: mediaHeaders() });
      const authorized = await ctx.runQuery(internal.media.authorizePrivateMedia, {
        storageId,
        subject: identity.subject,
      });
      if (!authorized) return new Response("Not found", { status: 404, headers: mediaHeaders() });

      const sourceUrl = await ctx.storage.getUrl(storageId);
      if (!sourceUrl) return new Response("Not found", { status: 404, headers: mediaHeaders() });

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
    }

    // Backblaze B2. Avatars are public content; every other object needs an
    // authenticated viewer and the server-side visibility check below.
    const objectKey = requested ?? "";
    if (!isB2ObjectKey(objectKey)) {
      return new Response("Not found", { status: 404, headers: mediaHeaders() });
    }

    const authorized = await ctx.runQuery(internal.media.authorizeB2Media, {
      objectKey,
      subject: identity?.subject,
    });
    if (!authorized) return new Response("Not found", { status: 404, headers: mediaHeaders() });

    const signedUrl = await ctx.runAction(internal.b2.signGetUrl, { objectKey });
    const source = await fetch(signedUrl, {
      headers: range ? { Range: range } : undefined,
    });
    if (!source.ok && source.status !== 206) {
      return new Response("Media unavailable", { status: 404, headers: mediaHeaders() });
    }

    const headers = mediaHeaders();
    headers.set("Content-Type", authorized.content_type);
    copyRangeHeaders(headers, source);
    return new Response(source.body, { status: source.status, headers });
  }),
});

export default http;
