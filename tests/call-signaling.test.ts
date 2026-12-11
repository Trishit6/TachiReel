import assert from "node:assert/strict";
import test from "node:test";
import { validateIceCandidate, validateSdp } from "../convex/calls/validation.ts";

test("validates bounded session descriptions", () => {
  const valid = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";

  assert.equal(validateSdp(valid), true);
  assert.equal(validateSdp("v=0\r\nno media section\r\n"), false);
  assert.equal(validateSdp(`v=0\r\nm=${"x".repeat(32_768)}`), false);
});

test("validates bounded JSON ICE candidates", () => {
  const candidate = JSON.stringify({
    candidate: "candidate:1 1 UDP 1 192.0.2.1 5000 typ host",
    sdpMid: "0",
    sdpMLineIndex: 0,
  });

  assert.equal(validateIceCandidate(candidate), true);
  assert.equal(validateIceCandidate("{"), false);
  assert.equal(validateIceCandidate(JSON.stringify({ candidate: "" })), false);
  assert.equal(validateIceCandidate("x".repeat(1_025)), false);
});
