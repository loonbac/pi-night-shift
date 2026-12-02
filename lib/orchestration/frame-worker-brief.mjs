import { validateSpecList } from "./internal/validate-spec-list.mjs";
import { InvalidWorkerBriefError } from "./invalid-worker-brief-error.mjs";

export const DEFAULT_REPORT_FIELDS = Object.freeze(["coveredSpecs", "verificationOutput", "commitSha", "riskLine"]);
export const WORKER_AGENT = "gentle-ai-worker";

const FEATURE_DOC_PREFIX = "odd/tasks/";

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function requireRepositoryRelativePath(value, field, label) {
  if (!isNonEmptyString(value)) {
    throw new InvalidWorkerBriefError({ field, reason: `${label} must be a non-empty string` });
  }
  const normalized = value.trim().replace(/\/+$/, "");
  const unbounded = normalized.length === 0 || normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/");
  if (unbounded) {
    throw new InvalidWorkerBriefError({ field, reason: `${label} must be a repository-relative path, got ${JSON.stringify(value)}` });
  }
  return normalized;
}

function requireEditSurface(surface) {
  return requireRepositoryRelativePath(surface, "allowedEditSurfaces", "allowedEditSurfaces entry");
}

function renderPrompt({ taskId, featureDocPath, specs, sliceTitle, allowedEditSurfaces, worktreePath, verificationCommand, reportFields }) {
  const specLine = specs.join(", ");
  const surfaceLines = allowedEditSurfaces.map((s) => `  - ${s}`).join("\n");
  const fieldLines = reportFields.map((f) => `  - ${f}`).join("\n");
  return [
    `You are a Gentle AI writer working slice "${sliceTitle}" of task ${taskId}.`,
    ``,
    `Feature document: ${featureDocPath}`,
    `Specs to cover: ${specLine}`,
    ``,
    `You may only edit these repository-relative surfaces:`,
    surfaceLines,
    ``,
    `Your writing worktree: ${worktreePath}`,
    ``,
    `Verification command (must pass before this unit is proven):`,
    `  ${verificationCommand}`,
    ``,
    `Report back exactly these fields:`,
    fieldLines,
  ].join("\n");
}

/**
 * Frames a self-contained worker brief for a slice (S20). Validates every
 * required field and throws `InvalidWorkerBriefError` on a missing or
 * unbounded field. Returns a frozen brief object plus a rendered prompt
 * ready for `subagent_run` with agent `"gentle-ai-worker"`.
 */
export function frameWorkerBrief({
  taskId,
  featureDocPath,
  specs,
  sliceTitle,
  allowedEditSurfaces,
  worktreePath,
  verificationCommand,
  reportFields,
} = {}) {
  if (!isNonEmptyString(taskId)) {
    throw new InvalidWorkerBriefError({ field: "taskId", reason: "taskId must be a non-empty string" });
  }

  if (!isNonEmptyString(featureDocPath)) {
    throw new InvalidWorkerBriefError({ field: "featureDocPath", reason: "featureDocPath must be a non-empty string" });
  }
  const normalizedDocPath = featureDocPath.trim().replace(/\/+$/, "");
  if (normalizedDocPath === FEATURE_DOC_PREFIX || !normalizedDocPath.startsWith(FEATURE_DOC_PREFIX)) {
    throw new InvalidWorkerBriefError({ field: "featureDocPath", reason: `featureDocPath must be under odd/tasks/, got ${JSON.stringify(featureDocPath)}` });
  }

  const specResult = validateSpecList(specs);
  if (!specResult.valid) {
    throw new InvalidWorkerBriefError({ field: "specs", reason: specResult.reason });
  }

  if (!isNonEmptyString(sliceTitle)) {
    throw new InvalidWorkerBriefError({ field: "sliceTitle", reason: "sliceTitle must be a non-empty string" });
  }

  if (!Array.isArray(allowedEditSurfaces) || allowedEditSurfaces.length === 0) {
    throw new InvalidWorkerBriefError({ field: "allowedEditSurfaces", reason: "allowedEditSurfaces must be a non-empty array" });
  }
  const surfaces = allowedEditSurfaces.map(requireEditSurface);

  if (!isNonEmptyString(worktreePath)) {
    throw new InvalidWorkerBriefError({ field: "worktreePath", reason: "worktreePath must be a non-empty string" });
  }

  if (!isNonEmptyString(verificationCommand)) {
    throw new InvalidWorkerBriefError({ field: "verificationCommand", reason: "verificationCommand must be a non-empty string" });
  }

  const fields = reportFields ?? DEFAULT_REPORT_FIELDS;
  if (!Array.isArray(fields) || fields.length === 0 || !fields.every(isNonEmptyString)) {
    throw new InvalidWorkerBriefError({ field: "reportFields", reason: "reportFields must be a non-empty array of strings" });
  }

  const prompt = renderPrompt({
    taskId,
    featureDocPath: normalizedDocPath,
    specs: specResult.specs,
    sliceTitle,
    allowedEditSurfaces: surfaces,
    worktreePath,
    verificationCommand,
    reportFields: fields,
  });

  return Object.freeze({
    taskId,
    featureDocPath: normalizedDocPath,
    specs: Object.freeze(specResult.specs.slice()),
    sliceTitle,
    allowedEditSurfaces: Object.freeze(surfaces.slice()),
    worktreePath,
    verificationCommand,
    reportFields: Object.freeze(fields.slice()),
    agent: WORKER_AGENT,
    prompt,
  });
}
