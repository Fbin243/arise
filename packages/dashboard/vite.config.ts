import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { desktopStartup } from "./desktop-startup.ts";

export function developmentServer(port = "7777") {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error("ARISE_PORT must be a port from 1 to 65535");
  const target = `http://127.0.0.1:${number}`;
  return {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": target, "/auth": target },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "ARISE_");
  return { plugins: [react(), tailwindcss(), desktopStartup()], server: developmentServer(env["ARISE_PORT"]) };
});
