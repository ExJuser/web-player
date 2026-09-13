import type { CastDeviceEnhancementProfile, CastEnhancementMode } from "./castTypes";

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
