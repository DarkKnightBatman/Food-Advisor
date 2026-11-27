// Bundles the whole React app (JS + CSS + demo data) into ONE self-contained HTML file: dist-single/index.html
import * as esbuild from "esbuild";
import fs from "fs";
const nodePaths = process.env.NODE_PATH ? process.env.NODE_PATH.split(":") : [];
const r = await esbuild.build({ entryPoints: ["src/main.jsx"], bundle: true, minify: true, write: false, outdir: "out",
  jsx: "automatic", loader: { ".js": "jsx" }, define: { "process.env.NODE_ENV": '"production"' }, nodePaths, legalComments: "none" });
const js = r.outputFiles.find((f) => f.path.endsWith(".js")).text, css = r.outputFiles.find((f) => f.path.endsWith(".css")).text;
let html = fs.readFileSync("index.html", "utf8")
  .replace('<script type="module" src="/src/main.jsx"></script>', () => `<script>${js.replace(/<\/script/g, "<\\/script")}</script>`)
  .replace("</head>", () => `<style>${css}</style></head>`);
const out = process.argv[2] || "dist-single/index.html";      // e.g. ../docs/index.html for GitHub Pages
fs.mkdirSync(out.split("/").slice(0, -1).join("/") || ".", { recursive: true });
fs.writeFileSync(out, html);
console.log(out, (html.length / 1e6).toFixed(2), "MB");
