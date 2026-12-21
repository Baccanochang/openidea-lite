/** The phone app's frontend (`pnpm dev:phone` / `pnpm build:phone`): the app's config plus its dev-only eval bridge. */
import { defineConfig, mergeConfig } from "vite";
import app from "./vite.config";
import { phoneEval } from "./scripts/phone-eval";

// Windows runs Vite directly because cmd.exe cannot use a POSIX environment prefix.
process.env.VITE_OPENIDEA_PHONE = "1";

export default defineConfig((env) => mergeConfig(app(env), { plugins: [phoneEval()] }));
