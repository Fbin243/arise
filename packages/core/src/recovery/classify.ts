import { ConfigError, PolicyError, messageOf, stepError } from "../fsm/errors.js";
import type { StepError } from "../fsm/types.js";

const PERMANENT = [
  /context[ _-]?(length|window)/i,
  /maximum context/i,
  /prompt is too long/i,
  /too many tokens in (the |your )?(prompt|request|input)/i,
  /exceeds? the (maximum )?(number of )?(input )?tokens/i,
];

const QUOTA = [
  /insufficient[_ ]quota/i,
  /credit balance/i,
  /out of credits?/i,
  /insufficient (credits?|funds|balance)/i,
  /(quota|credits?|tokens?) (has been |have been |is |are )?(exceeded|exhausted|depleted|used up)/i,
  /exceeded your (current )?(quota|usage|credit|plan)/i,
  /usage limit/i,
  /billing (hard )?limit/i,
  /payment required/i,
  /\b(invalid|incorrect|missing|expired) (api[ _-]?key|token|credentials?)\b/i,
  /\bunauthori[sz]ed\b/i,
  /\bauthentication (failed|error|required)\b/i,
  /\b(401|402)\b.*\b(error|status|http)\b|\b(error|status|http)\b.*\b(401|402)\b/i,
];

const TRANSIENT = [
  /\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ENOTFOUND|EPIPE)\b/,
  /socket hang up/i,
  /fetch failed/i,
  /network (error|is unreachable|connection)/i,
  /connection (reset|refused|closed|error|lost|aborted)/i,
  /(request|operation|connect|read|gateway|upstream)[ _-]?(timed? ?out|timeout)/i,
  /timed? ?out/i,
  /\boverloaded\b/i,
  /rate[ _-]?limit/i,
  /too many requests/i,
  /\b429\b/,
  /\b(http|status|code|error)[ :=/]*(\d\.\d )?5\d\d\b/i,
  /\b5\d\d (internal|bad|service|gateway)/i,
  /(temporarily|currently) unavailable/i,
  /service unavailable/i,
  /bad gateway/i,
  /gateway time-?out/i,
  /internal server error/i,
  /try again (later|in)/i,
  /stream (ended|closed|terminated) (unexpectedly|prematurely)/i,
  /unexpected end of (stream|json|input)/i,
  /\bat capacity\b/i,
];

export function classifyStepError(text: string): StepError {
  if (PERMANENT.some((p) => p.test(text))) return stepError("fatal", text);
  if (QUOTA.some((p) => p.test(text))) return stepError("quota", text);
  if (TRANSIENT.some((p) => p.test(text))) return stepError("transient", text);
  return stepError("fatal", text);
}

export function toStepError(e: unknown): StepError {
  if (e instanceof PolicyError) return stepError(e.needsHuman ? "needs_input" : "fatal", e.message);
  if (e instanceof ConfigError) return stepError("config", e.message);
  return classifyStepError(messageOf(e));
}
