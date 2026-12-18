import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";

const key = "../certs/solola-key.pem";
const cert = "../certs/solola.pem";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    https: {
      key: fs.readFileSync(key),
      cert: fs.readFileSync(cert),
    },
  },
});
