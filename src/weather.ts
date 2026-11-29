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

// 상태 텍스트용 (필요 시 확장용)
function describeWeatherEmoji(code: number): string {
  if (code === 0) return "☀️";
  if (code <= 3) return "⛅";
  if (code <= 48) return "🌫️";
  if (code <= 57) return "🌦️";
  if (code <= 67) return "🌧️";
  if (code <= 77) return "❄️";
  if (code <= 82) return "☔";
  if (code <= 86) return "🌨️";
  if (code >= 95) return "⛈️";
  return "🌡️";
}

// 0.5도 이상부터 시작해 1도마다 +1개씩 증가 (0.5 -> 1개, 1.0 -> 2개, 2.0 -> 3개...)
function buildTempGauge(diff: number): string {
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

// 4. Open-Meteo (past_days=1, forecast_days=2) 조회 및 시간대별 롤링 브리핑 생성
export async function fetchWeatherReport(
  cityName: string,
  lat: number,
  lon: number
): Promise<string> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code&hourly=temperature_2m&past_days=1&forecast_days=2&timezone=auto`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("날씨 데이터를 가져오지 못했습니다.");

  const data = (await res.json()) as {
    current: {
      time: string; // 예: "2026-11-30T00:05"
      temperature_2m: number;
      relative_humidity_2m: number;
      weather_code: number;
    };
    hourly: {
      time: string[]; // 0~23: 어제, 24~47: 오늘, 48~71: 내일
      temperature_2m: number[];
    };
  };

  // 표시용 짧은 동네 이름 추출 (마지막 행정구역명만 깔끔하게 표시, 예: "한강로2가")
  const shortCityName = cityName.split(" ").pop() ?? cityName;

  const nowTemp = data.current.temperature_2m;
  const humidity = data.current.relative_humidity_2m;
  const weatherEmoji = describeWeatherEmoji(data.current.weather_code);
  const updateTime = data.current.time.slice(11, 16); // "HH:MM"
  const currentHour = Number(data.current.time.slice(11, 13)); // 0 ~ 23

  // 현재 정각 기준 어제 동시간대 비교
  const currentHourPrefix = data.current.time.slice(0, 13);
  const currentIdx = data.hourly.time.findIndex((t) => t.startsWith(currentHourPrefix));

  let nowCompareLine = "어제 데이터 비교 불가";
  if (currentIdx >= 24) {
    const yesterdayTemp = data.hourly.temperature_2m[currentIdx - 24];
    const diff = Number((nowTemp - yesterdayTemp).toFixed(1));
    const gauge = buildTempGauge(diff);
    if (diff > 0) {
      nowCompareLine = `어제보다 +${diff}°C 높음 ${gauge}`;
    } else if (diff < 0) {
      nowCompareLine = `어제보다 ${diff}°C 낮음 ${gauge}`;
    } else {
      nowCompareLine = `어제와 동일 ➖`;
    }
  }

  // 시간대별 롤링 비교 (목표 시각 + 2시간이 지났으면 '내일 vs 오늘', 아니면 '오늘 vs 어제')
  const slots = [
    { icon: "🌄", period: "아침", hour: 8 },
    { icon: "🏙️", period: "낮", hour: 13 },
    { icon: "🌇", period: "저녁", hour: 18 },
    { icon: "🌉", period: "밤", hour: 21 },
  ];

  const slotLines = slots.map(({ icon, period, hour }) => {
    const isPassed = currentHour >= hour + 2;

    if (isPassed) {
      // 내일 예보(48 + hour) vs 오늘 기록(24 + hour)
      const tomorrowTemp = data.hourly.temperature_2m[48 + hour];
      const todayTemp = data.hourly.temperature_2m[24 + hour];
      if (tomorrowTemp === undefined || todayTemp === undefined) {
        return `${icon}내일${period} 정보 없음`;
      }
      const diff = Number((tomorrowTemp - todayTemp).toFixed(1));
      const gauge = buildTempGauge(diff);
      return `${icon}내일${period} ${tomorrowTemp}°C ${gauge}`;
    } else {
      // 오늘 예보(24 + hour) vs 어제 기록(hour)
      const todayTemp = data.hourly.temperature_2m[24 + hour];
      const yesterdayTemp = data.hourly.temperature_2m[hour];
      if (todayTemp === undefined || yesterdayTemp === undefined) {
        return `${icon}오늘${period} 정보 없음`;
      }
      const diff = Number((todayTemp - yesterdayTemp).toFixed(1));
      const gauge = buildTempGauge(diff);
      return `${icon}오늘${period} ${todayTemp}°C ${gauge}`;
    }
  });

  return [
    `🌏 ${shortCityName}, @${updateTime}`,
    `<b>${nowTemp}°C ${weatherEmoji} ${humidity}%</b>`,
    nowCompareLine,
    ``,
    ...slotLines,
  ].join("\n");
}