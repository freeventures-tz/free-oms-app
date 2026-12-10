import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // Locale is a per-user preference, not a URL segment: there is no `/en/…` or `/sw/…` routing.
  // Switching language never changes the address, so a link shared between two staff members opens
  // the same screen in each of their own languages.
  typescript: {
    // CI runs `npm run typecheck` in its own job and sets this flag only to avoid running tsc a
    // second (and third) time inside `next build`. Never set this on Vercel.
    ignoreBuildErrors: process.env.OMS_CI_SKIP_BUILD_TYPECHECK === "1",
  },
};

const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
