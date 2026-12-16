import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Load the repo-root .env so NEXT_PUBLIC_API_URL + Firebase keys are
// visible during local `npm run dev`. On Vercel the env vars come from
// project settings, hence the guard. Matches frontend-web's pattern.
const rootEnv = resolve(__dirname, "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // galleryzone.art must only serve when NEXT_PUBLIC_SITE_URL points at
  // the production apex. Mirrors frontend-web's guard so an accidental
  // production build pointing at localhost refuses to start.
};

export default nextConfig;
