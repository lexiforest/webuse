import { fileURLToPath } from "node:url";
import { defineConfig, isRunnableDevEnvironment } from "vite";
import solid from "@solidjs/vite-plugin";
import { PageFileSystemRouter } from "filesystem-routing";
import { fileRoutes } from "filesystem-routing/vite";
import tailwindcss from "@tailwindcss/vite";

let closeServices: ((restart: boolean) => Promise<void>) | undefined;

export default defineConfig({
  resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/router"], alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) } },
  optimizeDeps: { entries: ["src/entry-client.tsx", "shared/routes/**/*.tsx"] },
  server: { port: Number(process.env.PORT || 2951) },
  plugins: [
    fileRoutes({
      extensions: ["tsx"],
      routers: {
        ssr: new PageFileSystemRouter({ dir: "src/routes", extensions: ["ts"], components: false, httpMethods: true }),
      },
    }),
    solid({
      // Keep a Node handler for API middleware alongside the static app shell.
      start: { middleware: "src/middleware.ts", nodeServer: { precompress: false } },
      serverFunctions: true,
    }),
    tailwindcss(),
    {
      name: "webuse",
      enforce: "post",
      configEnvironment(name) {
        if (name === "client") return { build: { outDir: "dist/public" } };
        // A separate entry keeps SQLite and background jobs out of shell generation.
        if (name === "ssr") return { build: { rollupOptions: {
          input: { services: "./server/services.ts" },
          output: { entryFileNames: chunk => chunk.name === "index" ? "server.js" : "[name].js" },
        } } };
      },
      async configureServer(server) {
        const env = server.environments.ssr;
        if (!isRunnableDevEnvironment(env)) throw new Error("The API requires a Node server environment");
        const services = await env.runner.import("/server/services.ts");
        server.httpServer?.once("listening", () => {
          const address = server.httpServer?.address();
          if (address && typeof address !== "string") process.env.PORT = String(address.port);
          services.startServices();
        });
        let signal: NodeJS.Signals = "SIGTERM";
        const interrupt = () => {
          signal = "SIGINT";
          void server.close();
        };
        process.on("SIGINT", interrupt);
        closeServices = async restart => {
          process.off("SIGINT", interrupt);
          if (!restart) await services.stopServices(signal);
        };
      },
      async closeServer({ reason }) {
        await closeServices?.(reason === "restart");
      },
    },
  ],
});
