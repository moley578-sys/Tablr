#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const src = path.join(
  __dirname,
  "..",
  "..",
  "..",
  "Web-design-main",
  "templates",
  "master-site",
  "cart.js",
);
const destDir = path.join(__dirname, "..", "src", "ordering");
const cart = fs.readFileSync(src, "utf8");
fs.mkdirSync(destDir, { recursive: true });
fs.writeFileSync(path.join(destDir, "cart.js"), cart);
fs.writeFileSync(
  path.join(destDir, "cart-script.ts"),
  `/** Bundled from Web-design-main/templates/master-site/cart.js for Vercel. */\nexport const CART_JS = ${JSON.stringify(cart)};\n`,
);
console.log("bundled cart.js", cart.length, "bytes");
