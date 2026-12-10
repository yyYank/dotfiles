// 設定の読み込み。優先順位: CLI 引数 > プロジェクト(.prose-guard.json) > ユーザー(~/.config/prose-guard/config.json) > 同梱 config.json
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export type RuleSetting = boolean | Record<string, unknown>;

export type Profile = {
  maxRetries: number;
  technicalWritingPreset: boolean;
  rules: Record<string, RuleSetting>;
};

export type Config = {
  defaultProfile: string;
  profiles: Record<string, Profile>;
};

export class ConfigError extends Error {}

export const BUNDLED_CONFIG = fileURLToPath(new URL("../../config.json", import.meta.url));

export function userConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "prose-guard", "config.json");
}

function readJson(path: string): Partial<Config> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw new ConfigError(`設定ファイルを読めません: ${path}`);
  }
  try {
    const value = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new ConfigError(`設定ファイルが JSON オブジェクトではありません: ${path}`);
  }
}

function merge(base: Config, over: Partial<Config>): Config {
  const profiles = { ...base.profiles };
  for (const [name, p] of Object.entries(over.profiles ?? {})) {
    const prev = profiles[name] ?? { maxRetries: 0, technicalWritingPreset: false, rules: {} };
    profiles[name] = { ...prev, ...p, rules: { ...prev.rules, ...(p.rules ?? {}) } };
  }
  return { defaultProfile: over.defaultProfile ?? base.defaultProfile, profiles };
}

export function loadConfig(opts: { cwd?: string; env?: NodeJS.ProcessEnv; configPath?: string } = {}): Config {
  const cwd = opts.cwd ?? process.cwd();
  let config = readJson(BUNDLED_CONFIG) as Config;
  const layers = [userConfigPath(opts.env), join(cwd, ".prose-guard.json")];
  for (const path of layers) {
    if (existsSync(path)) config = merge(config, readJson(path));
  }
  if (opts.configPath) config = merge(config, readJson(opts.configPath));
  return config;
}

export function resolveProfile(config: Config, name?: string): Profile {
  const key = name ?? config.defaultProfile;
  const profile = config.profiles[key];
  if (!profile) throw new ConfigError(`未定義のプロファイルです: ${key}`);
  return profile;
}
