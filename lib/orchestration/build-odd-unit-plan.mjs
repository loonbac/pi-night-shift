import { validateSpecList } from "./internal/validate-spec-list.mjs";
import { InlineImplementationForbiddenError } from "./inline-implementation-forbidden-error.mjs";
import { InvalidUnitPlanError } from "./invalid-unit-plan-error.mjs";

const WRITER_ROLE = "gentle-ai-worker";
const FEATURE_DOC_PREFIX = "odd/tasks/";

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Builds the immutable, ordered ODD unit execution plan for one item's
 * orchestrator session (S18/S24).
 *
 * S24: inline implementation is forbidden. `inlineImplementation: true`, or
 * any unit with `delegate: false` or a `writerRole` other than
 * `"gentle-ai-worker"`, throws `InlineImplementationForbiddenError`
 * immediately.
 *
 * S18: every unit must declare `{ taskId, specs, verificationCommand,
 * commitPerUnit: true }`. A unit missing a verification check or disabling
 * per-unit commits throws `InvalidUnitPlanError`.
 */
export function buildOddUnitPlan({ itemId, featureDocPath, units, inlineImplementation = false } = {}) {
  if (inlineImplementation === true) {
    throw new InlineImplementationForbiddenError({ reason: "inlineImplementation is true" });
  }

  if (!isNonEmptyString(itemId)) {
    throw new InvalidUnitPlanError({ reason: "itemId must be a non-empty string" });
  }
  if (!isNonEmptyString(featureDocPath) || !featureDocPath.trim().replace(/\/+$/, "").startsWith(FEATURE_DOC_PREFIX)) {
    throw new InvalidUnitPlanError({ reason: "featureDocPath must be under odd/tasks/" });
  }
  if (!Array.isArray(units) || units.length === 0) {
    throw new InvalidUnitPlanError({ reason: "units must be a non-empty array" });
  }

  const plan = [];
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i];
    if (typeof unit !== "object" || unit === null) {
      throw new InvalidUnitPlanError({ unitIndex: i, reason: "unit is not an object" });
    }

    // S24: delegation to a bounded writer is mandatory.
    if (unit.delegate === false) {
      throw new InlineImplementationForbiddenError({ unit, reason: `unit ${i} sets delegate: false` });
    }
    if (unit.writerRole !== undefined && unit.writerRole !== WRITER_ROLE) {
      throw new InlineImplementationForbiddenError({ unit, reason: `unit ${i} writerRole is ${JSON.stringify(unit.writerRole)}, expected ${WRITER_ROLE}` });
    }

    // S18: every unit ends in a check and is committed per unit.
    if (!isNonEmptyString(unit.taskId)) {
      throw new InvalidUnitPlanError({ unitIndex: i, reason: "unit missing taskId" });
    }
    const specResult = validateSpecList(unit.specs);
    if (!specResult.valid) {
      throw new InvalidUnitPlanError({ unitIndex: i, reason: specResult.reason });
    }
    if (!isNonEmptyString(unit.verificationCommand)) {
      throw new InvalidUnitPlanError({ unitIndex: i, reason: "unit missing verificationCommand verification check" });
    }
    if (unit.commitPerUnit !== true) {
      throw new InvalidUnitPlanError({ unitIndex: i, reason: "unit must set commitPerUnit: true" });
    }

    plan.push(
      Object.freeze({
        taskId: unit.taskId,
        specs: Object.freeze(specResult.specs.slice()),
        verificationCommand: unit.verificationCommand,
        commitPerUnit: true,
        delegate: true,
        writerRole: WRITER_ROLE,
      })
    );
  }

  return Object.freeze(plan);
}
