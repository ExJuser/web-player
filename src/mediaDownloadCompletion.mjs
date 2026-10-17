/**
 * 下载完成提示的纯判断。
 *
 * 一个条目从监测列表里消失，并不等于"下载完成"：用户在迅雷里删任务、
 * 任务失败后被清掉，也会让条目消失。真正的证据是**刷新后的媒体库里出现了对应文件**，
 * 再结合条目最后一次状态和文件是不是本轮新出现的来排除误报：
 *
 * - 最后一次是 `finishing` / `unconfirmed`：服务端已经确认文件，直接算完成；
 * - 否则只有视频 id 在刷新前不存在（本轮新出现）才算出完成——这覆盖了切到后台
 *   期间下载完成、回来时条目直接从 downloading 消失的情况；
 * - 文件本来就在库里、条目状态又不是完成态：多半是删掉了一个重复任务，不提示。
 */
export function selectRemovedDownloadItems(previousItems, nextItems) {
  const nextIds = new Set((nextItems ?? []).map((item) => item?.id).filter(Boolean));
  return (previousItems ?? []).filter((item) => Boolean(item) && !nextIds.has(item.id));
}

function normalizedRelativePath(value) {
  return String(value ?? "").replace(/\\/gu, "/");
}

function videoPathKey(mediaRootId, relativePath) {
  return `${mediaRootId}\u001f${normalizedRelativePath(relativePath)}`;
}

/**
 * 把消失的下载条目映射到刷新后的媒体库影片，并筛掉不能证明"下载完成"的条目。
 * 映射不上时宁可不出完成提示，也不拿一条不相干的影片冒充。
 */
export function resolveDownloadCompletionVideos({ removedItems, previousVideos, nextVideos } = {}) {
  const previousVideoIds = new Set((previousVideos ?? []).map((video) => video?.id).filter(Boolean));
  const nextByPath = new Map();
  for (const video of nextVideos ?? []) {
    if (!video || !video.mediaRootId || !video.id) continue;
    const key = videoPathKey(video.mediaRootId, video.relativePath);
    if (!nextByPath.has(key)) nextByPath.set(key, video);
  }

  const seenVideoIds = new Set();
  const resolved = [];
  for (const item of removedItems ?? []) {
    if (!item || !item.mediaRootId) continue;
    const video = nextByPath.get(videoPathKey(item.mediaRootId, item.relativePath));
    if (!video || seenVideoIds.has(video.id)) continue;
    const wasFinishing = item.state === "finishing" || item.state === "unconfirmed";
    const isNewVideo = !previousVideoIds.has(video.id);
    if (!wasFinishing && !isNewVideo) continue;
    seenVideoIds.add(video.id);
    resolved.push(video);
  }
  return resolved;
}
