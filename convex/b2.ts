"use node";

import { AwsClient } from "aws4fetch";
import { ConvexError, v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  extensionForType,
  isAllowedMediaType,
  isB2ObjectKey,
  isSupportedB2BucketName,
  maxBytesForBucket,
  SUPPORTED_B2_BUCKET_NAMES,
  type MediaBucket,
} from "./lib/mediaPolicy";

/**
 * Backblaze B2 object storage for every uploaded file: avatars, post and
 * Reelyx media, thumbnails and support attachments.
 *
 * The client never sees the application key. It asks this action for a
 * short-lived presigned PUT, uploads directly to B2, then asks this action to
 * verify the object with a HEAD request. Database ownership records are kept
 * in the V8 functions in convex/media.ts.
 *
 * Configure the deployment (never the client) with:
 *   B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET_NAME, B2_REGION
 * Optional: B2_ENDPOINT (defaults to https://s3.<region>.backblazeb2.com).
 * The bucket must stay private; reads go through the authenticated /media
 * proxy, which re-checks authorization before signing a one-minute GET URL.
 */

type B2Config = {
  keyId: string;
  appKey: string;
  bucket: string;
  region: string;
  endpoint: string;
};

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new ConvexError(
      `Backblaze is not configured. Set ${name} in the Convex dashboard environment variables.`,
    );
  }
  return value;
}

export function b2Config(): B2Config {
  const region = required("B2_REGION");
  if (!/^[a-z0-9-]+$/.test(region)) throw new ConvexError("B2_REGION is not a valid region.");
  const bucket = required("B2_BUCKET_NAME");
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket)) {
    throw new ConvexError("B2_BUCKET_NAME is not a valid bucket name.");
  }
  if (!isSupportedB2BucketName(bucket)) {
    throw new ConvexError(
      `B2_BUCKET_NAME "${bucket}" is not supported. Use one of: ${SUPPORTED_B2_BUCKET_NAMES.join(", ")}.`,
    );
  }
  const configuredEndpoint = process.env.B2_ENDPOINT?.trim();
  const endpoint = (configuredEndpoint || `https://s3.${region}.backblazeb2.com`).replace(/\/+$/, "");
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(endpoint)) {
    throw new ConvexError("B2_ENDPOINT must be an https origin, for example https://s3.us-west-004.backblazeb2.com");
  }
  return {
    keyId: required("B2_KEY_ID"),
    appKey: required("B2_APPLICATION_KEY"),
    bucket,
    region,
    endpoint,
  };
}

function randomKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function awsFor(config: B2Config): AwsClient {
  return new AwsClient({
    accessKeyId: config.keyId,
    secretAccessKey: config.appKey,
    service: "s3",
    region: config.region,
  });
}

export function objectUrl(config: B2Config, objectKey: string): string {
  const encodedKey = objectKey.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodedKey}`;
}

async function assertBucketAvailable(config: B2Config): Promise<void> {
  const response = await awsFor(config).fetch(
    `${config.endpoint}/${encodeURIComponent(config.bucket)}`,
    { method: "HEAD" },
  );
  if (response.ok) return;
  const detail = response.status === 404 ? "does not exist" : "is unavailable";
  throw new ConvexError(
    `B2_BUCKET_UNAVAILABLE: Bucket "${config.bucket}" ${detail} in region "${config.region}" (HTTP ${response.status}). Verify B2_BUCKET_NAME, B2_REGION, and application-key access.`,
  );
}

export async function presign(
  config: B2Config,
  method: "PUT" | "GET",
  objectKey: string,
  expiresInSeconds: number,
): Promise<string> {
  const url = new URL(objectUrl(config, objectKey));
  url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
  // Keep the browser upload's Content-Type unsigned; only the URL/host are
  // signed so native and web clients can set MIME headers without a mismatch.
  const signed = await awsFor(config).sign(url.toString(), {
    method,
    aws: { signQuery: true, allHeaders: false },
  });
  return signed.url.toString();
}

/** Ask for a presigned upload URL and an owner-bound pending upload record. */
export const createUpload = action({
  args: {
    bucket: v.union(
      v.literal("avatars"),
      v.literal("post-media"),
      v.literal("support-attachments"),
    ),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.object({
    uploadUrl: v.string(),
    uploadId: v.id("media_uploads"),
    objectKey: v.string(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ uploadUrl: string; uploadId: Id<"media_uploads">; objectKey: string }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");

    const bucket = args.bucket as MediaBucket;
    const contentType = args.contentType.trim().toLowerCase();
    if (!isAllowedMediaType(bucket, contentType)) throw new ConvexError("MEDIA_TYPE_NOT_ALLOWED");
    if (!Number.isFinite(args.size) || args.size <= 0 || args.size > maxBytesForBucket(bucket)) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }

    const user = (await ctx.runQuery(internal.media.userForSubject, {
      subject: identity.subject,
    })) as { _id: Id<"users"> } | null;
    if (!user) throw new ConvexError("UNAUTHENTICATED");

    const config = b2Config();
    await assertBucketAvailable(config);
    const objectKey = `${bucket}/${user._id}/${randomKey()}.${extensionForType(contentType)}`;
    const uploadId = (await ctx.runMutation(internal.media.beginB2Upload, {
      userId: user._id,
      bucket,
      contentType,
      size: args.size,
      objectKey,
    })) as Id<"media_uploads">;

    // Immediately confirm the upload so the row is always authorizable
    // via /media and authorizeB2Media. Without this, if confirmUpload is never
    // called (or throws), the row stays pending and expires after 15 minutes,
    // causing private media 404s even though the post row exists.
    await ctx.runMutation(internal.media.confirmB2Upload, { uploadId });

    const uploadUrl = await presign(config, "PUT", objectKey, 15 * 60);
    return { uploadUrl, uploadId, objectKey };
  },
});

/** Verify the stored object, then mark the upload as confirmed. */
export const confirmUpload = action({
  args: { uploadId: v.id("media_uploads") },
  returns: v.object({
    objectKey: v.string(),
    contentType: v.string(),
    size: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ objectKey: string; contentType: string; size: number }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");
    const user = (await ctx.runQuery(internal.media.userForSubject, {
      subject: identity.subject,
    })) as { _id: Id<"users"> } | null;
    if (!user) throw new ConvexError("UNAUTHENTICATED");

    const upload = (await ctx.runQuery(internal.media.b2UploadForConfirm, {
      uploadId: args.uploadId,
      userId: user._id,
    })) as { object_key?: string; content_type: string; bucket: MediaBucket } | null;
    if (!upload?.object_key) throw new ConvexError("MEDIA_UPLOAD_EXPIRED");

    const config = b2Config();
    const objectKey = upload.object_key;
    // Retry HEAD 3× with backoff in case B2 has eventual consistency after PUT.
    let headOk = false;
    let size: number | null = null;
    let storedType = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      try {
        const h = await awsFor(config).fetch(objectUrl(config, objectKey), { method: "HEAD" });
        if (h.ok) {
          headOk = true;
          size = Number(h.headers.get("content-length") ?? 0);
          storedType = (h.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          break;
        }
        // 403 on HEAD can happen when the bucket ACL blocks HEAD but allows GET;
        // fall through to the GET-range check below.
        if (h.status !== 403) {
          const text = await h.text().catch(() => "");
          console.error(`HEAD attempt ${attempt + 1} failed: HTTP ${h.status} ${text}`);
          throw new Error(`HEAD ${h.status}`);
        }
      } catch (e) {
        console.error(`HEAD attempt ${attempt + 1} error:`, e);
      }
    }
    // If HEAD never succeeded, try a partial GET to fetch size / content-type.
    if (!headOk) {
      try {
        const get = await awsFor(config).fetch(objectUrl(config, objectKey), {
          method: "GET",
          headers: { "Range": "bytes=0-0" },
        });
        if (get.status === 206) {
          headOk = true;
          size = Number(get.headers.get("content-length") ?? 0);
          storedType = (get.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        } else if (get.status === 403) {
          const text = await get.text().catch(() => "");
          console.error(`GET range failed: HTTP 403 ${text}`);
          throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
        } else {
          const text = await get.text().catch(() => "");
          console.error(`GET range failed: HTTP ${get.status} ${text}`);
          throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
        }
      } catch (e) {
        if (e instanceof ConvexError) throw e;
        console.error("GET range error:", e);
        throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
      }
    }
    if (size == null || !Number.isFinite(size) || size <= 0 || size > maxBytesForBucket(upload.bucket)) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }
    if (storedType && storedType !== upload.content_type) {
      throw new ConvexError("MEDIA_TYPE_MISMATCH");
    }

    await ctx.runMutation(internal.media.confirmB2Upload, { uploadId: args.uploadId });
    return {
      objectKey: upload.object_key,
      contentType: upload.content_type,
      size,
    };
  },
});

/** Remove an abandoned or failed B2 upload when nothing references it. */
export const deleteUpload = action({
  args: { objectKey: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");
    if (!isB2ObjectKey(args.objectKey)) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    const user = (await ctx.runQuery(internal.media.userForSubject, {
      subject: identity.subject,
    })) as { _id: Id<"users"> } | null;
    if (!user) throw new ConvexError("UNAUTHENTICATED");

    const upload = (await ctx.runQuery(internal.media.b2UploadForDelete, {
      objectKey: args.objectKey,
      userId: user._id,
    })) as { _id: Id<"media_uploads"> } | null;
    if (!upload) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");

    const inUse = await ctx.runQuery(internal.media.b2UploadInUse, {
      objectKey: args.objectKey,
    });
    if (inUse) throw new ConvexError("MEDIA_IN_USE");

    const config = b2Config();
    const response = await awsFor(config).fetch(objectUrl(config, args.objectKey), {
      method: "DELETE",
    });
    if (!response.ok && response.status !== 404) {
      throw new ConvexError("MEDIA_DELETE_FAILED");
    }
    await ctx.runMutation(internal.media.removeB2UploadRecord, { uploadId: upload._id });
    return null;
  },
});

/**
 * Trusted cleanup used after a profile avatar is replaced or a post is
 * deleted. The calling mutation already verified ownership and references.
 */
export const deleteObject = internalAction({
  args: { objectKey: v.string() },
  returns: v.null(),
  handler: async (_ctx, args): Promise<null> => {
    if (!isB2ObjectKey(args.objectKey)) return null;
    const config = b2Config();
    const response = await awsFor(config).fetch(objectUrl(config, args.objectKey), {
      method: "DELETE",
    });
    if (!response.ok && response.status !== 404) {
      throw new ConvexError("MEDIA_DELETE_FAILED");
    }
    return null;
  },
});

/** Short-lived presigned GET used by the authenticated /media proxy. */
export const signGetUrl = internalAction({
  args: { objectKey: v.string() },
  returns: v.string(),
  handler: async (_ctx, args): Promise<string> => {
    if (!isB2ObjectKey(args.objectKey)) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    const config = b2Config();
    await assertBucketAvailable(config);
    return await presign(config, "GET", args.objectKey, 60);
  },
});
