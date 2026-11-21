/**
 * 复制演员表的本机偏好。
 *
 * 只影响"复制演员名"弹窗里显示/复制哪些演员，不参与影片、标签或演员档案的持久化，
 * 所以走 localStorage，不写进 `PlayerPreferences`、也不动 `playerDataStoreVersion`。
 *
 * 默认屏蔽男演员：与演员视图默认只浏览非男性演员（`isActorBrowsable`）保持同一口径。
 * 只有档案明确标成 male 的演员会被过滤，性别未知/缺失的保留。
 */

export const actorCopyHideMaleActorsStorageKey = "actorCopyHideMaleActors";

/** 只认显式写入的 "false"；没存过或存坏了都按默认的"屏蔽"处理。 */
export function parseActorCopyHideMaleActors(raw: string | null | undefined): boolean {
  return raw !== "false";
}

export function readActorCopyHideMaleActors(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return parseActorCopyHideMaleActors(window.localStorage.getItem(actorCopyHideMaleActorsStorageKey));
  } catch {
    return true;
  }
}

export function writeActorCopyHideMaleActors(hideMaleActors: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(actorCopyHideMaleActorsStorageKey, hideMaleActors ? "true" : "false");
  } catch {
    // 隐私模式或存储被禁时静默失败，仅本次会话内有效。
  }
}
