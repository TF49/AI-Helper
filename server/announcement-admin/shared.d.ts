export interface Content {
  title: string;
  body: string;
  image: string;
  button: string;
  url: string;
  type: string;
  platform: string;
  priority: number;
  pinned: boolean;
  publishAt: number;
  expiresAt: number;
  minVersion: string;
  maxVersion: string;
  versions: string[];
  auto: boolean;
  later: boolean;
}
export function content(data: unknown): Content;
export function visible(
  a: Content,
  platform: string,
  version: string,
  now: number,
): boolean;
export function order(
  a: Content & { id: string },
  b: Content & { id: string },
): number;
export function important(type: string): boolean;
export const types: Record<string, string>;
export function markdown(root: HTMLElement, body: string): void;
export function versionOK(version: string): boolean;
