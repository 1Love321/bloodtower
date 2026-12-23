// Reading an answer field by field. A missing or mistyped field is an error that names it, so a
// changed contract is found by its first use and not by an empty screen.
import { GfError } from "../../errors.ts";

type Json = Record<string, unknown>;

const TYPES = {
  string: (value: unknown): value is string => typeof value === "string",
  number: (value: unknown): value is number => typeof value === "number" && Number.isFinite(value),
  boolean: (value: unknown): value is boolean => typeof value === "boolean",
};
type Of = { string: string; number: number; boolean: boolean };

export class Fields {
  private readonly value: Json;
  private readonly at: string;
  constructor(value: unknown, at: string) {
    this.at = at;
    if (typeof value !== "object" || value === null || Array.isArray(value))
      this.wrong("", "object");
    this.value = value as Json;
  }

  private wrong(key: string, type: string): never {
    const name = key === "" ? this.at : `${this.at}.${key}`;
    throw new GfError("GF_AI_RESPONSE", `GameFoundry: ${name} is not the ${type} it should be.`);
  }

  private one<T extends keyof Of>(key: string, type: T): Of[T] {
    const value = this.value[key];
    if (!TYPES[type](value)) this.wrong(key, type);
    return value as Of[T];
  }

  has = (key: string): boolean => this.value[key] !== undefined && this.value[key] !== null;
  text = (key: string): string => this.one(key, "string");
  number = (key: string): number => this.one(key, "number");
  flag = (key: string): boolean => this.one(key, "boolean");
  in = (key: string): Fields => new Fields(this.value[key], `${this.at}.${key}`);

  /** A field GameFoundry may leave out. Present and mistyped is still wrong. */
  maybeText = (key: string): string | undefined => (this.has(key) ? this.text(key) : undefined);

  private list(key: string): unknown[] {
    const value = this.value[key];
    if (!Array.isArray(value)) this.wrong(key, "list");
    return value as unknown[];
  }

  texts(key: string): string[] {
    const list = this.list(key);
    if (!list.every(TYPES.string)) this.wrong(key, "list of words");
    return list as string[];
  }

  ids(key: string): number[] {
    const list = this.list(key);
    if (!list.every(TYPES.number)) this.wrong(key, "list of ids");
    return list as number[];
  }

  each<T>(key: string, read: (item: Fields) => T): T[] {
    return this.list(key).map((item, n) => read(new Fields(item, `${this.at}.${key}[${n}]`)));
  }
}
