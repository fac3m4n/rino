import { execSync } from "node:child_process";
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

/**
 * Produces a Vercel Build Output API v3 bundle in .vercel/output: the dashboard as static files and the
 * whole API as one Node function. Deploy with `vercel deploy --prebuilt [--prod]`.
 */
const out = ".vercel/output";
const fn = `${out}/functions/api.func`;

rmSync(out, { recursive: true, force: true });
execSync("npm --prefix web run build", { stdio: "inherit" });
cpSync("web/dist", `${out}/static`, { recursive: true });

await build({
  entryPoints: ["src/vercel.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: `${fn}/index.mjs`,
  legalComments: "none",
  logLevel: "info",
  // Some CommonJS dependencies expect require/__dirname, which ESM doesn't define.
  banner: {
    js: [
      "import { createRequire as __rinoRequire } from 'node:module';",
      "import { fileURLToPath as __rinoPath } from 'node:url';",
      "const require = __rinoRequire(import.meta.url);",
      "const __filename = __rinoPath(import.meta.url);",
      "const __dirname = __rinoPath(new URL('.', import.meta.url));",
    ].join("\n"),
  },
});

// Files the API reads at runtime, relative to the function's working directory.
for (const dir of ["prompts", "policy", "demo"]) cpSync(dir, `${fn}/${dir}`, { recursive: true });
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: "module" }));
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 120 }, null, 2));

writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/api/(.*)$", dest: "/api?__path=$1" },
        { handle: "filesystem" },
        { src: "/(.*)", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log(`Built ${out} (static dashboard + api function). Deploy with: vercel deploy --prebuilt --prod`);
