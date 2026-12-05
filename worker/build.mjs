// Bundles worker/index.ts (and the libs/ it imports) into one file that runs
// on plain Node 22 on the droplets: no node_modules needed there.
// `@/` imports resolve through tsconfig.json paths.
import { build } from "esbuild";

const noNext = {
  name: "no-next",
  setup(b) {
    // The worker runs outside Next; a next/* import means some lib in the
    // graph needs splitting (see libs/store/ios-search.ts for an example).
    b.onResolve({ filter: /^next(\/|$)/ }, (args) => ({
      errors: [{ text: `next import "${args.path}" from ${args.importer} is not allowed in the worker bundle` }],
    }));
  },
};

await build({
  entryPoints: ["worker/index.ts"],
  outfile: "worker/dist/worker.cjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  logLevel: "info",
  plugins: [noNext],
  define: { "process.env.WORKER_VERSION": JSON.stringify(process.env.WORKER_VERSION ?? new Date().toISOString().slice(0, 16)) },
});
