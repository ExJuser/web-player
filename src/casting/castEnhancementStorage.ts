import type { CastDeviceEnhancementProfile, CastEnhancementMode, CastSession } from "./castTypes";
const preferenceKey = "local-web-player:cast-enhancement";
const deviceProfilesKey = "local-web-player:cast-enhancement-devices";
const deviceProfileTtlMs = 30 * 24 * 60 * 60 * 1000;
const modes = new Set<CastEnhancementMode>(["off", "auto", "anime", "general"]);

export type CastEnhancementPreference = {
  mode: CastEnhancementMode;
  /**
   * 上一次非 off 的档位：关掉再打开时用它续上，而不是一律回落到"自动匹配"——
   * 用户明确选过"动画/线稿"，开关来回点一次不该把这个选择丢掉。
   */
  resumeMode?: CastEnhancementMode;
  prompted: boolean;
};

export const defaultCastEnhancementPreference: CastEnhancementPreference = {
  mode: "off",
  resumeMode: "auto",
  prompted: false,
};

export function readCastEnhancementPreference(storage: Pick<Storage, "getItem"> = window.localStorage): CastEnhancementPreference {
  try {
    const parsed = JSON.parse(storage.getItem(preferenceKey) || "null") as Partial<CastEnhancementPreference> | null;
    const mode = parsed?.mode && modes.has(parsed.mode) ? parsed.mode : "off";
    const resumeMode = parsed?.resumeMode && modes.has(parsed.resumeMode) && parsed.resumeMode !== "off"
      ? parsed.resumeMode
      : (mode !== "off" ? mode : "auto");
    return { mode, resumeMode, prompted: parsed?.prompted === true };
  } catch {
    return defaultCastEnhancementPreference;
  }
}

export function writeCastEnhancementPreference(
  preference: CastEnhancementPreference,
  storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage,
) {
  // 关掉增强时保留最近一次非 off 档位：下一次打开续上它，而不是回落到自动。
  const previous = readCastEnhancementPreference(storage);
  const resumeMode = preference.mode !== "off"
    ? preference.mode
    : (preference.resumeMode && preference.resumeMode !== "off" ? preference.resumeMode : previous.resumeMode ?? "auto");
  storage.setItem(preferenceKey, JSON.stringify({ mode: preference.mode, resumeMode, prompted: preference.prompted }));
}

function readDeviceProfiles(storage: Pick<Storage, "getItem">) {
  try {
    const parsed = JSON.parse(storage.getItem(deviceProfilesKey) || "{}") as Record<string, CastDeviceEnhancementProfile>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readCastDeviceEnhancementProfile(
  deviceId: string,
  storage: Pick<Storage, "getItem"> = window.localStorage,
  now = Date.now(),
) {
  const profile = readDeviceProfiles(storage)[deviceId];
  if (!profile || !Number.isFinite(profile.checkedAt) || now - profile.checkedAt > deviceProfileTtlMs) return null;
  return profile;
}

export function updateCastDeviceEnhancementProfile(
  deviceId: string,
  patch: Partial<Omit<CastDeviceEnhancementProfile, "checkedAt">>,
  storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage,
  now = Date.now(),
) {
  const profiles = readDeviceProfiles(storage);
  const current = readCastDeviceEnhancementProfile(deviceId, storage, now) ?? { checkedAt: now };
  profiles[deviceId] = {
    ...current,
    ...patch,
    failureReasons: { ...current.failureReasons, ...patch.failureReasons },
    checkedAt: now,
  };
  storage.setItem(deviceProfilesKey, JSON.stringify(profiles));
  return profiles[deviceId];
}

/**
 * 一次观测的"签名"：只有它变了才值得再写一次 localStorage。
 *
 * 已验证信号（实时 `speed`）也必须进签名：
 * 会话刚建立时还没有这个数字，签名先落定的话"这一档跑通了"这条观测就永远写不进去。
 */
export function castEnhancementObservationKey(session: CastSession) {
  const enhance = session?.enhance;
  const deviceId = session?.protocol === "dlna" ? session.deviceId : null;
  if (!session?.id || !deviceId || !enhance?.encoder || !enhance.targetHeight) return "";
  const verified = Number.isFinite(enhance.speed) && Number(enhance.speed) > 0 ? "speed" : "none";
  return [
    session.id,
    enhance.encoder,
    enhance.targetHeight,
    enhance.active ? "ok" : "pending",
    verified,
    JSON.stringify(enhance.attempts ?? []),
  ].join(":");
}

/**
 * 把一次真实观测（"这档跑通了"或"这档被拒/跟不上"）记进设备画像。
 *
 * 记录口径必须和会话状态完全一致，否则同一台电视会得到两套互相矛盾的记忆。
 * 纯 UI 便利数据，不进 `playerDataStoreVersion`；写入失败不影响当前会话。
 */
export function recordCastEnhancementObservation(
  session: CastSession,
  storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage,
  now = Date.now(),
) {
  const enhance = session?.enhance;
  const deviceId = session?.protocol === "dlna" ? session.deviceId : null;
  if (!deviceId || !enhance?.encoder || !enhance.targetHeight) return null;
  const capabilityKey = `${enhance.encoder}${enhance.targetHeight >= 2160 ? 2160 : 1440}` as "hevc2160" | "h2642160" | "hevc1440" | "h2641440";
  const verified = enhance.active && Number.isFinite(enhance.speed) && Number(enhance.speed) > 0;
  const failedAttempts = (enhance.attempts ?? []).filter((attempt) => ["deviceRejected", "receiverStalled", "transcodeTooSlow"].includes(attempt.reason));
  if (!verified && !failedAttempts.length) return null;
  const failureReasons: Record<string, string> = {};
  const failedCapabilities: Record<string, false> = {};
  failedAttempts.forEach((attempt) => {
    const key = `${attempt.encoder}${attempt.targetHeight >= 2160 ? 2160 : 1440}`;
    failedCapabilities[key] = false;
    failureReasons[key] = attempt.reason;
  });
  try {
    return updateCastDeviceEnhancementProfile(deviceId, {
      ...failedCapabilities,
      ...(verified ? { [capabilityKey]: true } : {}),
      ...(verified ? { transcodedMpegTs: true } : {}),
      ...(failedAttempts.length ? { failureReasons } : {}),
    }, storage, now);
  } catch {
    return null;
  }
}
