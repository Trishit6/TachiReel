"use node";

import { AwsClient } from "aws4fetch";
import { ConvexError, v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  extensionForType,
  isAllowedPostType,
  isB2ObjectKey,
  POST_MAX_BYTES,
} from "./lib/mediaPolicy";

/**
 * Backblaze B2 storage for new post and Reelyx media.
 *
 * The client never sees the application key: it asks this action for a
 * short-lived presigned PUT, uploads directly to B2, then asks this action to
 * verify the object with a HEAD request. Database ownership records are kept
 * in the V8 functions in convex/media.ts.
 *
 * Configure the deployment (never the client) with:
 *   B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET_NAME, B2_REGION
 * Optional: B2_ENDPOINT (defaults to https://s3.<region>.backblazeb2.com).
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

function b2Config(): B2Config {
  const region = required("B2_REGION");
  if (!/^[a-z0-9-]+$/.test(region)) throw new ConvexError("B2_REGION is not a valid region.");
  const bucket = required("B2_BUCKET_NAME");
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket)) {
    throw new ConvexError("B2_BUCKET_NAME is not a valid bucket name.");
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

function awsFor(config: B2Config): AwsClient {
  return new AwsClient({
    accessKeyId: config.keyId,
    secretAccessKey: config.appKey,
    service: "s3",
    region: config.region,
  });
}

function objectUrl(config: B2Config, objectKey: string): string {
  const encodedKey = objectKey.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodedKey}`;
}

async function presign(
  config: B2Config,
  method: "PUT" | "GET",
  objectKey: string,
  expiresInSeconds: number,
): Promise<string> {
  const url = new URL(objectUrl(config, objectKey));
  url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
  const signed = await awsFor(config).sign(url.toString(), {
    method,
    aws: { signQuery: true },
  });
  return signed.url.toString();
}

/** Ask for a presigned upload URL and an owner-bound pending upload record. */
export const createUpload = action({
  args: {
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

    const contentType = args.contentType.trim().toLowerCase();
    if (!isAllowedPostType(contentType)) throw new ConvexError("MEDIA_TYPE_NOT_ALLOWED");
    if (!Number.isFinite(args.size) || args.size <= 0 || args.size > POST_MAX_BYTES) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }

    const user = (await ctx.runQuery(internal.media.userForSubject, {
      subject: identity.subject,
    })) as { _id: Id<"users"> } | null;
    if (!user) throw new ConvexError("UNAUTHENTICATED");

    const config = b2Config();
    const objectKey = `post-media/${user._id}/${randomKey()}.${extensionForType(contentType)}`;
    const uploadId = (await ctx.runMutation(internal.media.beginB2Upload, {
      userId: user._id,
      contentType,
      size: args.size,
      objectKey,
    })) as Id<"media_uploads">;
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
    })) as { object_key?: string; content_type: string } | null;
    if (!upload?.object_key) throw new ConvexError("MEDIA_UPLOAD_EXPIRED");

    const config = b2Config();
    const head = await awsFor(config).fetch(objectUrl(config, upload.object_key), {
      method: "HEAD",
    });
    if (!head.ok) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");

    const size = Number(head.headers.get("content-length") ?? 0);
    if (!Number.isFinite(size) || size <= 0 || size > POST_MAX_BYTES) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }
    const storedType = (head.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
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

/** Remove an abandoned or failed B2 upload when no post references it. */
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

/** Short-lived presigned GET used by the authenticated /media proxy. */
export const signGetUrl = internalAction({
  args: { objectKey: v.string() },
  returns: v.string(),
  handler: async (_ctx, args): Promise<string> => {
    if (!isB2ObjectKey(args.objectKey)) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    return await presign(b2Config(), "GET", args.objectKey, 60);
  },
});
