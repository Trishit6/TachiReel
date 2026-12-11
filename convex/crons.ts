import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "expire stale calls",
  { seconds: 10 },
  internal.calls.crons.expireStaleCalls,
  {},
);

crons.interval(
  "clean ended call signals",
  { hours: 1 },
  internal.calls.crons.cleanupEndedCallSignals,
  {},
);

export default crons;
