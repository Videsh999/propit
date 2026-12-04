/** @param {Record<string, string | undefined>} env */
export function deploymentMode(env = process.env) {
  const mode = env.PROPIT_MODE?.trim();
  if (mode && !["preview", "production", "demo"].includes(mode)) throw new Error("Invalid PROPIT_MODE.");
  // A public demo is an explicit release choice. Preview never overrides production.
  if (mode === "demo") return "demo";
  return mode === "production" || env.VERCEL_ENV === "production" ? "production" : "preview";
}
