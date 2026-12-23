// Persistent player nickname storage in Cloudflare D1 (shared across Telegram & Web sessions)

let tableEnsured = false;

async function ensureProfileTable(db: D1Database): Promise<void> {
  if (tableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS liar_profiles (
        player_id TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    )
    .run();
  tableEnsured = true;
}

export function normalizeNickname(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").slice(0, 18);
}

export async function getSavedNickname(
  db: D1Database | undefined,
  playerId: string
): Promise<string | null> {
  if (!db || !playerId) return null;
  try {
    await ensureProfileTable(db);
    const row = await db
      .prepare("SELECT nickname FROM liar_profiles WHERE player_id = ?")
      .bind(playerId)
      .first<{ nickname: string }>();
    const cleaned = normalizeNickname(row?.nickname);
    return cleaned || null;
  } catch (err) {
    console.error("Failed to read liar_profiles:", err);
    return null;
  }
}

export async function saveNickname(
  db: D1Database | undefined,
  playerId: string,
  rawNickname: string
): Promise<string> {
  const nickname = normalizeNickname(rawNickname);
  if (!nickname) {
    throw new Error("닉네임을 1글자 이상 입력해 주세요.");
  }
  if (!db || !playerId) {
    return nickname;
  }
  await ensureProfileTable(db);
  await db
    .prepare(
      `INSERT INTO liar_profiles (player_id, nickname, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(player_id) DO UPDATE SET
         nickname = excluded.nickname,
         updated_at = excluded.updated_at`
    )
    .bind(playerId, nickname)
    .run();
  return nickname;
}
