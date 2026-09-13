import type { CastDeviceEnhancementProfile, CastEnhancementMode, CastSession } from "./castTypes";
const preferenceKey = "local-web-player:cast-enhancement";
const deviceProfilesKey = "local-web-player:cast-enhancement-devices";
const deviceProfileTtlMs = 30 * 24 * 60 * 60 * 1000;
const modes = new Set<CastEnhancementMode>(["off", "auto", "anime", "general"]);

export type CastEnhancementPreference = {
  mode: CastEnhancementMode;
  prompted: boolean;
};

export const defaultCastEnhancementPreference: CastEnhancementPreference = {
  mode: "off",
  prompted: false,
};

export function readCastEnhancementPreference(storage: Pick<Storage, "getItem"> = window.localStorage): CastEnhancementPreference {
  try {
    const parsed = JSON.parse(storage.getItem(preferenceKey) || "null") as Partial<CastEnhancementPreference> | null;
    return {
      mode: parsed?.mode && modes.has(parsed.mode) ? parsed.mode : "off",
      prompted: parsed?.prompted === true,
    };
  } catch {
    return defaultCastEnhancementPreference;
  }
}

export function writeCastEnhancementPreference(
  preference: CastEnhancementPreference,
  storage: Pick<Storage, "setItem"> = window.localStorage,
) {
  storage.setItem(preferenceKey, JSON.stringify(preference));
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
 * 把一次真实观测（"这档跑通了"或"这档被拒/跟不上"）记进设备画像。
 *
 * 播放器投屏与挂机投屏共用这一份实现：挂机的档位是"会话级"的（整条队列一种编码），
 * 记录口径必须和普通投屏完全一致，否则同一台电视会得到两套互相矛盾的记忆。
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
  // 挂机没有长跑的转码流，只有逐段完成的切段：切段倍率 ≥1 同样算"这一档跑通了"。
  const verifiedIdle = enhance.active && Number.isFinite(enhance.segmentSeconds) && Number.isFinite(enhance.preparedSegments);
  const failedAttempts = (enhance.attempts ?? []).filter((attempt) => ["deviceRejected", "receiverStalled", "transcodeTooSlow"].includes(attempt.reason));
  if (!verified && !verifiedIdle && !failedAttempts.length) return null;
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
      ...(verified || verifiedIdle ? { [capabilityKey]: true } : {}),
      ...(verified || verifiedIdle ? { transcodedMpegTs: true } : {}),
      ...(failedAttempts.length ? { failureReasons } : {}),
    }, storage, now);
  } catch {
    return null;
  }
}
