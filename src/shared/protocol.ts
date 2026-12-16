export const ERROR_CODES = [
  "NOT_CONNECTED",
  "PROTOCOL_MISMATCH",
  "PROFILE_REQUIRED",
  "PROFILE_AMBIGUOUS",
  "PROFILE_NOT_FOUND",
  "EXTENSION_OFF",
  "DOMAIN_BLOCKED",
  "ELEMENT_NOT_FOUND",
  "ELEMENT_DISABLED",
  "ELEMENT_COVERED",
  "TAB_NOT_FOUND",
  "TAB_NOT_OWNED",
  "TAB_PAUSED",
  "FOCUS_REQUIRED",
  "TIMEOUT",
  "UNSUPPORTED_PAGE",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const BROWSER_TOOLS = [
  "read_page",
  "click",
  "type",
  "fill_form",
  "navigate",
  "list_tabs",
  "switch_tab",
  "new_tab",
  "close_tab",
  "resume_tab",
  "screenshot",
] as const;
export type BrowserToolName = (typeof BROWSER_TOOLS)[number];
export const TOOL_NAMES = ["list_profiles", "select_profile", ...BROWSER_TOOLS] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const PROTOCOL_VERSION = 2;
export const CLOSE_INCOMPATIBLE = 4406;
export const UPDATE_REQUIRED = "Incompatible protocol. Update both the Chrome extension and the MCP server.";

/** Only the code is shown by MCP and the popup. Routing always uses the full UUID. */
export interface ProfileIdentity {
  id: string;
  code: string;
}

function isProfileId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function profileIdentity(id: string): ProfileIdentity {
  if (!isProfileId(id)) throw new TypeError("Expected a local profile UUID.");
  return { id, code: id.slice(0, 8).toUpperCase() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isProfileIdentity(value: unknown): value is ProfileIdentity {
  return isRecord(value) && isProfileId(value.id) && value.code === profileIdentity(value.id).code;
}

export type HelloMessage = {
  type: "hello";
  version: typeof PROTOCOL_VERSION;
  token: string;
} & ({ role: "extension"; profile: ProfileIdentity } | { role: "relay"; profile?: never });
export type Role = HelloMessage["role"];

export interface WelcomeMessage {
  type: "welcome";
  version: typeof PROTOCOL_VERSION;
}

/** The bridge must also authenticate the token and check the role against the origin. */
export function isHelloMessage(value: unknown): value is HelloMessage {
  if (!isRecord(value) || value.type !== "hello" || value.version !== PROTOCOL_VERSION || !isIdentifier(value.token)) {
    return false;
  }
  return value.role === "extension"
    ? isProfileIdentity(value.profile)
    : value.role === "relay" && value.profile === undefined;
}

export function isWelcomeMessage(value: unknown): value is WelcomeMessage {
  return isRecord(value) && value.type === "welcome" && value.version === PROTOCOL_VERSION;
}

export interface CommandContext {
  sessionId: string;
  profileId: string;
  /** Rotate on profile changes so old element references cannot be reused. */
  selectionId: string;
}

export interface CommandMessage extends CommandContext {
  type: "command";
  id: string;
  tool: BrowserToolName;
  args: Record<string, unknown> & { tabId?: string };
}

/** Relay to owner only. Returns ProfileIdentity[]. select_profile stays local to the MCP session. */
export interface ListProfilesMessage {
  type: "command";
  id: string;
  sessionId: string;
  tool: "list_profiles";
  args: Record<string, never>;
}

function isRequest(value: unknown): value is Record<string, unknown> & { args: Record<string, unknown> } {
  return isRecord(value) && value.type === "command" && isIdentifier(value.id)
    && isIdentifier(value.sessionId) && isRecord(value.args);
}

export function isListProfilesMessage(value: unknown): value is ListProfilesMessage {
  return isRequest(value) && value.tool === "list_profiles" && Object.keys(value.args).length === 0;
}

export function isCommandMessage(value: unknown): value is CommandMessage {
  return isRequest(value) && isProfileId(value.profileId) && isIdentifier(value.selectionId)
    && typeof value.tool === "string" && (BROWSER_TOOLS as readonly string[]).includes(value.tool)
    && (value.args.tabId === undefined || isIdentifier(value.args.tabId));
}

export type ResultMessage =
  | { type: "result"; id: string; ok: true; data: unknown }
  | { type: "result"; id: string; ok: false; error: { code: ErrorCode; message: string } };

export type WireMessage = HelloMessage | WelcomeMessage | ListProfilesMessage | CommandMessage | ResultMessage;

/** WebSocket close code for failed authentication. */
export const CLOSE_UNAUTHORIZED = 4401;

export function formatError(code: ErrorCode, message: string): string {
  return `[${code}] ${message}`;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

export class ToolError extends Error {
  readonly code: ErrorCode;
  /** Message without the code prefix. */
  readonly detail: string;

  constructor(code: ErrorCode, detail: string) {
    super(formatError(code, detail));
    this.name = "ToolError";
    this.code = code;
    this.detail = detail;
  }
}
