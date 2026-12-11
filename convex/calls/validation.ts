export const MAX_SDP_LENGTH = 32_768;
export const MAX_ICE_CANDIDATE_LENGTH = 1_024;

export function validateSdp(value: string): boolean {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_SDP_LENGTH &&
    value.startsWith("v=0\r\n") &&
    value.includes("\r\nm=");
}

export function validateIceCandidate(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ICE_CANDIDATE_LENGTH) {
    return false;
  }
  try {
    const candidate: unknown = JSON.parse(value);
    if (!candidate || typeof candidate !== "object") return false;
    const record = candidate as Record<string, unknown>;
    const allowedKeys = new Set(["candidate", "sdpMid", "sdpMLineIndex", "usernameFragment"]);
    if (Object.keys(record).some((key) => !allowedKeys.has(key))) return false;
    return typeof record.candidate === "string" &&
      record.candidate.startsWith("candidate:") &&
      record.candidate.length <= MAX_ICE_CANDIDATE_LENGTH &&
      (record.sdpMid === undefined || record.sdpMid === null || typeof record.sdpMid === "string") &&
      (record.sdpMLineIndex === undefined || record.sdpMLineIndex === null ||
        (typeof record.sdpMLineIndex === "number" && Number.isInteger(record.sdpMLineIndex))) &&
      (record.usernameFragment === undefined || typeof record.usernameFragment === "string");
  } catch {
    return false;
  }
}
