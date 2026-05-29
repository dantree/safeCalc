import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { resolveApiKey, runAnalyze } from "./functions/analyze.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dotenvFiles = [".env.local", ".env"];
for (const file of dotenvFiles) {
  const envPath = path.resolve(process.cwd(), file);
  if (fs.existsSync(envPath)) {
    try {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const idx = trimmed.indexOf("=");
        if (idx > 0) {
          const key = trimmed.substring(0, idx).trim();
          const val = trimmed.substring(idx + 1).trim().replace(/^['"]|['"]$/g, "");
          if (key && !process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    } catch (e) {
      console.warn(`[Env Loader] Failed to parse ${file}:`, e);
    }
  }
}

const app = express();
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

const isProd = process.env.NODE_ENV === "production";

app.post("/api/analyze", async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  console.log("[API] Received /api/analyze request");
  try {
    const { base64Images, mimeType } = req.body;
    const apiKey = resolveApiKey({ headers: req.headers, body: req.body });
    console.log(
      `[API] API Key: ${apiKey ? "present (length " + apiKey.length + ")" : "missing"}`
    );
    const result = await runAnalyze({ base64Images, mimeType, apiKey });
    console.log("[API] Extraction & categorization succeeded.");
    return res.json(result);
  } catch (error) {
    console.error("[API] Error:", error);
    return res.status(error.status || 500).json({
      error: error?.message || "견적서 분석에 실패했습니다.",
    });
  }
});

async function setupServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, "dist")));
    // Express 5: '*' 단독 사용 불가 → named wildcard
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.resolve(__dirname, "dist", "index.html"));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`[Server] Listening on port ${port}`);
  });
}

setupServer();
