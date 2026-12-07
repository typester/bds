import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: { "@": new URL("./src", import.meta.url).pathname },
  },
  server: { port: 5174 },
  build: { target: "es2022" },
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
});
