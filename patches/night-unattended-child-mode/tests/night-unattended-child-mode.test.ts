/**
 * S1-S6 of odd/tasks/night-unattended-child-mode.md, measured on the bytes the patch writes.
 *
 * Every case exercises the pure patch functions (md5, classify, anchorsResolve,
 * patchText, verifyPatched, settledModeFromEnv) plus the `check`/`revert` command line,
 * against pristine bytes resolved at run time: the recorded backup first, then the
 * installed package, always verified by SHA-256 against
 * tests/fixtures/night-unattended-child-mode.fixture.json. Pristine bytes are never
 * committed, and a present file that does not hash to the record is a failure, never a
 * recompute.
 *
 * The pristine bytes of extensions/gentle-ai.ts are the same-clone-worktree-fence
 * patched build (md5 febab79230d8fb833a62807a8a3b5441) - this module composes strictly
 * after that one - so the resolution below treats the installed file as pristine only
 * while its SHA-256 matches the fixture.
 *
 * Scratch state (the `check`/`revert` command-line cases) lives in a fresh mkdtemp under
 * the system temp directory and is removed in teardown; nothing is written inside the
 * worktree and the live installation is never modified.
 */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
	BACKUP_PREFIX,
	GENTLE_PI_VERSION,
	MODE_ENV_VAR,
	PATCH_MARKER,
	TARGETS,
	anchorsResolve,
	classify,
	defaultPaths,
	md5,
	patchText,
	planRestore,
	revert,
	settledModeFromEnv,
	verifyPatched,
	type TargetSpec,
} from '../night-unattended-child-mode-patch.ts';

const MODULE_DIR = dirname(import.meta.dirname);
const PATCH_FILE = join(MODULE_DIR, 'night-unattended-child-mode-patch.ts');
const INSTALL = join(homedir(), '.pi', 'agent', 'npm', 'node_modules', 'gentle-pi');

interface FileRecord {
	md5: string;
	sha256: string;
	md5Patched?: string;
	pristineOf?: string;
}

const FIXTURE = JSON.parse(
	readFileSync(join(import.meta.dirname, 'fixtures', 'night-unattended-child-mode.fixture.json'), 'utf8'),
) as { version: string; files: Record<string, FileRecord> };

const RUNNER = 'lib/agents-runner.ts';
const AI = 'extensions/gentle-ai.ts';
const AI_PRISTINE_MD5 = 'febab79230d8fb833a62807a8a3b5441';

function sha256(text: string): string {
	return createHash('sha256').update(text).digest('hex');
}

function specFor(file: string): TargetSpec {
	const found = TARGETS.find((spec) => spec.file === file);
	assert.ok(found, 'the patch has no target for ' + file);
	return found;
}

/**
 * The recorded backups this module has written, newest first: an `apply` already run on
 * this machine leaves the pristine bytes there, which is the first source a test reads.
 */
function backupSources(file: string): string[] {
	const backups = defaultPaths().backups;
	if (!existsSync(backups)) return [];
	const dirs = readdirSync(backups)
		.filter((name) => name.startsWith(BACKUP_PREFIX))
		.sort()
		.reverse();
	const sources: string[] = [];
	for (const dir of dirs) {
		const manifestPath = join(backups, dir, 'manifest.json');
		const copy = join(backups, dir, file);
		if (!existsSync(manifestPath) || !existsSync(copy)) continue;
		try {
			const files = (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: unknown }).files;
			if (!Array.isArray(files)) continue;
			const entry = files.find((item) => (item as { file?: unknown }).file === file) as { md5?: unknown } | undefined;
			if (entry?.md5 !== FIXTURE.files[file]?.md5) continue;
		} catch {
			continue;
		}
		sources.push(copy);
	}
	return sources;
}

interface Pristine {
	ok: true;
	text: string;
	label: string;
}

/**
 * Resolve one pristine target, verifying it against the fixture. Backup first, then the
 * installed package while it is still unpatched. A present file that does not hash to
 * the record is a failure (the build changed or another patch was applied out of
 * order), never a silent recompute; nothing available is a visible skip reason.
 */
function pristine(file: string): Pristine | { ok: false; reason: string } {
	const record = FIXTURE.files[file];
	assert.ok(record, 'no fixture record for ' + file);
	const candidates = [...backupSources(file), join(INSTALL, file)];
	const problems: string[] = [];
	for (const path of candidates) {
		if (!existsSync(path)) continue;
		const text = readFileSync(path, 'utf8');
		const digest = sha256(text);
		if (digest !== record.sha256) {
			// The installed package may legitimately be patched already (its bytes are
			// md5Patched); only a file that is neither is a hard failure.
			if (record.md5Patched !== undefined && md5(text) === record.md5Patched) {
				problems.push(path + ' is already patched (md5 ' + record.md5Patched + ')');
				continue;
			}
			throw new Error(
				path + ' hashes to ' + digest + ', the fixture says ' + record.sha256 + ' (build changed or another patch applied out of order)',
			);
		}
		assert.equal(md5(text), record.md5, file + ': fixture md5 and sha256 disagree with the bytes');
		return { ok: true, text, label: path };
	}
	return { ok: false, reason: file + ' has no pristine copy: ' + (problems.join('; ') || 'not installed under ' + INSTALL) };
}

function pristineOf(t: { skip(message?: string): void }, file: string): string | undefined {
	const resolved = pristine(file);
	if (resolved.ok) return resolved.text;
	t.skip(resolved.reason);
	return undefined;
}
function patchedOf(file: string): string {
	const text = pristine(file);
	assert.ok(text.ok, text.ok ? '' : text.reason);
	const spec = specFor(file);
	const patched = patchText(text.text, spec);
	assert.ok(patched.ok, patched.ok ? '' : patched.reason);
	return patched.text;
}

/* ------------------------------------------------ the target list and the digests */

test('the target list is exactly the two files this patch edits, and no target is extensions/gentle-agents.ts', () => {
	assert.deepEqual(
		TARGETS.map((spec) => spec.file),
		[RUNNER, AI],
		'the target list is the closed set this patch writes; extensions/gentle-agents.ts belongs to peer-messaging/',
	);
	for (const spec of TARGETS) {
		assert.ok(!spec.file.includes('gentle-agents'), spec.file + ': this module no longer edits extensions/gentle-agents.ts');
		for (const edit of spec.edits) {
			assert.ok(!edit.replacement.includes('gentle-agents'), spec.file + ': a replacement still points at extensions/gentle-agents.ts');
			assert.ok(!edit.anchor.includes('gentle-agents'), spec.file + ': an anchor still points at extensions/gentle-agents.ts');
		}
	}
});

test('every digest in the fixture is regenerated from reality: pristine, patched and the pinned version', (t) => {
	assert.equal(GENTLE_PI_VERSION, '5.1.0');
	assert.equal(FIXTURE.version, GENTLE_PI_VERSION);
	// Every fixture record is a target and every target is a fixture record: no orphan.
	assert.deepEqual(Object.keys(FIXTURE.files).sort(), TARGETS.map((spec) => spec.file).sort());
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return;
		const record = FIXTURE.files[file]!;
		const spec = specFor(file);
		assert.equal(md5(text), record.md5, file + ': the fixture md5 is not the md5 of the pristine bytes');
		assert.equal(sha256(text), record.sha256, file + ': the fixture sha256 is not the sha256 of the pristine bytes');
		assert.equal(spec.md5, record.md5, file + ': the patch and the fixture disagree about the pristine md5');
		const patched = patchText(text, spec);
		assert.ok(patched.ok, file + ': ' + (patched.ok ? '' : patched.reason));
		assert.ok(record.md5Patched !== undefined, file + ': the fixture records no md5Patched');
		assert.equal(md5(patched.text), record.md5Patched, file + ': the fixture md5Patched is not the md5 of the bytes the patch writes');
		assert.equal(spec.md5Patched, record.md5Patched, file + ': the patch and the fixture disagree about the patched md5');
	}
	// The installed package must be the build this patch is pinned to, or say so.
	const pkg = JSON.parse(readFileSync(join(INSTALL, 'package.json'), 'utf8')) as { version?: string };
	assert.equal(pkg.version, GENTLE_PI_VERSION, 'the installed gentle-pi is not the pinned build');
});

/* ------------------------------------------------------- anchors and patching */

test('every anchor resolves exactly once in the pristine file it targets', (t) => {
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return;
		const spec = specFor(file);
		assert.ok(anchorsResolve(text, spec), file + ': some anchor does not occur exactly once in the pristine bytes');
		for (const edit of spec.edits) {
			assert.equal(text.split(edit.anchor).length - 1, 1, file + ': anchor occurs ' + (text.split(edit.anchor).length - 1) + ' times, expected 1');
		}
	}
});

test('patching is idempotent and marker-guarded', (t) => {
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return;
		const spec = specFor(file);
		const first = patchText(text, spec);
		assert.ok(first.ok, file + ': ' + (first.ok ? '' : first.reason));
		assert.equal(first.changed, true, file + ': patching the pristine bytes changed nothing');
		assert.ok(first.text.includes(PATCH_MARKER), file + ': the patched bytes do not carry the marker');
		const second = patchText(first.text, spec);
		assert.ok(second.ok, file + ': re-patching failed: ' + (second.ok ? '' : second.reason));
		assert.equal(second.changed, false, file + ': re-patching changed the bytes (not idempotent)');
		assert.equal(second.text, first.text, file + ': re-patching produced different bytes');
		assert.equal(verifyPatched(first.text, spec), undefined, file + ': a replacement did not land exactly once');
	}
});

test('the patched text of every target matches the recorded md5Patched and classifies as patched', (t) => {
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return;
		const spec = specFor(file);
		const patched = patchText(text, spec);
		assert.ok(patched.ok, file + ': ' + (patched.ok ? '' : patched.reason));
		assert.equal(classify(patched.text, spec), 'patched', file + ': classify does not recognize the patch output');
		assert.equal(classify(text, spec), 'clean', file + ': classify does not recognize the pristine bytes');
		// Drift that breaks an anchor outright (removed, not edited) is 'different-version'.
		const broken = text.replace(spec.edits[0]!.anchor, '');
		assert.equal(classify(broken, spec), 'different-version', file + ': classify accepted an anchor-breaking drift');
	}
});

test('the patch changes only its anchors: undoing the replacements restores the pristine bytes exactly', (t) => {
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return;
		const spec = specFor(file);
		const patched = patchText(text, spec);
		assert.ok(patched.ok, patched.ok ? '' : patched.reason);
		let restored = patched.text;
		for (const edit of spec.edits) restored = restored.split(edit.replacement).join(edit.anchor);
		assert.equal(restored, text, file + ': the patch changed something outside its anchors');
	}
});

/* -------------------------------------- what must stay byte-identical (S6, design 1-2) */

test('the two flag lines stay byte-identical: yoloActive and superYoloActive keep `primaryToolCall &&`', (t) => {
	const text = pristineOf(t, AI);
	if (text === undefined) return;
	const patched = patchedOf(AI);
	for (const line of [
		'\t\tconst yoloActive = primaryToolCall && settledMode === "yolo";',
		'\t\tconst superYoloActive = primaryToolCall && settledMode === "super-yolo";',
	]) {
		assert.ok(text.includes(line), 'the pristine bytes do not carry ' + line.trim());
		assert.ok(patched.includes(line), AI + ': the patch changed a flag line, so a child would inherit bash auto-approval');
		assert.equal(patched.split(line).length - 1, 1, AI + ': the flag line ' + line.trim() + ' occurs more than once');
	}
	// The two new fence-only locals exist, and they are the only mode reads without
	// `primaryToolCall`, which is what keeps the fence out of a headless child.
	assert.ok(patched.includes('\t\tconst fenceYoloActive = settledMode === "yolo";'), AI + ': no fence-only yolo local');
	assert.ok(patched.includes('\t\tconst fenceSuperYoloActive = settledMode === "super-yolo";'), AI + ': no fence-only super-yolo local');
	for (const local of ['fenceYoloActive', 'fenceSuperYoloActive']) {
		assert.ok(!patched.includes(local + ' = primaryToolCall'), AI + ': ' + local + ' still requires primaryToolCall, so a child would never inherit the fence decision');
	}
});

test('the command-policy segment that receives yoloActive is byte-identical to pristine', (t) => {
	const text = pristineOf(t, AI);
	if (text === undefined) return;
	const patched = patchedOf(AI);
	const start = text.indexOf('const commandDenied = await evaluateBashPolicies(');
	assert.ok(start >= 0, 'the command-policy call is missing from the pristine bytes');
	const end = text.indexOf('if (commandDenied) return commandDenied;', start);
	assert.ok(end > start, 'the command-policy call has no closing statement in the pristine bytes');
	const segment = text.slice(start, end);
	assert.ok(segment.includes('\t\t\tyoloActive,\n'), 'the pristine command-policy call does not pass yoloActive');
	assert.ok(segment.includes('\t\t\tsuperYoloActive,\n'), 'the pristine command-policy call does not pass superYoloActive');
	assert.equal(
		patched.split(segment).length - 1,
		1,
		AI + ': the segment passing yoloActive into the command policies changed; bash-command auto-approval would be inherited',
	);
});

test('the fence condition changes only its two flag reads, character for character otherwise', (t) => {
	const text = pristineOf(t, AI);
	if (text === undefined) return;
	const patched = patchedOf(AI);
	const pristineFence = '\t\tif (!superYoloActive && (!yoloActive || event.toolName === "write" || event.toolName === "edit") && isRecord(event.input)) {';
	const patchedFence = '\t\tif (!fenceSuperYoloActive && (!fenceYoloActive || event.toolName === "write" || event.toolName === "edit") && isRecord(event.input)) {';
	assert.ok(text.includes(pristineFence), 'the pristine fence line moved');
	assert.ok(!patched.includes(pristineFence), AI + ': the fence still reads the primary-only flags');
	assert.equal(patched.split(patchedFence).length - 1, 1, AI + ': the patched fence line does not occur exactly once');
	// Same line, same names, only the two reads renamed.
	assert.equal(patchedFence.split('fenceYoloActive').join('yoloActive').split('fenceSuperYoloActive').join('superYoloActive'), pristineFence);
	for (const untouched of ['isWithinPath', 'isTempTarget', 'isIndexedSkillTarget']) {
		assert.ok(patched.includes(untouched), AI + ': the patch removed ' + untouched);
	}
});

/* ------------------------------------------------------- the mode validation (S4) */

test('settledModeFromEnv accepts only the exact policy literals', () => {
	assert.equal(settledModeFromEnv('yolo'), 'yolo');
	assert.equal(settledModeFromEnv('super-yolo'), 'super-yolo');
});

test('normal, auto, empty, undefined, absent and garbage all resolve to "normal"', () => {
	for (const value of ['normal', 'auto', '', ' ', 'YOLO', 'Super-Yolo', 'super-yolo ', 'yolo\n', 'undefined', 'null', '1', 'true', '{}', 'yolo,super-yolo']) {
		assert.equal(settledModeFromEnv(value), 'normal', 'value ' + JSON.stringify(value) + ' must not pass');
	}
	assert.equal(settledModeFromEnv(undefined), 'normal', 'an absent variable must not pass');
});

/* ---------------------------------------- the child's fence decision (design 3, 4, 5, 6) */

interface ChildDecision {
	fenceApplies: (verb: string) => boolean;
	/** The flag the command policies read: true only for a primary call in yolo. */
	commandPolicyYoloActive: boolean;
	commandPolicySuperYoloActive: boolean;
}

/**
 * The patched handler's own lines, transcribed in order. Every line this model mirrors
 * is asserted to exist verbatim in the patched bytes by the test below, so the model
 * cannot drift away from what the patch writes.
 */
function childDecision(envValue: string | undefined): ChildDecision {
	const primaryToolCall = false; // a subagent child: GENTLE_PI_AGENTS_CHILD === "1"
	const settledMode: 'yolo' | 'super-yolo' | 'normal' | 'auto' = primaryToolCall ? 'yolo' : settledModeFromEnv(envValue);
	const yoloActive = primaryToolCall && settledMode === 'yolo';
	const superYoloActive = primaryToolCall && settledMode === 'super-yolo';
	const fenceYoloActive = settledMode === 'yolo';
	const fenceSuperYoloActive = settledMode === 'super-yolo';
	return {
		fenceApplies: (verb: string) => !fenceSuperYoloActive && (!fenceYoloActive || verb === 'write' || verb === 'edit'),
		commandPolicyYoloActive: yoloActive,
		commandPolicySuperYoloActive: superYoloActive,
	};
}

test('the model of the child decision is transcribed from the patched bytes, not invented', (t) => {
	const text = pristineOf(t, AI);
	if (text === undefined) return;
	const patched = patchedOf(AI);
	for (const line of [
		'\t\tconst settledMode = primaryToolCall ? await yolo.mode(ctx, { toolCallId: event.toolCallId }) : settledModeFromEnv(permissionEnvironment[' +
			JSON.stringify(MODE_ENV_VAR) +
			']);',
		'\t\tconst yoloActive = primaryToolCall && settledMode === "yolo";',
		'\t\tconst superYoloActive = primaryToolCall && settledMode === "super-yolo";',
		'\t\tconst fenceYoloActive = settledMode === "yolo";',
		'\t\tconst fenceSuperYoloActive = settledMode === "super-yolo";',
		'\t\tif (!fenceSuperYoloActive && (!fenceYoloActive || event.toolName === "write" || event.toolName === "edit") && isRecord(event.input)) {',
	]) {
		assert.equal(patched.split(line).length - 1, 1, AI + ': expected exactly one occurrence of ' + line.trim());
	}
	// The child branch reads the env variable through the validating helper, and the
	// helper exists exactly once at file level.
	assert.equal(patched.split('function settledModeFromEnv(value: string | undefined)').length - 1, 1, AI + ': the helper is missing or duplicated');
});

test('inherited super-yolo in a non-primary call waives the fence', () => {
	const child = childDecision('super-yolo');
	assert.equal(child.fenceApplies('read'), false, 'super-yolo must not fence read in a child');
	assert.equal(child.fenceApplies('write'), false, 'super-yolo must not fence write in a child');
	assert.equal(child.fenceApplies('edit'), false, 'super-yolo must not fence edit in a child');
});

test('inherited super-yolo leaves yoloActive/superYoloActive false, so bash auto-approval is NOT inherited', () => {
	const child = childDecision('super-yolo');
	assert.equal(child.commandPolicyYoloActive, false, 'yoloActive must keep `primaryToolCall &&`: bash auto-approval must not reach a child');
	assert.equal(child.commandPolicySuperYoloActive, false, 'superYoloActive must keep `primaryToolCall &&`: bash auto-approval must not reach a child');
});

test('inherited plain yolo in a non-primary call still prompts for write/edit and does not waive them', () => {
	const child = childDecision('yolo');
	assert.equal(child.fenceApplies('read'), false, 'plain yolo does not fence read');
	assert.equal(child.fenceApplies('write'), true, 'plain yolo must still prompt for write');
	assert.equal(child.fenceApplies('edit'), true, 'plain yolo must still prompt for edit');
	assert.equal(child.commandPolicyYoloActive, false, 'plain yolo must not reach the command policies in a child');
});

test('no mode other than the two literals ever opens the fence in a child', () => {
	for (const value of [undefined, '', 'normal', 'auto', 'garbage', 'YOLO', 'Super-Yolo', ' ']) {
		const child = childDecision(value);
		for (const verb of ['read', 'write', 'edit']) {
			assert.equal(child.fenceApplies(verb), true, 'the fence must stay closed for ' + verb + ' under ' + JSON.stringify(value));
		}
		assert.equal(child.commandPolicyYoloActive, false);
		assert.equal(child.commandPolicySuperYoloActive, false);
	}
});

/* -------------------------------------------- the launcher side (design: env injection) */

test('lib/agents-runner.ts reads the mode from the policy resolver and injects it into the child env', (t) => {
	const text = pristineOf(t, RUNNER);
	if (text === undefined) return;
	const patched = patchedOf(RUNNER);
	// One import of the policy's own resolver, at file level: not a dynamic import, not a
	// second registry.
	assert.equal(patched.split('import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";').length - 1, 1, RUNNER + ': no single import of resolvePermissionModePolicy');
	// It resolves the same config home the policy uses, from the same env.
	assert.ok(patched.includes('resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(request.env) }).mode'), RUNNER + ': the mode is not read through the policy resolver with the request env');
	// Only the two elevated literals travel; every other mode leaves the variable absent,
	// overwriting or dropping whatever the launcher inherited itself, so a grandchild can
	// never inherit a stale mode.
	const setFirst = patched.indexOf('if (parentMode === "yolo" || parentMode === "super-yolo") env[' + JSON.stringify(MODE_ENV_VAR) + '] = parentMode;');
	const deleteNeedle = 'else delete env[' + JSON.stringify(MODE_ENV_VAR) + '];';
	assert.ok(setFirst >= 0, RUNNER + ': the injection does not gate on exactly the two elevated literals');
	assert.ok(patched.includes(deleteNeedle), RUNNER + ': no else-delete, an inherited stale mode would survive a non-elevated launch');
	assert.ok(setFirst < patched.indexOf(deleteNeedle), RUNNER + ': the else-delete must belong to the gate above it');
	assert.ok(!patched.includes('= "normal"') || patched.includes('if (parentMode === "yolo"'), RUNNER + ': the injection does not gate on the two literals');
	// The whole gate sits inside the child env block, before the spawn.
	const envBuild = 'const env = withoutInteractiveHost({';
	const buildIndex = patched.indexOf(envBuild);
	assert.ok(buildIndex >= 0, RUNNER + ': the child env build moved');
	assert.ok(setFirst > buildIndex, RUNNER + ': the injection is not after the child env build');
	assert.ok(setFirst - buildIndex < 4000, RUNNER + ': the injection is not near the child env build');
});

/* ------------------------------------------------ check / revert on the command line */

interface Scratch {
	install: string;
	backups: string;
	root: string;
}

/** A throwaway copy of the pristine targets plus a package.json, and an empty backup dir. */
function scratchInstall(t: TestContext): Scratch | undefined {
	const root = mkdtempSync(join(tmpdir(), 'nucm-check-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'lib'), { recursive: true });
	mkdirSync(join(install, 'extensions'), { recursive: true });
	mkdirSync(backups, { recursive: true });
	writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'gentle-pi', version: GENTLE_PI_VERSION }));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const file of [RUNNER, AI]) {
		const text = pristineOf(t, file);
		if (text === undefined) return undefined;
		writeFileSync(join(install, file), text);
	}
	return { install, backups, root };
}

function runCheck(scratch: Scratch): { code: number | null; stdout: string; stderr: string } {
	const result = spawnSync(
		process.execPath,
		['--experimental-strip-types', PATCH_FILE, 'check', '--install', scratch.install, '--backups', scratch.backups],
		{ encoding: 'utf8' },
	);
	return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

test('check accepts the recorded pristine bytes and says so', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	const result = runCheck(scratch);
	assert.equal(result.code, 0, 'check must accept the pinned pristine bytes: ' + result.stdout + result.stderr);
	for (const file of [RUNNER, AI]) assert.ok(result.stdout.includes(file + ': clean'), 'check does not report ' + file + ' as clean: ' + result.stdout);
});

test('check REFUSES with a clear reason when the installed md5 is neither pristine nor patched', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	// A newer build that renamed the legacy variable the second anchor sits on: the anchor
	// no longer resolves and the bytes are not any output this patch knows.
	const path = join(scratch.install, 'lib/agents-runner.ts');
	const original = readFileSync(path, 'utf8');
	const anchor = TARGETS[0]!.edits[1]!.anchor;
	assert.equal(original.split(anchor).length - 1, 1, 'the drifted anchor is not the one this test replaces');
	const drifted = original.replace(anchor, '\t\tdelete env.GENTLE_PI_SDD_REMEDIATION_PLAN_V2;');
	assert.notEqual(drifted, original, 'the drift used by this test no longer changes the bytes');
	writeFileSync(path, drifted);
	const result = runCheck(scratch);
	const output = result.stdout + result.stderr;
	assert.equal(result.code, 2, 'check must refuse (exit 2) an unknown build, got ' + result.code + ': ' + output);
	assert.ok(output.includes('REFUSES'), 'check must say it refuses: ' + output);
	assert.ok(output.includes('lib/agents-runner.ts'), 'check must name the file it refuses: ' + output);
	assert.ok(output.includes(md5(drifted)), 'check must print the md5 it found: ' + output);
	assert.ok(output.includes(TARGETS[0]!.md5), 'check must print the md5 it expected: ' + output);
});

test('check accepts the patched bytes it wrote itself: patched and pristine are both recognized', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	const spec = specFor(AI);
	const pristineText = readFileSync(join(scratch.install, AI), 'utf8');
	const patched = patchText(pristineText, spec);
	assert.ok(patched.ok, patched.ok ? '' : patched.reason);
	writeFileSync(join(scratch.install, AI), patched.text);
	const result = runCheck(scratch);
	assert.equal(result.code, 0, 'check must accept its own output: ' + result.stdout + result.stderr);
	assert.ok(result.stdout.includes(AI + ': patched'), 'check does not report the patched bytes as patched: ' + result.stdout);
});

test('revert still refuses a file this patch did not write, and restores one it did', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	// A backup of the pristine bytes, as a real apply would have left it.
	const dir = join(scratch.backups, BACKUP_PREFIX + '20240101000000');
	mkdirSync(join(dir, 'lib'), { recursive: true });
	mkdirSync(join(dir, 'extensions'), { recursive: true });
	const files = [];
	for (const spec of TARGETS) {
		const pristineText = readFileSync(join(scratch.install, spec.file), 'utf8');
		writeFileSync(join(dir, spec.file), pristineText);
		const patched = patchText(pristineText, spec);
		assert.ok(patched.ok, patched.ok ? '' : patched.reason);
		files.push({ file: spec.file, md5: md5(pristineText), patchedMd5: md5(patched.text) });
		// Install the patched bytes, as a real apply would have.
		writeFileSync(join(scratch.install, spec.file), patched.text);
	}
	writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: GENTLE_PI_VERSION, files }));

	// Someone else edited it after patching: revert must refuse and restore nothing.
	const aiPath = join(scratch.install, AI);
	const foreign = readFileSync(aiPath, 'utf8') + '\n// someone else\n';
	writeFileSync(aiPath, foreign);
	assert.equal(revert(scratch), 2, 'revert must refuse a file this patch did not write');
	assert.equal(readFileSync(aiPath, 'utf8'), foreign, 'revert wrote to a file it refused');
	assert.ok(planRestore(scratch).ok, 'the recorded backup is still trusted');

	// Put the patched bytes back: revert now restores both files and verifies the md5.
	const patchedAgain = patchText(readFileSync(join(dir, AI), 'utf8'), specFor(AI));
	assert.ok(patchedAgain.ok, patchedAgain.ok ? '' : patchedAgain.reason);
	writeFileSync(aiPath, patchedAgain.text);
	const code = revert(scratch) ?? 0;
	assert.equal(code, 0, 'revert must succeed on the bytes this patch wrote');
	for (const spec of TARGETS) {
		const restored: string = readFileSync(join(scratch.install, spec.file), 'utf8');
		assert.equal(restored, readFileSync(join(dir, spec.file), 'utf8'), spec.file + ': revert did not restore the recorded bytes');
		assert.equal(md5(restored), spec.md5, spec.file + ': revert restored bytes that are not the pristine build');
	}
});

test('composition: this module patches the same-clone-worktree-fence output as its pristine', (t) => {
	const text = pristineOf(t, AI);
	if (text === undefined) return;
	// The fixture pins gentle-ai.ts to febab79230d8fb833a62807a8a3b5441, the
	// md5Patched of same-clone-worktree-fence; pristine() already failed the run otherwise.
	assert.equal(md5(text), AI_PRISTINE_MD5, AI + ': the pristine bytes are not the same-clone-worktree-fence output; apply that module first');
	const spec = specFor(AI);
	assert.ok(anchorsResolve(text, spec), AI + ': anchors do not resolve on the composed (already same-clone patched) bytes');
	const patched = patchText(text, spec);
	assert.ok(patched.ok && patched.changed, AI + ': cannot patch the composed bytes; supported order is same-clone-worktree-fence first, then this module');
	assert.ok(patched.text.includes('same-clone-worktree-fence patch'), AI + ': the composed output lost the same-clone-worktree-fence marker');
	assert.ok(patched.text.includes(PATCH_MARKER), AI + ': the composed output lacks this module marker');
});
