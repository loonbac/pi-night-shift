/**
 * S7 of odd/tasks/night-unattended-child-mode.md, measured on the bytes the patch writes.
 *
 * Every case exercises the pure patch functions (md5, classify, anchorsResolve,
 * patchText, verifyPatched, nightUnattendedMessagingAllowed, nightMarkerActive,
 * nightModeMarkerPath) plus the authorize() decision model and the `check`/`revert`
 * command line, against pristine bytes resolved at run time: the recorded backup
 * first, then the installed package, always verified by SHA-256 against
 * tests/fixtures/night-messaging-consent-night-mode.fixture.json. Pristine bytes are
 * never committed, and a present file that does not hash to the record is a failure,
 * never a recompute.
 *
 * The authorize() model below is a line-by-line transcription of the patched bytes:
 * every line it mirrors is asserted to exist verbatim in the patched output by the
 * transcription test, so the model cannot drift away from what the patch writes. The
 * fake ctx records every ui.select call, which is how the tests prove the night path
 * grants with NO prompt and every other path still prompts (or fails closed headless).
 *
 * Scratch state (policy files, marker files, the `check`/`revert` command-line cases)
 * lives in a fresh mkdtemp under the system temp directory and is removed in teardown;
 * nothing is written inside the worktree and the live installation is never modified.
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
	NIGHT_MODE_FILE_NAME,
	NIGHT_MODE_QUEUE_DIR_ENV,
	NIGHT_SHIFT_QUEUE_RELATIVE,
	PATCH_MARKER,
	TARGETS,
	anchorsResolve,
	classify,
	defaultPaths,
	md5,
	nightMarkerActive,
	nightModeMarkerPath,
	nightUnattendedMessagingAllowed,
	patchText,
	planRestore,
	revert,
	verifyPatched,
	type PatchPaths,
	type TargetSpec,
} from '../night-messaging-consent-night-mode-patch.ts';

const MODULE_DIR = dirname(import.meta.dirname);
const PATCH_FILE = join(MODULE_DIR, 'night-messaging-consent-night-mode-patch.ts');
const INSTALL = join(homedir(), '.pi', 'agent', 'npm', 'node_modules', 'gentle-pi');

interface FileRecord {
	md5: string;
	sha256: string;
	md5Patched?: string;
}

const FIXTURE = JSON.parse(
	readFileSync(join(import.meta.dirname, 'fixtures', 'night-messaging-consent-night-mode.fixture.json'), 'utf8'),
) as { version: string; files: Record<string, FileRecord> };

const GRANTS = 'lib/session-messaging-grants.ts';

function sha256(text: string): string {
	return createHash('sha256').update(text).digest('hex');
}

function specFor(file: string): TargetSpec {
	const found = TARGETS.find((spec) => spec.file === file);
	assert.ok(found, 'the patch has no target for ' + file);
	return found;
}

/**
 * The recorded backups this module has written, newest first: an `apply` already run
 * on this machine leaves the pristine bytes there, which is the first source a test reads.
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
 * Resolve the pristine target, verifying it against the fixture. Backup first, then
 * the installed package while it is still unpatched. A present file that does not hash
 * to the record is a failure (the build changed or another patch was applied), never a
 * silent recompute; nothing available is a visible skip reason.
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

/* ------------------------------------------- scratch env: policy file + marker file */

interface NightEnv {
	root: string;
	env: NodeJS.ProcessEnv;
	policyFile: string;
	queueDir: string;
	markerFile: string;
	cleanup: () => void;
}

/**
 * A fresh mkdtemp with a fake gentle config home (holding permission-mode.json) and a
 * fake night-shift queue dir (holding nightmode.json), wired into a copied env through
 * GENTLE_PI_CONFIG_HOME and the queue-dir override. Removed in teardown.
 */
function nightEnv(t: TestContext, policyRaw: string | undefined, markerRaw: string | undefined): NightEnv {
	const root = mkdtempSync(join(tmpdir(), 'nmcnm-night-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const configHome = join(root, 'gentle-ai');
	const queueDir = join(root, 'queue');
	mkdirSync(configHome, { recursive: true });
	mkdirSync(queueDir, { recursive: true });
	const policyFile = join(configHome, 'permission-mode.json');
	if (policyRaw !== undefined) writeFileSync(policyFile, policyRaw);
	const markerFile = join(queueDir, NIGHT_MODE_FILE_NAME);
	if (markerRaw !== undefined) writeFileSync(markerFile, markerRaw);
	const env: NodeJS.ProcessEnv = { ...process.env, GENTLE_PI_CONFIG_HOME: configHome, [NIGHT_MODE_QUEUE_DIR_ENV]: queueDir };
	return { root, env, policyFile, queueDir, markerFile, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const POLICY = (mode: string) => JSON.stringify({ schema: 'gentle-pi.permission-mode/v1', mode }) + '\n';
const MARKER = (mode: string) => JSON.stringify({ mode, ownerSessionId: 'bot-a', updatedAt: '2026-12-04T00:00:00Z' }, null, 2) + '\n';

/* ------------------------------------------------ the target list and the digests */

test('the target list is exactly lib/session-messaging-grants.ts, and no target references extensions/gentle-agents.ts', () => {
	assert.deepEqual(
		TARGETS.map((spec) => spec.file),
		[GRANTS],
		'the target list is the closed set this patch writes; extensions/gentle-agents.ts belongs to peer-messaging/',
	);
	for (const spec of TARGETS) {
		assert.ok(!spec.file.includes('gentle-agents'), spec.file + ': this module must not edit extensions/gentle-agents.ts (owned by peer-messaging/)');
		for (const edit of spec.edits) {
			assert.ok(!edit.replacement.includes('gentle-agents'), spec.file + ': a replacement still references extensions/gentle-agents.ts');
			assert.ok(!edit.anchor.includes('gentle-agents'), spec.file + ': an anchor still references extensions/gentle-agents.ts');
		}
	}
});

test('every digest in the fixture is regenerated from reality: pristine, patched and the pinned version', (t) => {
	assert.equal(GENTLE_PI_VERSION, '5.1.0');
	assert.equal(FIXTURE.version, GENTLE_PI_VERSION);
	// Every fixture record is a target and every target is a fixture record: no orphan.
	assert.deepEqual(Object.keys(FIXTURE.files).sort(), TARGETS.map((spec) => spec.file).sort());
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const record = FIXTURE.files[GRANTS]!;
	const spec = specFor(GRANTS);
	assert.equal(md5(text), record.md5, GRANTS + ': the fixture md5 is not the md5 of the pristine bytes');
	assert.equal(sha256(text), record.sha256, GRANTS + ': the fixture sha256 is not the sha256 of the pristine bytes');
	assert.equal(spec.md5, record.md5, GRANTS + ': the patch and the fixture disagree about the pristine md5');
	const patched = patchText(text, spec);
	assert.ok(patched.ok, GRANTS + ': ' + (patched.ok ? '' : patched.reason));
	assert.ok(record.md5Patched !== undefined, GRANTS + ': the fixture records no md5Patched');
	assert.equal(md5(patched.text), record.md5Patched, GRANTS + ': the fixture md5Patched is not the md5 of the bytes the patch writes');
	assert.equal(spec.md5Patched, record.md5Patched, GRANTS + ': the patch and the fixture disagree about the patched md5');
	// The installed package must be the build this patch is pinned to, or say so.
	const pkg = JSON.parse(readFileSync(join(INSTALL, 'package.json'), 'utf8')) as { version?: string };
	assert.equal(pkg.version, GENTLE_PI_VERSION, 'the installed gentle-pi is not the pinned build');
});

/* ------------------------------------------------------- anchors and patching */

test('every anchor resolves exactly once in the pristine file it targets', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const spec = specFor(GRANTS);
	assert.ok(anchorsResolve(text, spec), GRANTS + ': some anchor does not occur exactly once in the pristine bytes');
	for (const edit of spec.edits) {
		assert.equal(text.split(edit.anchor).length - 1, 1, GRANTS + ': anchor occurs ' + (text.split(edit.anchor).length - 1) + ' times, expected 1');
	}
});

test('patching is idempotent and marker-guarded', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const spec = specFor(GRANTS);
	const first = patchText(text, spec);
	assert.ok(first.ok, GRANTS + ': ' + (first.ok ? '' : first.reason));
	assert.equal(first.changed, true, GRANTS + ': patching the pristine bytes changed nothing');
	assert.ok(first.text.includes(PATCH_MARKER), GRANTS + ': the patched bytes do not carry the marker');
	const second = patchText(first.text, spec);
	assert.ok(second.ok, GRANTS + ': re-patching failed: ' + (second.ok ? '' : second.reason));
	assert.equal(second.changed, false, GRANTS + ': re-patching changed the bytes (not idempotent)');
	assert.equal(second.text, first.text, GRANTS + ': re-patching produced different bytes');
	assert.equal(verifyPatched(first.text, spec), undefined, GRANTS + ': a replacement did not land exactly once');
});

test('the patched text matches the recorded md5Patched and classifies as patched', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const spec = specFor(GRANTS);
	const patched = patchText(text, spec);
	assert.ok(patched.ok, GRANTS + ': ' + (patched.ok ? '' : patched.reason));
	assert.equal(classify(patched.text, spec), 'patched', GRANTS + ': classify does not recognize the patch output');
	assert.equal(classify(text, spec), 'clean', GRANTS + ': classify does not recognize the pristine bytes');
	// Drift that breaks an anchor outright (removed, not edited) is 'different-version'.
	const broken = text.replace(spec.edits[0]!.anchor, '');
	assert.equal(classify(broken, spec), 'different-version', GRANTS + ': classify accepted an anchor-breaking drift');
});

test('the patch changes only its anchors: undoing the replacements restores the pristine bytes exactly', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const spec = specFor(GRANTS);
	const patched = patchText(text, spec);
	assert.ok(patched.ok, patched.ok ? '' : patched.reason);
	let restored = patched.text;
	for (const edit of spec.edits) restored = restored.split(edit.replacement).join(edit.anchor);
	assert.equal(restored, text, GRANTS + ': the patch changed something outside its anchors');
});

/* ------------------------------------- what must stay byte-identical inside authorize */

test('the rest of authorize is byte-identical to pristine: session-grant path, headless fail-closed, select, denial reasons', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const patched = patchedOf(GRANTS);
	// The untouched segments of authorize, verbatim from the pristine bytes.
	const untouched = [
		'\t\tif (!ctx.hasUI || typeof ctx.ui?.select !== "function") {\n\t\t\tthrow new Error("Cross-orchestrator communication requires interactive human consent before sending.");\n\t\t}',
		'\t\tif (this.grants.get(id)?.has(recipient)) return;',
		'const selected = await ctx.ui.select(',
		'MESSAGING_CONSENT_DECISIONS.ALLOW_ONCE,',
		'MESSAGING_CONSENT_DECISIONS.ALLOW_SESSION,',
		'MESSAGING_CONSENT_DECISIONS.DENY,',
		'throw new Error("Cross-orchestrator communication denied by user.");',
		'const message = options.message;',
		'if (typeof message !== "string" || Buffer.byteLength(message, "utf8") > 8192) throw new Error("Cross-orchestrator message is invalid.");',
		'const reason = normalizeMessagingReason(options.reason);',
		'if (ctx.sessionManager !== this.manager || ctx.sessionManager.getSessionId() !== id) {\n\t\t\tthrow new Error("Session identity changed during authorization.");\n\t\t}',
	];
	for (const segment of untouched) {
		assert.ok(text.includes(segment), 'the pristine bytes do not carry: ' + segment.slice(0, 60));
		assert.equal(patched.split(segment).length - 1, 1, GRANTS + ': the patch changed an untouched segment of authorize: ' + segment.slice(0, 60));
	}
	// This one legitimately occurs twice in the pristine file (before and after the
	// select): the patch must keep both occurrences, unchanged in count.
	const aborted = 'if (signal?.aborted) throw new Error("Cross-orchestrator message authorization aborted.");';
	assert.equal(text.split(aborted).length - 1, 2, 'the pristine bytes carry the aborted check twice');
	assert.equal(patched.split(aborted).length - 1, 2, GRANTS + ': the patch changed the aborted checks');
	// The new early return sits BEFORE the headless fail-closed return and before the
	// session-grant check: that order is the whole point (no prompt, and it wins even
	// over the hasUI check, which is exactly the night case).
	const nightReturn = '\t\tif (nightUnattendedMessagingAllowed(process.env)) return;';
	assert.equal(patched.split(nightReturn).length - 1, 1, GRANTS + ': the night early return is missing or duplicated');
	const headless = patched.indexOf('if (!ctx.hasUI');
	const grantCheck = patched.indexOf('if (this.grants.get(id)?.has(recipient)) return;');
	const night = patched.indexOf(nightReturn);
	assert.ok(night >= 0 && night < grantCheck && night < headless, GRANTS + ': the night return must sit before the session-grant check and the headless fail-closed return');
});

test('the authorize model is transcribed from the patched bytes, not invented', (t) => {
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return;
	const patched = patchedOf(GRANTS);
	for (const line of [
		'import { gentlePiConfigHome } from "./agent-home.ts";',
		'import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";',
		'\t\tif (nightUnattendedMessagingAllowed(process.env)) return;',
		'function nightUnattendedMessagingAllowed(env: NodeJS.ProcessEnv): boolean {',
		'mode = resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(env) }).mode;',
		'if (mode !== "yolo" && mode !== "super-yolo") return false;',
		'__nmcnmJoin(queueDir, "nightmode.json")',
		'(parsed as { mode?: unknown }).mode === "on"',
	]) {
		assert.equal(patched.split(line).length - 1, 1, GRANTS + ': expected exactly one occurrence of ' + line.trim());
	}
	assert.ok(text.split('import { gentlePiConfigHome }').length - 1 === 0, 'the pristine bytes must not already carry the import');
	assert.ok(text.split('nightUnattendedMessagingAllowed').length - 1 === 0, 'the pristine bytes must not already carry the helper');
});

/* ------------------------------------------- the pure decision: nightUnattendedMessagingAllowed */

test('the marker path is the pi-night-shift default: <agent home>/night-shift/queue/nightmode.json, overridable for tests', (t) => {
	const env = nightEnv(t, POLICY('super-yolo'), MARKER('on'));
	assert.equal(nightModeMarkerPath(env.env), join(env.queueDir, 'nightmode.json'));
	const noOverride: NodeJS.ProcessEnv = { ...process.env };
	delete noOverride[NIGHT_MODE_QUEUE_DIR_ENV];
	const expected = join(
		noOverride.GENTLE_PI_AGENT_HOME || noOverride.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'),
		NIGHT_SHIFT_QUEUE_RELATIVE,
		NIGHT_MODE_FILE_NAME,
	);
	assert.equal(nightModeMarkerPath(noOverride), expected);
	assert.ok(expected.endsWith(join('night-shift', 'queue', 'nightmode.json')), 'the default marker path must be the pi-night-shift queue file');
});

test('"super-yolo" + marker on -> allowed', (t) => {
	const env = nightEnv(t, POLICY('super-yolo'), MARKER('on'));
	assert.equal(nightUnattendedMessagingAllowed(env.env), true);
});

test('"yolo" + marker on -> allowed', (t) => {
	const env = nightEnv(t, POLICY('yolo'), MARKER('on'));
	assert.equal(nightUnattendedMessagingAllowed(env.env), true);
});

test('"normal"/"auto" + marker on -> NOT allowed', (t) => {
	for (const mode of ['normal', 'auto']) {
		const env = nightEnv(t, POLICY(mode), MARKER('on'));
		assert.equal(nightUnattendedMessagingAllowed(env.env), false, mode + ' + marker on must not be allowed');
	}
});

test('"super-yolo" + marker absent / off / malformed JSON -> NOT allowed', (t) => {
	for (const marker of [undefined, MARKER('off'), '{not json', '{"mode": "ON"}', '{"mode": 1}', '[]', 'null', '"on"']) {
		const env = nightEnv(t, POLICY('super-yolo'), marker);
		assert.equal(nightUnattendedMessagingAllowed(env.env), false, 'marker ' + JSON.stringify(marker) + ' must be inactive');
	}
});

test('malformed/unreadable policy file + marker on -> NOT allowed (absence of evidence is never authorization)', (t) => {
	for (const policy of [undefined, '{broken', '{"schema": "wrong/v1", "mode": "super-yolo"}', '{"mode": "super-yolo"}', '{"schema": "gentle-pi.permission-mode/v1", "mode": "super-yolo", "extra": 1}', '{"schema": "gentle-pi.permission-mode/v1", "mode": "Super-Yolo"}', '[]']) {
		const env = nightEnv(t, policy, MARKER('on'));
		assert.equal(nightUnattendedMessagingAllowed(env.env), false, 'policy ' + JSON.stringify(policy) + ' must fall through to the prompt, never to a grant');
	}
});

test('nightMarkerActive reads exactly the "mode" === "on" field and nothing else', (t) => {
	const on = nightEnv(t, POLICY('normal'), MARKER('on'));
	assert.equal(nightMarkerActive(on.env), true);
	const off = nightEnv(t, POLICY('normal'), MARKER('off'));
	assert.equal(nightMarkerActive(off.env), false);
	const missing = nightEnv(t, POLICY('normal'), undefined);
	assert.equal(nightMarkerActive(missing.env), false);
});

/* --------------------------------- the authorize() decision model (fake ctx, no UI needed) */

type SelectCall = { title: string; options: string[] };

interface FakeCtx {
	hasUI: boolean;
	selectCalls: SelectCall[];
	sessionManager: { getSessionId: () => string };
	ui?: { select: (title: string, options: string[], opts?: { signal?: AbortSignal }) => Promise<string> };
}

function fakeCtx(hasUI: boolean, selectAnswer: string): FakeCtx {
	const ctx: FakeCtx = {
		hasUI,
		selectCalls: [],
		sessionManager: { getSessionId: () => 'session-1' },
	};
	if (hasUI) {
		ctx.ui = {
			select: async (title: string, options: string[]) => {
				ctx.selectCalls.push({ title, options });
				return selectAnswer;
			},
		};
	}
	return ctx;
}

const ALLOW_ONCE = 'Allow once';
const ALLOW_SESSION = 'Allow for this session';
const DENY = 'Deny';

interface AuthorizeOutcome {
	granted: boolean;
	selectCalls: SelectCall[];
	error?: string;
}

/**
 * The patched authorize(), transcribed line by line from the patched bytes (the
 * transcription test above pins every line). The night decision runs through the REAL
 * pure helper against the given env, so the model cannot drift from it. `grants`
 * models the in-memory grant map: the night path returns exactly like the existing
 * session grant, i.e. before any prompt and before the headless check.
 */
async function authorizeModel(
	ctx: FakeCtx,
	grants: Set<string>,
	env: NodeJS.ProcessEnv,
	recipient = 'peer-b',
): Promise<AuthorizeOutcome> {
	try {
		// night-messaging-consent-night-mode patch insertion, first statement after the
		// session-id check: before the headless fail-closed return and before any select.
		if (nightUnattendedMessagingAllowed(env)) return { granted: true, selectCalls: ctx.selectCalls };
		if (!ctx.hasUI || typeof ctx.ui?.select !== 'function') {
			throw new Error('Cross-orchestrator communication requires interactive human consent before sending.');
		}
		if (grants.has(recipient)) return { granted: true, selectCalls: ctx.selectCalls };
		const selected = await ctx.ui!.select(
			`Authorize cross-orchestrator message to ${recipient}?`,
			[ALLOW_ONCE, ALLOW_SESSION, DENY],
		);
		if (selected === ALLOW_SESSION) {
			grants.add(recipient);
			return { granted: true, selectCalls: ctx.selectCalls };
		}
		if (selected === ALLOW_ONCE) return { granted: true, selectCalls: ctx.selectCalls };
		throw new Error('Cross-orchestrator communication denied by user.');
	} catch (error) {
		return { granted: false, selectCalls: ctx.selectCalls, error: error instanceof Error ? error.message : String(error) };
	}
}

test('"super-yolo" + marker on -> granted, and no ctx.ui.select call (fake ctx recording calls)', async (t) => {
	const env = nightEnv(t, POLICY('super-yolo'), MARKER('on'));
	const ctx = fakeCtx(true, ALLOW_ONCE);
	const out = await authorizeModel(ctx, new Set(), env.env);
	assert.equal(out.granted, true);
	assert.equal(out.selectCalls.length, 0, 'the night path must not prompt');
});

test('"yolo" + marker on -> granted, no select', async (t) => {
	const env = nightEnv(t, POLICY('yolo'), MARKER('on'));
	const ctx = fakeCtx(true, ALLOW_ONCE);
	const out = await authorizeModel(ctx, new Set(), env.env);
	assert.equal(out.granted, true);
	assert.equal(out.selectCalls.length, 0);
});

test('"normal"/"auto" + marker on -> not granted by the night path; select still runs', async (t) => {
	for (const mode of ['normal', 'auto']) {
		const env = nightEnv(t, POLICY(mode), MARKER('on'));
		const ctx = fakeCtx(true, ALLOW_ONCE);
		const out = await authorizeModel(ctx, new Set(), env.env);
		assert.equal(out.granted, true, mode + ': with UI and Allow once the prompt grants, as today');
		assert.equal(out.selectCalls.length, 1, mode + ': the select must still run when the night path does not apply');
		assert.deepEqual(out.selectCalls[0]!.options, [ALLOW_ONCE, ALLOW_SESSION, DENY], mode + ': the prompt must keep its three decisions');
	}
});

test('"super-yolo" + marker absent / off / malformed JSON -> not granted by the night path; select still runs', async (t) => {
	for (const marker of [undefined, MARKER('off'), '{not json']) {
		const env = nightEnv(t, POLICY('super-yolo'), marker);
		const ctx = fakeCtx(true, ALLOW_ONCE);
		const out = await authorizeModel(ctx, new Set(), env.env);
		assert.equal(out.selectCalls.length, 1, 'marker ' + JSON.stringify(marker) + ' must fall through to the select');
		assert.equal(out.granted, true, 'Allow once still grants through the prompt, as today');
	}
});

test('malformed/unreadable policy file + marker on -> not granted by the night path; select still runs', async (t) => {
	for (const policy of [undefined, '{broken', '{"schema": "gentle-pi.permission-mode/v1", "mode": "super-yolo", "extra": 1}']) {
		const env = nightEnv(t, policy, MARKER('on'));
		const ctx = fakeCtx(true, ALLOW_ONCE);
		const out = await authorizeModel(ctx, new Set(), env.env);
		assert.equal(out.selectCalls.length, 1, 'policy ' + JSON.stringify(policy) + ' must fall through to the prompt, never to a grant');
	}
});

test('headless (hasUI false) in every non-granted case -> still fails closed with the existing reason; the night path never turns a headless denial into a grant', async (t) => {
	const cases: [string | undefined, string | undefined][] = [
		[POLICY('normal'), MARKER('on')],
		[POLICY('auto'), MARKER('on')],
		[POLICY('super-yolo'), undefined],
		[POLICY('super-yolo'), MARKER('off')],
		[undefined, MARKER('on')],
		['{broken', MARKER('on')],
	];
	for (const [policy, marker] of cases) {
		const env = nightEnv(t, policy, marker);
		const ctx = fakeCtx(false, ALLOW_ONCE);
		const out = await authorizeModel(ctx, new Set(), env.env);
		assert.equal(out.granted, false, JSON.stringify([policy, marker]) + ' must fail closed headless');
		assert.equal(out.error, 'Cross-orchestrator communication requires interactive human consent before sending.');
		assert.equal(out.selectCalls.length, 0, 'headless must never reach the select');
	}
	// And with the night path active, the headless check is simply never reached: the
	// grant happens before it, which is exactly the overnight case.
	const nightEnvCase = nightEnv(t, POLICY('super-yolo'), MARKER('on'));
	const nightCtx = fakeCtx(false, ALLOW_ONCE);
	const nightOut = await authorizeModel(nightCtx, new Set(), nightEnvCase.env);
	assert.equal(nightOut.granted, true, 'night + super-yolo grants even headless: that is the fix');
	assert.equal(nightOut.selectCalls.length, 0);
});

test('an existing session grant still short-circuits before the prompt, exactly as pristine', async (t) => {
	const env = nightEnv(t, POLICY('normal'), MARKER('off'));
	const grants = new Set(['peer-b']);
	const ctx = fakeCtx(true, DENY); // even Deny must not be reached: the grant wins
	const out = await authorizeModel(ctx, grants, env.env);
	assert.equal(out.granted, true);
	assert.equal(out.selectCalls.length, 0, 'an existing session grant returns before any prompt');
});

/* ------------------------------------------------ check / revert on the command line */

interface Scratch {
	install: string;
	backups: string;
	root: string;
}

/** A throwaway copy of the pristine target plus a package.json, and an empty backup dir. */
function scratchInstall(t: TestContext): Scratch | undefined {
	const root = mkdtempSync(join(tmpdir(), 'nmcnm-check-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'lib'), { recursive: true });
	mkdirSync(backups, { recursive: true });
	writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'gentle-pi', version: GENTLE_PI_VERSION }));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const text = pristineOf(t, GRANTS);
	if (text === undefined) return undefined;
	writeFileSync(join(install, GRANTS), text);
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
	assert.ok(result.stdout.includes(GRANTS + ': clean'), 'check does not report ' + GRANTS + ' as clean: ' + result.stdout);
});

test('check REFUSES with a clear reason when the installed md5 is neither pristine nor patched', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	// A newer build that renamed the class: the anchor no longer resolves and the bytes
	// are not any output this patch knows.
	const path = join(scratch.install, GRANTS);
	const original = readFileSync(path, 'utf8');
	const anchor = TARGETS[0]!.edits[2]!.anchor;
	assert.equal(original.split(anchor).length - 1, 1, 'the drifted anchor is not the one this test replaces');
	const drifted = original.replace(anchor, 'export class SessionMessagingGrantsV2 {');
	assert.notEqual(drifted, original, 'the drift used by this test no longer changes the bytes');
	writeFileSync(path, drifted);
	const result = runCheck(scratch);
	const output = result.stdout + result.stderr;
	assert.equal(result.code, 2, 'check must refuse (exit 2) an unknown build, got ' + result.code + ': ' + output);
	assert.ok(output.includes('REFUSES'), 'check must say it refuses: ' + output);
	assert.ok(output.includes(GRANTS), 'check must name the file it refuses: ' + output);
	assert.ok(output.includes(md5(drifted)), 'check must print the md5 it found: ' + output);
	assert.ok(output.includes(TARGETS[0]!.md5), 'check must print the md5 it expected: ' + output);
});

test('check accepts the patched bytes it wrote itself: patched and pristine are both recognized', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	const spec = specFor(GRANTS);
	const pristineText = readFileSync(join(scratch.install, GRANTS), 'utf8');
	const patched = patchText(pristineText, spec);
	assert.ok(patched.ok, patched.ok ? '' : patched.reason);
	writeFileSync(join(scratch.install, GRANTS), patched.text);
	const result = runCheck(scratch);
	assert.equal(result.code, 0, 'check must accept its own output: ' + result.stdout + result.stderr);
	assert.ok(result.stdout.includes(GRANTS + ': patched'), 'check does not report the patched bytes as patched: ' + result.stdout);
});

test('revert still refuses a file this patch did not write, and restores one it did', (t) => {
	const scratch = scratchInstall(t);
	if (scratch === undefined) return;
	const paths: PatchPaths = { install: scratch.install, backups: scratch.backups };
	// A backup of the pristine bytes, as a real apply would have left it.
	const dir = join(scratch.backups, BACKUP_PREFIX + '20240101000000');
	mkdirSync(join(dir, 'lib'), { recursive: true });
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
	const grantsPath = join(scratch.install, GRANTS);
	const foreign = readFileSync(grantsPath, 'utf8') + '\n// someone else\n';
	writeFileSync(grantsPath, foreign);
	assert.equal(revert(paths), 2, 'revert must refuse a file this patch did not write');
	assert.equal(readFileSync(grantsPath, 'utf8'), foreign, 'revert wrote to a file it refused');
	assert.ok(planRestore(paths).ok, 'the recorded backup is still trusted');

	// Put the patched bytes back: revert now restores and verifies the md5.
	const patchedAgain = patchText(readFileSync(join(dir, GRANTS), 'utf8'), specFor(GRANTS));
	assert.ok(patchedAgain.ok, patchedAgain.ok ? '' : patchedAgain.reason);
	writeFileSync(grantsPath, patchedAgain.text);
	const code = revert(paths) ?? 0;
	assert.equal(code, 0, 'revert must succeed on the bytes this patch wrote');
	for (const spec of TARGETS) {
		const restored: string = readFileSync(join(scratch.install, spec.file), 'utf8');
		assert.equal(restored, readFileSync(join(dir, spec.file), 'utf8'), spec.file + ': revert did not restore the recorded bytes');
		assert.equal(md5(restored), spec.md5, spec.file + ': revert restored bytes that are not the pristine build');
	}
});
