import { onRequest } from "firebase-functions/v2/https";
import express from "express";
import { resolveApiKey, runAnalyze } from "./analyze.js";

const app = express();
app.use(express.json({ limit: "32mb" }));

const setCors = (res) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, X-Gemini-Api-Key");
};

const handleAnalyze = async (req, res) => {
  setCors(res);
  try {
    const { base64Images, mimeType } = req.body || {};
    const apiKey = resolveApiKey({ headers: req.headers, body: req.body });
    const result = await runAnalyze({ base64Images, mimeType, apiKey });
    res.json(result);
  } catch (error) {
    console.error("[analyze] Error:", error);
    const status = error.status || 500;
    res.status(status).json({
      error: error?.message || "견적서 분석에 실패했습니다.",
    });
  }
};

for (const path of ["/", "/api/analyze"]) {
  app.options(path, (_req, res) => {
    setCors(res);
    res.status(204).send("");
  });
  app.post(path, handleAnalyze);
}

export const analyze = onRequest(
  {
    region: "asia-northeast3",
    memory: "1GiB",
    timeoutSeconds: 540,
    maxInstances: 10,
  },
  app
);
