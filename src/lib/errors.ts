export type ErrorCode = "FEED_UNAVAILABLE" | "NOT_FOUND" | "BAD_PARAMS" | "INTERNAL";

export const OFFICIAL_SITE = "https://www.emergency.vic.gov.au/respond/";
/** The credit and link that Emergency Management Victoria's data notice asks for. */
export const DATA_SOURCE = "State of Victoria, Australia (VicEmergency)";
export const DATA_NOTICE = "https://www.emv.vic.gov.au/responsibilities/victorias-warning-system/emergency-data";
export const HOTLINE = "1800 226 226";

const CHECK_OFFICIAL = `Tell the user you could not check, that this does NOT mean there are no warnings or fire bans, and to look at ${OFFICIAL_SITE} or call the VicEmergency Hotline on ${HOTLINE} (000 if life is at risk).`;

const FIX: Record<ErrorCode, string> = {
  FEED_UNAVAILABLE: CHECK_OFFICIAL,
  NOT_FOUND: `The event may have ended or been replaced by a newer one, so this does not mean the danger is over. Search again for current ids, and point the user to ${OFFICIAL_SITE}.`,
  BAD_PARAMS: "Fix the arguments as described and call again.",
  INTERNAL: CHECK_OFFICIAL,
};

/** Survives Durable Object RPC, which drops custom error classes, by travelling as a plain value. */
export interface Failure {
  ok: false;
  code: ErrorCode;
  message: string;
}

export class ToolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function toErrorPayload(e: unknown) {
  const code = e instanceof ToolError ? e.code : "INTERNAL";
  const message = e instanceof ToolError ? e.message : "Something went wrong on this server, so current warnings could not be checked.";
  return { error: { code, message, fix: FIX[code] } };
}
