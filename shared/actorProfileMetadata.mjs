/**
 * 演员档案里的外部资料字段（性别 / 身高 / 三围等）的唯一归一化口径。
 *
 * 客户端解析本地存档、服务端读写 sqlite 都走这一份：字段名或校验规则两边各写一份，
 * 迟早出现"客户端存进去、服务端读出来丢了"的问题。
 */

export const actorGenderValues = ["male", "female", "unknown"];

/**
 * 把演员性别归一到三个合法值。
 *
 * 合作统计要按性别分组，缺资料不能并进男性或女性；未知一律落到 `unknown`，
 * 这样界面可以明确写"性别未收录"，而不是把缺失读成"没有"。
 */
export function resolveActorGender(profile) {
  const gender = typeof profile?.gender === "string" ? profile.gender.trim().toLowerCase() : "";
  return actorGenderValues.includes(gender) ? gender : "unknown";
}

/**
 * 是否明确标为男性。
 *
 * 演员视图、复制演员表等"默认屏蔽男演员"的地方共用这一份口径：
 * 只有 Amane 明确给出 `male` 才算，`unknown` / 缺失一律保留。
 */
export function isMaleActorProfile(profile) {
  return resolveActorGender(profile) === "male";
}

const maxActorMetadataTextLength = 80;

function toPositiveInteger(value, max = 999) {
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  const rounded = Math.round(number);
  return rounded > 0 && rounded <= max ? rounded : undefined;
}

function toText(value, maxLength = maxActorMetadataTextLength) {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text || text.length > maxLength) return undefined;
  return text;
}

/**
 * 只保留合法字段；非法/缺失字段直接丢弃，调用方可以安全地做对象展开。
 */
export function normalizeActorProfileMetadata(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const profile = source;
  const metadata = {};

  const gender = typeof profile.gender === "string" ? profile.gender.trim().toLowerCase() : "";
  if (actorGenderValues.includes(gender)) metadata.gender = gender;

  const height = toPositiveInteger(profile.height);
  const bust = toPositiveInteger(profile.bust);
  const waist = toPositiveInteger(profile.waist);
  const hip = toPositiveInteger(profile.hip);
  if (height !== undefined) metadata.height = height;
  if (bust !== undefined) metadata.bust = bust;
  if (waist !== undefined) metadata.waist = waist;
  if (hip !== undefined) metadata.hip = hip;

  const cup = toText(profile.cup, 8);
  if (cup !== undefined) metadata.cup = cup.toUpperCase();
  const birthday = toText(profile.birthday, 32);
  if (birthday !== undefined) metadata.birthday = birthday;
  const birthplace = toText(profile.birthplace);
  if (birthplace !== undefined) metadata.birthplace = birthplace;

  const amaneActorId = toPositiveInteger(profile.amaneActorId, Number.MAX_SAFE_INTEGER);
  if (amaneActorId !== undefined) metadata.amaneActorId = amaneActorId;
  if (typeof profile.amaneHasImage === "boolean") metadata.amaneHasImage = profile.amaneHasImage;

  return metadata;
}
