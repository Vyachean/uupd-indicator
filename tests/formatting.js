import { formatElapsedDuration, formatTimestamp } from "../dist/uupd-indicator@vyachean.github.io/lib/formatting.js";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

const now = 10_000_000_000;
for (const value of [null, 0, -1, NaN, Infinity, now + 1])
  assert(formatElapsedDuration(value, now) === null, "Invalid monotonic timestamp must be ignored");
assert(formatElapsedDuration(now, now) === "0s", "Zero duration");
assert(formatElapsedDuration(now - 15_900_000, now) === "15s", "Seconds are rounded down");
assert(formatElapsedDuration(now - 65_000_000, now) === "1m 5s", "Minutes and seconds");
assert(formatElapsedDuration(now - 3_660_000_000, now) === "1h 1m", "Hours and minutes");
for (const value of [null, 0, -1, NaN, Infinity])
  assert(formatTimestamp(value) === null, "Invalid wall clock timestamp must be ignored");
assert(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(formatTimestamp(1_700_000_000_000_000)), "Valid wall clock timestamp");
