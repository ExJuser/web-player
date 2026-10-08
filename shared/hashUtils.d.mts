// shared/hashUtils.mjs 的类型声明。
// 算法本体在 .mjs（前后端共用），这里只描述它的公开签名。

export function fnv1aNumber(value: string): number;
export function fnv1aBase36(value: string): string;
export function fnv1aNumberSeeded(value: string, seed: number): number;
export function fnv1aNumberOverCodePoints(value: string): number;
