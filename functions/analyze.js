import { GoogleGenAI, Type } from "@google/genai";

export const ANALYSIS_MODEL = "gemini-2.5-pro";
export const FALLBACK_MODEL = "gemini-2.5-flash";
const OCR_MODEL = FALLBACK_MODEL;

function isProAccessError(error) {
  const raw = (error?.message || String(error)).toLowerCase();
  return (
    /429|resource_exhausted|quota|rate limit|billing|permission|prepay|postpay|paid|403|404|not found|not available|limit exceeded/.test(
      raw
    )
  );
}

function formatGeminiError(error) {
  const raw = error?.message || String(error);
  let message = raw;
  try {
    const parsed = JSON.parse(raw);
    message = parsed?.error?.message || parsed?.message || raw;
  } catch {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        message = parsed?.error?.message || message;
      } catch {
        /* keep raw */
      }
    }
  }

  const lower = message.toLowerCase();
  if (lower.includes("api key not valid") || lower.includes("api_key_invalid")) {
    return "Gemini API 키가 유효하지 않습니다. AI Studio에서 새 키를 발급한 뒤 다시 저장해주세요.";
  }
  if (
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("429") ||
    lower.includes("billing")
  ) {
    return "Gemini 2.5 Pro 무료 한도가 없거나 결제 설정이 필요합니다. (2026년 3월 이후 Google 정책 변경) Flash 모델로 자동 재시도합니다.";
  }
  if (lower.includes("not found") || lower.includes("model")) {
    return `Gemini 모델(${ANALYSIS_MODEL})을 사용할 수 없습니다. API 키 권한과 모델 접근 가능 여부를 확인해주세요.`;
  }
  return message;
}

function toAnalyzeError(error, fallbackStatus = 500) {
  const err = new Error(formatGeminiError(error));
  const raw = error?.message || "";
  err.status = fallbackStatus;
  if (/429|resource_exhausted|quota|rate limit/i.test(raw)) err.status = 429;
  if (/api key not valid|api_key_invalid/i.test(raw)) err.status = 401;
  return err;
}

async function generateContentSafe(ai, params) {
  try {
    return await ai.models.generateContent(params);
  } catch (error) {
    throw toAnalyzeError(error);
  }
}

async function generateWithProFallback(ai, params) {
  try {
    const response = await ai.models.generateContent({ ...params, model: ANALYSIS_MODEL });
    return { response, model: ANALYSIS_MODEL, usedFallback: false };
  } catch (error) {
    if (!isProAccessError(error)) {
      throw toAnalyzeError(error);
    }
    console.warn("[analyze] Pro unavailable, falling back to Flash:", error?.message);
    const response = await ai.models.generateContent({ ...params, model: FALLBACK_MODEL });
    return { response, model: FALLBACK_MODEL, usedFallback: true };
  }
}

function parseModelJson(rawText) {
  if (!rawText || typeof rawText !== "string") return {};
  let text = rawText.trim();
  if (text.startsWith("<")) {
    const err = new Error(
      "AI 응답 형식 오류입니다. 잠시 후 다시 시도하거나 더 선명한 이미지로 업로드해주세요."
    );
    err.status = 502;
    throw err;
  }
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    text = text.slice(start, end + 1);
  }
  try {
    return JSON.parse(text || "{}");
  } catch {
    const err = new Error(
      "AI가 견적서 항목을 JSON으로 변환하지 못했습니다. 다시 시도해주세요."
    );
    err.status = 500;
    throw err;
  }
}

export function resolveApiKey({ headers = {}, body = {} }) {
  const fromHeader = headers["x-gemini-api-key"] || headers["X-Gemini-Api-Key"];
  const fromBody = body?.apiKey;
  const fromEnv =
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.VITE_GEMINI_API_KEY;
  const key = String(fromHeader || fromBody || fromEnv || "").trim();
  if (!key || key === "PLACEHOLDER_API_KEY") return null;
  return key;
}

export async function runAnalyze({ base64Images, mimeType, apiKey }) {
  if (!base64Images || !Array.isArray(base64Images) || base64Images.length === 0) {
    const err = new Error("분석할 이미지 데이터가 없습니다.");
    err.status = 400;
    throw err;
  }

  if (!apiKey) {
    const err = new Error(
      "Gemini API 키가 없습니다. 화면 상단에서 본인 API 키를 입력·저장해주세요."
    );
    err.status = 500;
    throw err;
  }

  const model = ANALYSIS_MODEL;
  let usedFallback = false;
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { "User-Agent": "aistudio-build" },
    },
  });

  const itemSchema = {
    type: Type.OBJECT,
    properties: {
      name: { type: Type.STRING, description: "비용 항목의 이름" },
      amount: { type: Type.NUMBER, description: "비용 항목의 금액" },
    },
    required: ["name", "amount"],
  };

  const schema = {
    type: Type.OBJECT,
    properties: {
      constructionType: {
        type: Type.STRING,
        description:
          "공사 종류. 반드시 '건축공사', '토목공사', '중건설공사', '특수건설공사' 중 하나로 분류.",
      },
      detailsClassification: {
        type: Type.STRING,
        description:
          "공사 내역의 세분화 여부. 재료비, 노무비 등이 명확히 구분되어 있으면 'CLASSIFIED', 그렇지 않으면 'UNCLASSIFIED'로 분류.",
      },
      subtotal: {
        type: Type.NUMBER,
        description: "부가가치세가 제외된 공급가액 또는 소계 금액.",
      },
      vat: { type: Type.NUMBER, description: "부가가치세 금액. 명시되어 있지 않으면 0." },
      totalConstructionCost: {
        type: Type.NUMBER,
        description: "부가가치세가 포함된 최종 총공사금액.",
      },
      directMaterialCost: {
        type: Type.NUMBER,
        description: "직접재료비. detailsClassification이 UNCLASSIFIED이면 0.",
      },
      directMaterialCostItems: {
        type: Type.ARRAY,
        description: "직접재료비에 포함된 모든 항목과 금액 목록.",
        items: itemSchema,
      },
      indirectMaterialCost: { type: Type.NUMBER, description: "간접재료비 (없으면 0)." },
      directLaborCost: {
        type: Type.NUMBER,
        description:
          "직접노무비. detailsClassification이 UNCLASSIFIED이면 0. '설계비'는 제외.",
      },
      directLaborCostItems: {
        type: Type.ARRAY,
        description: "직접노무비에 포함된 모든 항목과 금액 목록.",
        items: itemSchema,
      },
      finishedGoodsValue: {
        type: Type.NUMBER,
        description: "완제품 가액. 명시되어 있지 않으면 0.",
      },
      safetyManagementFee: {
        type: Type.NUMBER,
        description:
          "견적서에 이미 금액으로 포함된 산업안전보건관리비. 명시되어 있지 않거나 %로만 표시된 경우 0.",
      },
    },
    required: [
      "constructionType",
      "detailsClassification",
      "totalConstructionCost",
      "subtotal",
      "vat",
    ],
  };

  const imageParts = base64Images.map((img) => ({
    inlineData: {
      mimeType: mimeType || "image/png",
      data: img,
    },
  }));

  const textPart = {
    text: "You are an Optical Character Recognition (OCR) specialist. Extract all visible text from the following series of document pages. Combine the text from all pages into a single, continuous text block, maintaining the original order of the pages.",
  };

  const textResponse = await generateContentSafe(ai, {
    model: OCR_MODEL,
    contents: { parts: [textPart, ...imageParts] },
  });

  const extractedText = textResponse.text?.trim() || "";
  if (!extractedText) {
    const err = new Error(
      "이미지에서 텍스트를 추출할 수 없습니다. 이미지 품질이나 방향을 확인해주세요."
    );
    err.status = 500;
    throw err;
  }

  const { response: jsonResponse, model: analysisModel, usedFallback: fallbackUsed } =
    await generateWithProFallback(ai, {
    contents: {
      parts: [
        {
          text: `당신은 한국 건설 견적서 분석 전문가 AI입니다. 다음 텍스트에서 비용 항목을 찾아 아래 규칙에 따라 JSON으로 반환해주세요.\n\n---추출된 텍스트 시작---\n${extractedText}\n---추출된 텍스트 끝---\n\n### JSON 반환 규칙:\n1. **공사내역 구분 (detailsClassification)**: 재료비, 노무비 등 원가 항목이 명확히 구분되어 있으면 "CLASSIFIED", 그렇지 않고 총액만 있거나 구분이 불분명하면 "UNCLASSIFIED"로 설정해주세요. 이는 매우 중요한 분류입니다.\n2. **공급가액 (subtotal)**: '공급가액', '소계' 등으로 표시된 **부가가치세(VAT)가 제외된 금액**을 찾으세요.\n3. **부가가치세 (vat)**: '부가가치세', '부가세', 'VAT'로 명시된 금액을 찾으세요. 없으면 0으로 처리합니다.\n4. **총공사금액 (totalConstructionCost)**: '합계', '총계', '총공사금액' 등으로 표시된 **부가가치세(VAT)가 포함된 최종 금액**을 찾으세요. 이것이 계산의 기준이 됩니다. 이 값은 공급가액과 부가세의 합과 일치해야 합니다.\n5. **직접노무비 (directLaborCost)**: '노무비', '인건비', '직접노무비' 키워드를 포함하는 항목의 합계입니다. **단, '설계', '디자인'과 관련된 비용은 반드시 제외**해야 합니다. '설치비'는 포함 가능합니다. 내역 구분이 안되면(UNCLASSIFIED) 0으로 처리합니다.\n6. **직접노무비 항목 (directLaborCostItems)**: 합산에 사용된 각 항목의 이름(name)과 금액(amount)을 객체 배열로 기록해주세요.\n7. **직접재료비 (directMaterialCost)**: '재료비', '자재비', '직접재료비' 키워드를 포함하는 항목의 합계입니다. 내역 구분이 안되면(UNCLASSIFIED) 0으로 처리합니다.\n8. **직접재료비 항목 (directMaterialCostItems)**: 합산에 사용된 각 항목의 이름(name)과 금액(amount)을 객체 배열로 기록해주세요.\n9. **간접재료비 (indirectMaterialCost)**: '간접재료비' 항목이 명시된 경우 그 값을 사용하고, 없으면 0으로 처리합니다.\n10. **완제품가액 (finishedGoodsValue)**: '완제품', '완성품' 등의 가액이 명시된 경우 그 값을 사용하고, 없으면 0으로 처리합니다.\n11. **안전보건관리비 (safetyManagementFee)**: '산업안전보건관리비' 또는 '안전관리비'라는 텍스트 바로 옆이나 아래에 **금액이 명시된 경우에만** 해당 금액을 추출하세요. 만약 금액이 없거나 다른 항목(예: OPTION)에 금액이 있다면, 안전관리비는 0으로 처리해야 합니다. 퍼센트(%)로만 표시된 경우에도 0입니다. 이 금액은 다른 비용 합계에 포함시키지 마세요.\n12. **공사구분 (constructionType)**: 공사 제목이나 내용을 보고 "건축공사", "토목공사", "중건설공사", "특수건설공사" 중 하나로 반드시 분류해야 합니다.\n13. **금액 형식**: 모든 금액은 쉼표(,)를 제거하고 숫자(number) 타입으로 반환해야 합니다.`,
        },
      ],
    },
    config: {
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  });
  usedFallback = fallbackUsed;

  const parsedData = parseModelJson(jsonResponse.text);

  const estimateData = {
    constructionType: parsedData.constructionType || "알수없음",
    detailsClassification: parsedData.detailsClassification || "UNCLASSIFIED",
    subtotal: Number(parsedData.subtotal) || 0,
    vat: Number(parsedData.vat) || 0,
    totalConstructionCost: Number(parsedData.totalConstructionCost) || 0,
    directMaterialCost: Number(parsedData.directMaterialCost) || 0,
    indirectMaterialCost: Number(parsedData.indirectMaterialCost) || 0,
    directLaborCost: Number(parsedData.directLaborCost) || 0,
    directMaterialCostItems: parsedData.directMaterialCostItems || [],
    directLaborCostItems: parsedData.directLaborCostItems || [],
    finishedGoodsValue: Number(parsedData.finishedGoodsValue) || 0,
    safetyManagementFee: Number(parsedData.safetyManagementFee) || 0,
  };

  if (
    estimateData.subtotal > 0 &&
    estimateData.vat > 0 &&
    estimateData.totalConstructionCost === 0
  ) {
    estimateData.totalConstructionCost = estimateData.subtotal + estimateData.vat;
  } else if (
    estimateData.totalConstructionCost > 0 &&
    estimateData.vat > 0 &&
    estimateData.subtotal === 0
  ) {
    estimateData.subtotal = estimateData.totalConstructionCost - estimateData.vat;
  }

  return {
    estimateData,
    extractedText,
    model: analysisModel,
    usedFallback,
    modelNote: usedFallback
      ? "Gemini 2.5 Pro를 사용할 수 없어 Flash 모델로 분석했습니다. Pro를 쓰려면 AI Studio에서 결제(Prepay/Postpay) 설정이 필요할 수 있습니다."
      : null,
  };
}
