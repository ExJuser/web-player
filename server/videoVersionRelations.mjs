/**
 * 版本关系推断：**本体已搬到 `shared/videoVersionRelations.mjs`**（前后端同一份实现）。
 *
 * 这里只做再导出，保持既有 import 路径不变；服务端 `server/videoVersionRelations.mjs` 同样是薄包装。
 */
export {
  createInferredVideoVersionRelationGroups,
  createVideoVersionRelationGroupId,
  mergeVideoVersionRelationGroups,
  normalizeVideoVersionRelationGroup,
  parseVideoVersion,
} from "../shared/videoVersionRelations.mjs";
