export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
