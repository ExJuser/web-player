import { describeThunderLink } from "../src/thunderLinkCore.mjs";
import { matchDownloadAgainstLibrary } from "./downloadLibraryMatch.mjs";

/**
 * 「交给迅雷之前，库里是不是已经有这部片」的判定。
 *
 * 以前只有等任务出现在迅雷任务库里之后（`thunderDownloadMonitor` 的首次采样）才会命中，
 * 用户往往要等几 GB 下完才发现媒体库里早就有同一部。磁力的 `dn` 与 ed2k 的文件名
 * 通常就带番号，所以拉起迅雷前先用**同一套**番号口径（`downloadLibraryMatch.mjs`，
 * 底层是 `src/videoAvidCore.mjs`）查一遍库：命中就把结论交回界面，由用户决定还要不要下。
 *
 * 这里只做纯计算：调用方把「库内影片索引」和「下载链接」喂进来，方便直接测。
 * 不读文件、不跑 ffprobe、不写任何状态，也不判断迅雷是否已装。
 */

/**
 * 逐条链接查库，返回命中的条目。
 *
 * - 链接按 `kind + id` 去重，与 `openThunderLinks` 的拉起口径一致；
 * - 没有展示名、展示名认不出番号且文件名也对不上时不命中；
 * - 磁力在拉起前拿不到最终体积（`downloadBytes` 为 null），ed2k 链接自带体积，
 *   所以 ed2k 的 `sizeComparison` 是真实结论，磁力那边只是“未比较”；
 * - `avid` 只在对上番号时给出（`ABP-123`），退回到同名文件时留空，界面据此换文案。
 *
 * `libraryIndex` 为 null / 空索引时返回空数组。调用方必须把这种情况当"查不了"，
 * 不能当成"库里没有"——是否需要提示由调用方按索引是否可读决定。
 */
export function matchThunderLinksAgainstLibrary(links, libraryIndex) {
  if (!libraryIndex || typeof libraryIndex.get !== "function" || libraryIndex.size === 0) return [];
  const duplicates = [];
  const seen = new Set();
  for (const value of Array.isArray(links) ? links : []) {
    const candidate = describeThunderLink(value);
    if (!candidate) continue;
    const key = `${candidate.kind}:${candidate.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const libraryMatch = matchDownloadAgainstLibrary(
      { displayName: candidate.displayName, downloadBytes: candidate.sizeBytes },
      libraryIndex,
    );
    if (!libraryMatch) continue;
    duplicates.push({
      kind: candidate.kind,
      id: candidate.id,
      displayName: candidate.displayName,
      sizeBytes: candidate.sizeBytes,
      avid: libraryMatch.basis === "avid" ? libraryMatch.key : "",
      libraryMatch,
    });
  }
  return duplicates;
}
