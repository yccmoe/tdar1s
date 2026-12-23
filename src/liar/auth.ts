const ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export interface AuthenticatedPlayer {
  id: string;
  name: string;
  source: "telegram_webapp" | "signed_token" | "guest";
}

export function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

export function sanitizeRoomCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (cleaned.length < 3 || cleaned.length > 24) return null;
  return cleaned;
}

async function hmacSha256(keyBytes: Uint8Array | string, data: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const rawKey = typeof keyBytes === "string" ? enc.encode(keyBytes) : keyBytes;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
  return new Uint8Array(sig);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function base64UrlEncode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Verify Telegram Mini App WebApp.initData using BOT_TOKEN */
export async function verifyTelegramInitData(
  initData: string,
  botToken: string
): Promise<AuthenticatedPlayer | null> {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== "hash") pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = await hmacSha256("WebAppData", botToken);
  const expected = toHex(await hmacSha256(secretKey, dataCheckString));
  if (!timingSafeEqual(expected, hash.toLowerCase())) {
    return null;
  }

  // Check freshness (up to 24h)
  const authDate = Number(params.get("auth_date") ?? "0");
  if (authDate > 0 && Math.abs(Date.now() / 1000 - authDate) > 86400) {
    return null;
  }

  const userJson = params.get("user");
  if (!userJson) return null;
  try {
    const user = JSON.parse(userJson) as {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    if (!user?.id) return null;
    const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
    return {
      id: `tg_${user.id}`,
      name: (fullName || user.username || `용사_${user.id}`).slice(0, 18),
      source: "telegram_webapp",
    };
  } catch {
    return null;
  }
}

/** Sign a short-lived player join token (for Telegram HTML5 Game callback URLs) */
export async function createSignedJoinToken(
  payload: { uid: string; name: string; room: string; ttlSec?: number },
  botToken: string
): Promise<string> {
  const body = base64UrlEncode(
    JSON.stringify({
      uid: payload.uid,
      name: payload.name.slice(0, 18),
      room: payload.room,
      exp: Math.floor(Date.now() / 1000) + (payload.ttlSec ?? 43200),
    })
  );
  const sig = toHex(await hmacSha256(botToken, `liar:${body}`));
  return `${body}.${sig}`;
}

export async function verifySignedJoinToken(
  token: string,
  expectedRoom: string | null,
  botToken: string
): Promise<AuthenticatedPlayer | null> {
  if (!token || !botToken) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = toHex(await hmacSha256(botToken, `liar:${body}`));
  if (!timingSafeEqual(expectedSig, sig.toLowerCase())) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as {
      uid: string;
      name: string;
      room: string;
      exp: number;
    };
    if (!parsed.uid || !parsed.name) return null;
    if (expectedRoom && parsed.room !== expectedRoom) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      id: parsed.uid,
      name: parsed.name.slice(0, 18),
      source: "signed_token",
    };
  } catch {
    return null;
  }
}

/** Resolve player identity from Telegram Mini App initData, signed token, or browser guest */
export async function resolvePlayerIdentity(
  url: URL,
  roomId: string | null,
  botToken?: string
): Promise<AuthenticatedPlayer> {
  const initData = url.searchParams.get("initData");
  if (initData && botToken) {
    const tgUser = await verifyTelegramInitData(initData, botToken);
    if (tgUser) return tgUser;
  }

  const token = url.searchParams.get("token");
  if (token && botToken) {
    const signedUser = await verifySignedJoinToken(token, roomId, botToken);
    if (signedUser) return signedUser;
  }

  const rawGuestId = (url.searchParams.get("pid") ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 28);
  const guestId = rawGuestId ? `g_${rawGuestId}` : `g_${crypto.randomUUID().slice(0, 12)}`;
  const guestName = (url.searchParams.get("name") ?? "용사").trim().slice(0, 18) || "용사";

  return {
    id: guestId,
    name: guestName,
    source: "guest",
  };
}
