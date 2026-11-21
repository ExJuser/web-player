// shared/actorProfileMetadata.mjs 的类型声明。
// 归一化本体在 .mjs（前后端共用），这里只描述公开签名。

export type ActorGender = "male" | "female" | "unknown";

export type ActorProfileMetadata = {
  gender?: ActorGender;
  height?: number;
  bust?: number;
  waist?: number;
  hip?: number;
  cup?: string;
  birthday?: string;
  birthplace?: string;
  amaneActorId?: number;
  /** Amane 是否给这位演员存过头像；false 时客户端不再请求图片接口。 */
  amaneHasImage?: boolean;
};

export const actorGenderValues: ActorGender[];

export function normalizeActorProfileMetadata(source: unknown): ActorProfileMetadata;

/** 缺失/非法值一律归一为 `unknown`，不猜测。 */
export function resolveActorGender(profile: { gender?: ActorGender } | null | undefined): ActorGender;

export function isMaleActorProfile(profile: { gender?: ActorGender } | null | undefined): boolean;
