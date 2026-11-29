import { InlineKeyboard } from "grammy";

export interface UserLocation {
  telegram_id: number;
  city_name: string | null;
  lat: number | null;
  lon: number | null;
}

interface GeoResult {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  population?: number;
}

function describeWeatherCode(code: number): string {
  if (code === 0) return "☀️ 맑음";
  if (code <= 3) return "⛅ 흐림";
  if (code <= 48) return "🌫️ 안개";
  if (code <= 57) return "🌦️ 이슬비";
  if (code <= 67) return "🌧️ 비";
  if (code <= 77) return "❄️ 눈";
  if (code <= 82) return "☔ 소나기";
  if (code <= 86) return "🌨️ 눈보라";
  if (code >= 95) return "⛈️ 뇌우";
  return "🌡️ 기상 정보";
}

// 0.5도 이상부터 시작해 1도마다 +1개씩 증가 (0.5 -> 1개, 1.0 -> 2개, 2.0 -> 3개...)
function buildTempArrows(diff: number): string {
  const absDiff = Math.abs(diff);
  if (absDiff < 0.5) return "➖";

  const steps = Math.floor(absDiff) + 1;
  return diff > 0 ? "🔥".repeat(steps) : "⛄".repeat(steps);
}

// 1. 도시/지역 검색 -> 인라인 선택 버튼 생성
export async function buildLocationKeyboard(rawQuery: string): Promise<InlineKeyboard> {
  const cleanedQuery =
    rawQuery.length >= 3 ? rawQuery.replace(/[시구군]$/, "") : rawQuery;

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    cleanedQuery
  )}&count=20&language=ko&format=json`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("지오코딩 API 통신에 실패했습니다.");

  const data = (await res.json()) as { results?: GeoResult[] };
  if (!data.results || data.results.length === 0) {
    throw new Error(
      `'${rawQuery}'에 대한 검색 결과가 없습니다.\n(동·구 이름이나 도시명으로 검색해 보세요. 예: <code>/지역 용산</code>)`
    );
  }

  const sorted = [...data.results].sort((a, b) => {
    const aMajor = a.admin1?.includes("특별시") || a.admin1?.includes("광역시") ? 1 : 0;
    const bMajor = b.admin1?.includes("특별시") || b.admin1?.includes("광역시") ? 1 : 0;
    if (aMajor !== bMajor) return bMajor - aMajor;
    return (b.population ?? 0) - (a.population ?? 0);
  });

  const keyboard = new InlineKeyboard();
  for (const item of sorted.slice(0, 5)) {
    const labelParts = [item.country, item.admin1, item.name].filter(Boolean);
    const label = Array.from(new Set(labelParts)).join(" ");
    const callbackData = `loc:${item.latitude.toFixed(4)}:${item.longitude.toFixed(4)}`;
    keyboard.text(label, callbackData).row();
  }

  return keyboard;
}

// 2. 통합 users 테이블에 사용자 지역 저장
export async function saveUserLocation(
  db: D1Database,
  telegramId: number,
  cityName: string,
  lat: number,
  lon: number
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (telegram_id, city_name, lat, lon, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(telegram_id) DO UPDATE SET
         city_name = excluded.city_name,
         lat = excluded.lat,
         lon = excluded.lon,
         updated_at = excluded.updated_at`
    )
    .bind(telegramId, cityName, lat, lon)
    .run();
}

// 3. users 테이블에서 사용자 지역 조회
export async function getUserLocation(
  db: D1Database,
  telegramId: number
): Promise<{ city_name: string; lat: number; lon: number } | null> {
  const row = await db
    .prepare("SELECT telegram_id, city_name, lat, lon FROM users WHERE telegram_id = ?")
    .bind(telegramId)
    .first<UserLocation>();

  if (!row || !row.city_name || row.lat === null || row.lon === null) {
    return null;
  }

  return {
    city_name: row.city_name,
    lat: row.lat,
    lon: row.lon,
  };
}

// 4. Open-Meteo (past_days=1) 조회 및 화살표 게이지 브리핑 생성
export async function fetchWeatherReport(
  cityName: string,
  lat: number,
  lon: number
): Promise<string> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code&hourly=temperature_2m&past_days=1&forecast_days=1&timezone=auto`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("날씨 데이터를 가져오지 못했습니다.");

  const data = (await res.json()) as {
    current: {
      time: string; // 예: "2026-11-29T23:30"
      temperature_2m: number;
      apparent_temperature: number;
      relative_humidity_2m: number;
      weather_code: number;
    };
    hourly: {
      time: string[]; // 0~23: 어제 00~23시, 24~47: 오늘 00~23시
      temperature_2m: number[];
    };
  };

  const nowTemp = data.current.temperature_2m;
  const feelsLike = data.current.apparent_temperature;
  const humidity = data.current.relative_humidity_2m;
  const status = describeWeatherCode(data.current.weather_code);
  const updateTime = data.current.time.slice(11, 16); // "HH:MM"

  // 현재 정각 기준 어제 동시간대 비교
  const currentHourPrefix = data.current.time.slice(0, 13);
  const currentIdx = data.hourly.time.findIndex((t) => t.startsWith(currentHourPrefix));

  let nowCompareLine = "⏱️ 어제 데이터 비교 불가";
  if (currentIdx >= 24) {
    const yesterdayTemp = data.hourly.temperature_2m[currentIdx - 24];
    const diff = Number((nowTemp - yesterdayTemp).toFixed(1));
    const arrows = buildTempArrows(diff);
    if (diff > 0) {
      nowCompareLine = `⏱️ 지금은 어제보다 <b>+${diff}°C</b> 높음 ${arrows}`;
    } else if (diff < 0) {
      nowCompareLine = `⏱️ 지금은 어제보다 <b>${diff}°C</b> 낮음 ${arrows}`;
    } else {
      nowCompareLine = `⏱️ 지금은 어제와 동일 ➖`;
    }
  }

  // 주요 시간대 (08시, 13시, 18시, 21시) 오늘 기온 + 어제 대비 화살표
  const targetSlots = [
    { label: "아침 8시", hour: 8 },
    { label: "낮 1시", hour: 13 },
    { label: "저녁 6시", hour: 18 },
    { label: "밤 9시", hour: 21 },
  ];

  const slotLines = targetSlots.map(({ label, hour }) => {
    const yesterdayVal = data.hourly.temperature_2m[hour];
    const todayVal = data.hourly.temperature_2m[24 + hour];

    if (yesterdayVal === undefined || todayVal === undefined) {
      return `• ${label}: 정보 없음`;
    }

    const slotDiff = Number((todayVal - yesterdayVal).toFixed(1));
    const slotArrows = buildTempArrows(slotDiff);
    return `• ${label}: <b>${todayVal}°C</b> ${slotArrows}`;
  });

  return [
    `📍 ${cityName}, <code>${updateTime}</code>`,
    `<b>${status}</b>`,
    ``,
    `🌡️ 현재 <b>${nowTemp}°C</b> (체감 ${feelsLike}°C / 습도 ${humidity}%)`,
    nowCompareLine,
    ``,
    ...slotLines,
  ].join("\n");
}