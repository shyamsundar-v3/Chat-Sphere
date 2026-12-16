import process from "node:process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  ...(mode === "netlify" && {
    define: {
      "import.meta.env.VITE_API_URL": JSON.stringify(""),
      "import.meta.env.VITE_SOCKET_URL": JSON.stringify("https://chat-sphere-v2.onrender.com"),
    },
  }),
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("/node_modules/@chakra-ui/") ||
            id.includes("/node_modules/@emotion/")
          )
            return "chakra";
          if (id.includes("/node_modules/framer-motion/")) return "motion";
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return "react";
        },
      },
    },
  },
  server: {
    port: 3000,
    strictPort: true,
    cors: false,
    proxy: {
      "/socket.io": {
        target: process.env.API_PROXY || "http://localhost:5000",
        ws: true,
      },
      "/api": {
        target: process.env.API_PROXY || "http://localhost:5000",
        // Preserve the browser origin for the API's allowlist.
        changeOrigin: false,
      },
    },
  },
}));
