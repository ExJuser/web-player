import type { CastEnhancementMode } from "./castTypes";

const preferenceKey = "local-web-player:cast-enhancement";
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

