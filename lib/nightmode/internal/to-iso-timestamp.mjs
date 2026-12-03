export function toIsoTimestamp(nowFn) {
  const value = nowFn();
  if (typeof value === "string") return value;
  return new Date(value).toISOString();
}
