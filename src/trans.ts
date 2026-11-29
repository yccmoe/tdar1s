// 사용자 입력 코드 -> DeepL 공식 target_lang 매핑
const LANG_MAP: Record<string, string> = {
  cn: "ZH-HANS", // 중국어 간체
  tw: "ZH-HANT", // 중국어 번체
  kr: "KO",      // 한국어
  en: "EN-US",   // 영어
  jp: "JA",      // 일본어
};

const SUPPORTED_MSG =
  "잘못된 언어 코드입니다.\n현재 대응 언어는 <code>cn</code> <code>kr</code> <code>tw</code> <code>en</code> <code>jp</code> 입니다.";

// HTML 태그 깨짐 방지용 이스케이프
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function translateText(rawInput: string, apiKey: string): Promise<string> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("번역할 내용을 입력해 주세요.");
  }

  let targetLang = "KO"; // 기본값: 외국어 -> 한국어(kr)
  let textToTranslate = trimmed;

  // 패턴 검사: 맨 앞이 "영문 2글자 + 공백 + 내용" 형태인지 확인 (예: "cn 안녕", "kn 테스트")
  const prefixMatch = trimmed.match(/^([a-zA-Z]{2})\s+([\s\S]+)$/);

  if (prefixMatch) {
    const code = prefixMatch[1].toLowerCase();
    const body = prefixMatch[2].trim();

    if (LANG_MAP[code]) {
      targetLang = LANG_MAP[code];
      textToTranslate = body;
    } else {
      // 2글자 코드 형식인데 지원 목록에 없는 경우 (예: >kn 안녕)
      throw new Error(SUPPORTED_MSG);
    }
  }

  // DeepL Free 키(:fx로 끝남) vs Pro 키 자동 판별
  const endpoint = apiKey.endsWith(":fx")
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: [textToTranslate],
      target_lang: targetLang,
    }),
  });

  if (!response.ok) {
    throw new Error(`DeepL API 통신 오류 (상태 코드: ${response.status})`);
  }

  const data = (await response.json()) as {
    translations?: Array<{ text: string }>;
  };

  const translated = data.translations?.[0]?.text;
  if (!translated) {
    throw new Error("번역 결과를 받아오지 못했습니다.");
  }

  return escapeHtml(translated);
}