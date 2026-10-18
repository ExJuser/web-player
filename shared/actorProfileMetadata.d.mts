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
};

export const actorGenderValues: ActorGender[];

export function normalizeActorProfileMetadata(source: unknown): ActorProfileMetadata;

export function isMaleActorProfile(profile: { gender?: ActorGender } | null | undefined): boolean;
