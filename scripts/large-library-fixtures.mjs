export const defaultLargeLibraryVideoCount = 20_000;

export function createLargeLibrarySearchRecords(count = defaultLargeLibraryVideoCount) {
  return Array.from({ length: count }, (_, index) => {
    const episode = String((index % 24) + 1).padStart(2, "0");
    const series = `系列 ${Math.floor(index / 24) + 1}`;
    return {
      id: `root-${index % 4}|${series}/${episode}.mkv|${1_000_000_000 + index}|${1_700_000_000_000 + index}`,
      title: `${series} 第 ${episode} 集`,
      path: `媒体库 ${index % 4}/${series}/${episode}.mkv`,
      score: index % 11,
      series,
      tags: [`标签 ${index % 200}`, index % 3 === 0 ? "中文字幕" : "高清"],
      actors: [`演员 ${index % 800}`],
      actorAliases: [`Actor ${index % 800}`],
      comment: index % 17 === 0 ? `第 ${episode} 集的备注` : "",
      highlightDescriptions: index % 13 === 0 ? [`高能片段 ${index % 50}`] : [],
      library: `媒体库 ${index % 4}`,
    };
  });
}

