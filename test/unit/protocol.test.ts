import { describe, expect, it } from "vitest";
import {
  CLOSE_INCOMPATIBLE,
  ERROR_CODES,
  PROTOCOL_VERSION,
  TOOL_NAMES,
  UPDATE_REQUIRED,
  formatError,
  isCommandMessage,
  isHelloMessage,
  isListProfilesMessage,
  isProfileIdentity,
  isWelcomeMessage,
  profileIdentity,
  ToolError,
  type CommandMessage,
  type HelloMessage,
  type ListProfilesMessage,
} from "../../src/shared/protocol.js";

const profile = { id: "3f0cc8ef-7784-491a-8e7d-54d4ab570ca0", code: "3F0CC8EF" };
const sessionId = "81d36453-7435-4bc4-909e-8b891d87945f";
const selectionId = "f979c49d-99af-401d-8a23-9cf60bfdab2c";

describe("protocol", () => {
  it("formats errors with the code prefix", () => {
    expect(formatError("EXTENSION_OFF", "msg")).toBe("[EXTENSION_OFF] msg");
  });
  it("has exactly the error codes from the spec", () => {
    expect([...ERROR_CODES].sort()).toEqual(
      [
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
      ].sort(),
    );
  });
  it("ToolError carries its code and a prefixed message", () => {
    const e = new ToolError("TIMEOUT", "too slow");
    expect(e.code).toBe("TIMEOUT");
    expect(e.message).toBe("[TIMEOUT] too slow");
  });

  it("adds profile discovery, explicit selection and resumption", () => {
    expect(TOOL_NAMES).toEqual(expect.arrayContaining(["list_profiles", "select_profile", "resume_tab"]));
  });

  it("requires the same version on both sides and gives an actionable close reason", () => {
    expect(PROTOCOL_VERSION).toBe(2);
    const hello = { type: "hello", role: "relay", token: "secret", version: PROTOCOL_VERSION } satisfies HelloMessage;
    const welcome = { type: "welcome", version: PROTOCOL_VERSION };
    expect(isHelloMessage(hello)).toBe(true);
    expect(isWelcomeMessage(welcome)).toBe(true);
    for (const version of [undefined, 1, "2", 3]) {
      expect(isHelloMessage({ ...hello, version })).toBe(false);
      expect(isWelcomeMessage({ ...welcome, version })).toBe(false);
    }
    expect(CLOSE_INCOMPATIBLE).toBe(4406);
    expect(UPDATE_REQUIRED).toMatch(/update.*extension.*server/i);
    expect(new TextEncoder().encode(UPDATE_REQUIRED).length).toBeLessThanOrEqual(123);
  });

  it("accepts only a local UUID and its own eight-character code on the extension hello", () => {
    expect(profileIdentity).toBeTypeOf("function");
    expect(profileIdentity(profile.id)).toEqual(profile);
    const hello = {
      type: "hello", role: "extension", token: "secret", version: PROTOCOL_VERSION, profile,
    } satisfies HelloMessage;
    expect(isHelloMessage(hello)).toBe(true);
    expect(isHelloMessage({ ...hello, role: "relay" })).toBe(false);
    for (const bad of [undefined, null, { ...profile, id: profile.code }, { ...profile, code: "DEADBEEF" }]) {
      expect(isProfileIdentity(bad)).toBe(false);
      expect(isHelloMessage({ ...hello, profile: bad })).toBe(false);
    }
    expect(() => profileIdentity(profile.code)).toThrow();
  });

  it("requires session, selection and full profile on browser commands and rejects native tab numbers", () => {
    expect(isCommandMessage).toBeTypeOf("function");
    const command = {
      type: "command", id: "c1", tool: "resume_tab", args: { tabId: "opaque" },
      sessionId, profileId: profile.id, selectionId,
    } satisfies CommandMessage;
    expect(isCommandMessage(command)).toBe(true);
    for (const change of [
      { sessionId: undefined }, { selectionId: "" }, { profileId: profile.code },
      { args: { tabId: 42 } }, { args: null }, { tool: "select_profile" }, { tool: "list_profiles" },
    ]) {
      expect(isCommandMessage({ ...command, ...change })).toBe(false);
    }
  });

  it("allows a relay to discover profiles before selection without executing a browser command", () => {
    expect(isListProfilesMessage).toBeTypeOf("function");
    const list = { type: "command", id: "c2", tool: "list_profiles", args: {}, sessionId } satisfies ListProfilesMessage;
    expect(isListProfilesMessage(list)).toBe(true);
    expect(isListProfilesMessage({ ...list, sessionId: undefined })).toBe(false);
    expect(isListProfilesMessage({ ...list, tool: "read_page" })).toBe(false);
    expect(isCommandMessage(list)).toBe(false);
  });
});
