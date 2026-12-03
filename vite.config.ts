import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const repositoryName = process.env.GITHUB_REPOSITORY?.split("/")[1] ?? "";
const isUserOrOrganizationSite = /^[^/]+\.github\.io$/i.test(repositoryName);
const isTauriBuild = Boolean(process.env.TAURI_ENV_PLATFORM);
const base = isTauriBuild
  ? "./"
  : process.env.GITHUB_ACTIONS === "true"
    ? isUserOrOrganizationSite ? "/" : `/${repositoryName}/`
    : "/";

export default defineConfig({
  plugins: [react()],
  base,
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
});
