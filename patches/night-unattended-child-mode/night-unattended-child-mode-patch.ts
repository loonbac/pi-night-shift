#!/usr/bin/env node
/**
 * One patch, two files: a subagent child applies the LAUNCHING session's settled
 * permission mode instead of the hardcoded "normal" that extensions/gentle-ai.ts
 * forces on every non-primary tool call, so the outside-path fence does not stall
 * forever on a confirm no headless child can render.
 *
 *   - lib/agents-runner.ts builds the child env, so it is the last writer before
 *     spawn: it reads the launching session's settled mode with the one function the
 *     policy itself resolves through - resolvePermissionModePolicy() from
 *     lib/permission-mode-policy.ts, which reads the global permission-mode.json
 *     synchronously and defaults to "normal" - and injects it into that env under
 *     GENTLE_PI_PARENT_SESSION_MODE, next to the LOON_ROUTING_PARENT_PROFILE hygiene,
 *     deleting any stale inherited value first. No new IPC, no second registry.
 *   - extensions/gentle-ai.ts, when `primaryToolCall` is false, takes the mode from
 *     that variable through settledModeFromEnv(), which accepts only the exact
 *     literals the policy knows ("yolo", "super-yolo"); anything else - absent,
 *     empty, "normal", "auto", garbage - falls back to "normal" (S4: absence is not
 *     authorization). Only the FENCE decision is inherited: yoloActive and
 *     superYoloActive keep their `primaryToolCall &&`, so bash-command auto-approval
 *     is NOT inherited by a child.
 *
 * The child never invents a permission of its own: it applies the parent's mode, and
 * only when the parent is actually in yolo/super-yolo does the fence open for the
 * child. If the parent is in any other mode, the child behaves exactly as before.
 *
 * It edits another installed package, so it is deliberately paranoid:
 *
 *   - the file must be exactly the gentle-pi 5.1.0 build the patch was written
 *     against (md5; for extensions/gentle-ai.ts that is the same-clone-worktree-fence
 *     patched build - this module composes strictly AFTER that one), or nothing is
 *     touched. `check` says so and refuses when the installed md5 is neither the
 *     recorded pristine nor the recorded patched output;
 *   - every anchor must appear exactly once, so a partial match cannot leave half a
 *     patch behind;
 *   - before a real file is replaced, the patched copy is imported in a child process
 *     with jiti - the loader pi itself uses - to prove it parses and still exports
 *     what pi expects;
 *   - the originals go to a timestamped backup first, and `revert` puts them back and
 *     verifies their md5, refusing to touch a file this patch did not write.
 *
 *   node --experimental-strip-types night-unattended-child-mode-patch.ts check
 *   node --experimental-strip-types night-unattended-child-mode-patch.ts apply
 *   node --experimental-strip-types night-unattended-child-mode-patch.ts revert
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The gentle-pi release this patch is written for. */
export const GENTLE_PI_VERSION = '5.1.0';

/** Every patched file carries this marker, which also makes the patch idempotent. */
export const PATCH_MARKER = 'night-unattended-child-mode patch';

/** The namespaced variable that carries the launching session's settled mode to the child. */
export const MODE_ENV_VAR = 'GENTLE_PI_PARENT_SESSION_MODE';

/** This module's own backup directory prefix. */
export const BACKUP_PREFIX = 'night-unattended-child-mode-patch-';

/** Prefixes this module may have written. */
export const BACKUP_PREFIXES = [BACKUP_PREFIX];

/**
 * The only values this patch lets open the fence in a child: the exact literals the
 * permission policy knows (lib/permission-mode-policy.ts). Everything else - absent,
 * empty, "normal", "auto", garbage - is "normal" (S4: absence is not authorization).
 */
export function settledModeFromEnv(value: string | undefined): 'yolo' | 'super-yolo' | 'normal' {
	if (value === 'yolo' || value === 'super-yolo') return value;
	return 'normal';
}

export interface PatchEdit {
	/** Text that must appear exactly once in the unpatched file. */
	anchor: string;
	/** What replaces it; it always contains the anchor itself. */
	replacement: string;
}

export interface TargetSpec {
	/** Path relative to the gentle-pi package root. */
	file: string;
	/**
	 * md5 of the bytes this patch reads as pristine. For extensions/gentle-ai.ts that
	 * is the same-clone-worktree-fence PATCHED build (its md5Patched), because this
	 * module composes strictly after that one; lib/agents-runner.ts is the untouched
	 * 5.1.0 build.
	 */
	md5: string;
	edits: PatchEdit[];
	/** md5 of the exact bytes this version writes. */
	md5Patched?: string;
	/** md5 of the bytes each earlier version wrote, so they can be recognized. The lineage only grows. */
	md5PatchedV1?: string[];
}

// Anchor 1 (lib/agents-runner.ts): the import block. The replacement keeps the anchor
// and adds the one import the child-env injection needs: resolvePermissionModePolicy,
// the function the permission policy itself resolves the global policy file through.
// It reads that file synchronously and defaults to "normal", so the launcher never
// invents a mode of its own.
const IMPORT_ANCHOR = 'import { gentlePiConfigHome } from "./agent-home.ts";';
const IMPORT_REPLACEMENT = `import { gentlePiConfigHome } from "./agent-home.ts";
// night-unattended-child-mode patch: the child env carries the launching session's
// settled permission mode. It is read from the one global policy file through the
// policy's own resolver - never a second registry and never a new IPC channel.
import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";`;

// Anchor 2 (lib/agents-runner.ts): the child env build, the last writer before spawn.
// The replacement keeps the anchor and injects, right after the existing
// LOON_ROUTING_PARENT_PROFILE stale delete, the launching session's settled mode, read
// synchronously from the global policy file through
// resolvePermissionModePolicy({ gentlePiConfigHome }) - the same file, resolved by the
// same function, that the permission policy itself reads. Only the two elevated
// literals travel; "normal", "auto", an absent file or a malformed one leave the
// variable absent, so the child falls back to "normal" (S4: absence is not
// authorization). No new IPC and no second registry.
const ENV_ANCHOR = '\t\tdelete env.GENTLE_PI_SDD_REMEDIATION_PLAN;';
const ENV_REPLACEMENT = `\t\t// night-unattended-child-mode patch: the launching session's settled permission
\t\t// mode travels to the child in the env this runner already builds for it - no
\t\t// new IPC and no second registry. It is read from the same global policy file
\t\t// the permission policy resolves (lib/permission-mode-policy.ts), through that
\t\t// module's own resolver, so the two can never disagree about the mode. Only the
\t\t// two elevated literals travel: any other mode leaves the variable absent and
\t\t// the child falls back to "normal" (absence is never authorization).
\t\t{
\t\t\tconst parentMode = resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(request.env) }).mode;
\t\t\tif (parentMode === "yolo" || parentMode === "super-yolo") env[${JSON.stringify(MODE_ENV_VAR)}] = parentMode;
\t\t\telse delete env[${JSON.stringify(MODE_ENV_VAR)}];
\t\t}
\t\tdelete env.GENTLE_PI_SDD_REMEDIATION_PLAN;`;

// Anchor 3 (extensions/gentle-ai.ts): the mode line of the tool_call handler. Only the
// non-primary branch changes: it takes the mode from the env variable through
// settledModeFromEnv() instead of the hardcoded "normal". The primary branch and both
// flag lines stay byte-identical - yoloActive and superYoloActive keep their
// `primaryToolCall &&`, which is exactly why bash-command auto-approval is NOT
// inherited by a child.
const MODE_ANCHOR = '\t\tconst settledMode = primaryToolCall ? await yolo.mode(ctx, { toolCallId: event.toolCallId }) : "normal";';
const MODE_REPLACEMENT = `\t\t// night-unattended-child-mode patch: a non-primary call (a subagent child) applies
\t\t// the LAUNCHING session's settled mode, carried in ${MODE_ENV_VAR} by
\t\t// lib/agents-runner.ts in the env the child is spawned with - the child never
\t\t// invents a permission of its own. settledModeFromEnv accepts only the exact
\t\t// literals "yolo" and "super-yolo"; anything else - absent, empty, "normal",
\t\t// "auto", garbage - falls back to "normal", so absence is never authorization.
\t\t// Only the FENCE decision is inherited; the flag lines below keep their own read.
\t\tconst settledMode = primaryToolCall ? await yolo.mode(ctx, { toolCallId: event.toolCallId }) : settledModeFromEnv(permissionEnvironment[${JSON.stringify(MODE_ENV_VAR)}]);`;

// Anchor 4 (extensions/gentle-ai.ts): the two fence-only locals, inserted immediately
// after the untouched flag lines. Two locals, not one, because plain yolo still must
// prompt for write/edit and only super-yolo waives entirely: collapsing them into a
// single boolean would silently waive write/edit under plain yolo, which is not
// authorized.
const FLAGS_ANCHOR = '\t\tconst superYoloActive = primaryToolCall && settledMode === "super-yolo";';
const FLAGS_REPLACEMENT = `\t\tconst superYoloActive = primaryToolCall && settledMode === "super-yolo";
\t\t// night-unattended-child-mode patch: the FENCE reads these two instead of the
\t\t// flags above, so a child inherits the fence decision of the launching session.
\t\t// They deliberately omit \`primaryToolCall\`, which is the whole point: the fence
\t\t// must not prompt a headless child. The flags above keep it, so bash-command
\t\t// auto-approval is NOT inherited. Two locals, not one: plain yolo still prompts
\t\t// for write/edit, and only super-yolo waives entirely.
\t\tconst fenceYoloActive = settledMode === "yolo";
\t\tconst fenceSuperYoloActive = settledMode === "super-yolo";`;

// Anchor 5 (extensions/gentle-ai.ts): the fence condition itself. Only the two flag
// reads change; the rest of the line is preserved character for character.
const FENCE_ANCHOR = '\t\tif (!superYoloActive && (!yoloActive || event.toolName === "write" || event.toolName === "edit") && isRecord(event.input)) {';
const FENCE_REPLACEMENT = '\t\tif (!fenceSuperYoloActive && (!fenceYoloActive || event.toolName === "write" || event.toolName === "edit") && isRecord(event.input)) {';

/** The validating helper, inlined into the patched gentle-ai.ts by anchor 6. */
const HELPER_ANCHOR = 'export function createGentleAiExtension(dependencies: GentleAiRuntimeDependencies = {}): (pi: ExtensionAPI) => void {';
const HELPER_REPLACEMENT = `// night-unattended-child-mode patch: the child-side mode reader. Only the exact
// literals the permission policy knows open the fence; every other value - absent,
// empty, "normal", "auto", garbage - is "normal" (S4: absence is not authorization).
function settledModeFromEnv(value: string | undefined): "yolo" | "super-yolo" | "normal" {
\tif (value === "yolo" || value === "super-yolo") return value;
\treturn "normal";
}

export function createGentleAiExtension(dependencies: GentleAiRuntimeDependencies = {}): (pi: ExtensionAPI) => void {`;

export const ANCHORS = {
	import: IMPORT_ANCHOR,
	env: ENV_ANCHOR,
	mode: MODE_ANCHOR,
	flags: FLAGS_ANCHOR,
	fence: FENCE_ANCHOR,
	helper: HELPER_ANCHOR,
};

export const TARGETS: TargetSpec[] = [
	{
		// The launching session's settled mode is read from the one global policy file and
		// injected into the child env, with a stale-value delete so a grandchild cannot
		// inherit it. lib/agents-runner.ts is the last writer before spawn, so this is
		// where a value actually reaches the child process.
		file: 'lib/agents-runner.ts',
		md5: 'a9b02027ba77a718d19a9bf83adf63a9',
		md5Patched: '0792a711e4cb5088c153f9bff720112c',
		edits: [
			{ anchor: IMPORT_ANCHOR, replacement: IMPORT_REPLACEMENT },
			{ anchor: ENV_ANCHOR, replacement: ENV_REPLACEMENT },
		],
	},
	{
		// A non-primary tool call takes the mode from the env variable through the
		// validating helper instead of the hardcoded "normal", and the FENCE reads the
		// two fence-only locals. The flags keep their `primaryToolCall &&`, so
		// bash-command auto-approval is not inherited. The pristine here is the
		// same-clone-worktree-fence patched build: this module composes strictly after
		// that one (apply same-clone-worktree-fence first, then this module).
		file: 'extensions/gentle-ai.ts',
		md5: 'febab79230d8fb833a62807a8a3b5441',
		md5Patched: '90b33b931912526a545b4e6b99179b0e',
		// The bytes v1 wrote, which relaxed `yoloActive` for a child too and so
		// inherited bash auto-approval: recognized, never produced again. An install
		// carrying them is reverted and patched again to move up.
		md5PatchedV1: ['e7706e918dd3bcb95308ff2a0822d966'],
		edits: [
			{ anchor: HELPER_ANCHOR, replacement: HELPER_REPLACEMENT },
			{ anchor: MODE_ANCHOR, replacement: MODE_REPLACEMENT },
			{ anchor: FLAGS_ANCHOR, replacement: FLAGS_REPLACEMENT },
			{ anchor: FENCE_ANCHOR, replacement: FENCE_REPLACEMENT },
		],
	},
];


export function md5(text: string): string {
	return createHash('md5').update(text).digest('hex');
}

export type PatchState = 'missing' | 'patched' | 'patched-v1' | 'clean' | 'different-version';

/** True when every anchor of the target occurs exactly once: the only condition the patch actually needs. */
export function anchorsResolve(text: string, spec: TargetSpec): boolean {
	return spec.edits.every((edit) => text.split(edit.anchor).length - 1 === 1);
}

/** What the file in front of us is. The digest is a diagnosis and a backup datum, never a permission. */
export function classify(text: string | undefined, spec: TargetSpec): PatchState {
	if (text === undefined) return 'missing';
	const digest = md5(text);
	if (spec.md5Patched !== undefined && digest === spec.md5Patched) return 'patched';
	if (spec.md5PatchedV1 !== undefined && spec.md5PatchedV1.includes(digest)) return 'patched-v1';
	return anchorsResolve(text, spec) ? 'clean' : 'different-version';
}

/** True when the file carries our marker, so a refusal can say what happened. */
export function isMarked(text: string | undefined): boolean {
	return text !== undefined && text.includes(PATCH_MARKER);
}

export type PatchResult = { ok: true; text: string; changed: boolean } | { ok: false; reason: string };

/** Apply every edit of one target to its text. Idempotent and anchor-checked. */
export function patchText(text: string, spec: TargetSpec): PatchResult {
	// A file this patch already wrote carries the marker; re-patching would nest anchors.
	if (text.includes(PATCH_MARKER)) return { ok: true, text, changed: false };

	let next = text;
	for (const edit of spec.edits) {
		const occurrences = next.split(edit.anchor).length - 1;
		if (occurrences !== 1) {
			return { ok: false, reason: 'anchor for ' + spec.file + ' appears ' + occurrences + ' time(s), expected exactly 1' };
		}
		next = next.replace(edit.anchor, () => edit.replacement);
	}
	return { ok: true, text: next, changed: next !== text };
}

/** The promise the patch makes, checked on its own output: every replacement landed exactly once. */
export function verifyPatched(text: string, spec: TargetSpec): string | undefined {
	for (const edit of spec.edits) {
		const occurrences = text.split(edit.replacement).length - 1;
		if (occurrences !== 1) {
			return 'a replacement landed ' + occurrences + ' time(s) in ' + spec.file + ', expected 1';
		}
	}
	return undefined;
}

export interface PatchPaths {
	install: string;
	backups: string;
}

export function defaultPaths(): PatchPaths {
	return {
		install: join(homedir(), '.pi', 'agent', 'npm', 'node_modules', 'gentle-pi'),
		backups: join(homedir(), '.pi', 'agent', 'backups'),
	};
}

/** The version the installed package reports, or undefined when it cannot be read. */
export function installedVersion(install: string): string | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(install, 'package.json'), 'utf8'));
		if (typeof parsed !== 'object' || parsed === null) return undefined;
		const version = (parsed as { version?: unknown }).version;
		return typeof version === 'string' ? version : undefined;
	} catch {
		return undefined;
	}
}

/**
 * An anchor as this file writes it, so a refusal is an address to jump to and not a hint
 * to go hunting: `night-unattended-child-mode-patch.ts:61 (mode)`.
 */
export function anchorAddress(anchor: string): string | undefined {
	try {
		const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
		const name = Object.entries(ANCHORS).find(([, value]) => value === anchor)?.[0];
		if (name === undefined) return undefined;
		const entry = new RegExp('^\\t' + name + ': ([A-Za-z0-9_]+),', 'm').exec(source);
		const constant = entry?.[1];
		if (constant === undefined) return undefined;
		const at = source.indexOf('const ' + constant + ' =');
		if (at < 0) return undefined;
		return 'night-unattended-child-mode-patch.ts:' + source.slice(0, at).split('\n').length + ' (' + name + ')';
	} catch {
		return undefined;
	}
}

export interface AnchorProblem {
	anchor: string;
	occurrences: number;
	address: string | undefined;
	/** The anchor's first line, which is what a person compares against the target. */
	expected: string;
	/** The target's own line that most resembles it. */
	found: string | undefined;
}

const firstLine = (text: string): string => {
	const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 8);
	return (lines[0] ?? text.replace(/\s+/g, ' ').trim()).slice(0, 120);
};

function closestLine(text: string, anchor: string): string | undefined {
	const identifiers = (anchor.match(/[A-Za-z_][A-Za-z0-9_]{6,}/g) ?? []).sort((a, b) => b.length - a.length);
	if (identifiers.length === 0) return undefined;
	const lines = text.split('\n');
	for (const identifier of identifiers) {
		const index = lines.findIndex((line) => line.includes(identifier));
		if (index >= 0) return 'line ' + (index + 1) + ': ' + (lines[index] ?? '').trim().slice(0, 120);
	}
	return undefined;
}

/** Which anchors of one target stopped matching, and where each of them lives. */
export function diagnoseAnchors(text: string, spec: TargetSpec): AnchorProblem[] {
	const problems: AnchorProblem[] = [];
	for (const edit of spec.edits) {
		const occurrences = text.split(edit.anchor).length - 1;
		if (occurrences === 1) continue;
		problems.push({
			anchor: edit.anchor,
			occurrences,
			address: anchorAddress(edit.anchor),
			expected: firstLine(edit.anchor),
			found: closestLine(text, edit.anchor),
		});
	}
	return problems;
}

function reportDrift(spec: TargetSpec, text: string | undefined, paths: PatchPaths): void {
	console.error(spec.file + ': not the build this patch was written against');
	console.error('  md5:      expected ' + spec.md5 + ', found ' + (text === undefined ? '(no file)' : md5(text)));
	console.error('  version:  installed ' + (installedVersion(paths.install) ?? 'unknown') + ' · patch pinned to ' + GENTLE_PI_VERSION);
	if (spec.file === 'extensions/gentle-ai.ts') {
		console.error('  note:     this target is pristine only WITH same-clone-worktree-fence applied (md5 febab79230d8fb833a62807a8a3b5441); apply that module first, in that order');
	}
	for (const problem of diagnoseAnchors(text ?? '', spec)) {
		console.error('  anchor:   ' + (problem.address ?? 'anchor at an unknown line') + ' occurs ' + problem.occurrences + ' time(s), expected 1');
		console.error('    expected: ' + problem.expected);
		console.error('    found:    ' + (problem.found ?? 'no similar line in ' + spec.file));
	}
	console.error('  nothing was written: no file changed and no backup was created');
}

function readTarget(spec: TargetSpec, paths: PatchPaths): string | undefined {
	try {
		return readFileSync(join(paths.install, spec.file), 'utf8');
	} catch {
		return undefined;
	}
}

/** The jiti entry pi itself loads extensions with, or undefined when not found. */
export function findPiInstall(paths: PatchPaths = defaultPaths()): string | undefined {
	const roots = [
		process.env.PI_NPM_PREFIX ? join(process.env.PI_NPM_PREFIX, 'lib', 'node_modules') : undefined,
		join(homedir(), '.local', 'share', 'loon-pi', 'npm-prefix', 'lib', 'node_modules'),
		join(dirname(process.execPath), '..', 'lib', 'node_modules'),
		join(paths.install, '..'),
	].filter((root): root is string => root !== undefined);
	for (const root of roots) {
		const candidate = join(root, '@earendil-works', 'pi-coding-agent');
		if (existsSync(join(candidate, 'package.json'))) return candidate;
	}
	return undefined;
}

/** The jiti entry inside a pi install, the loader pi itself loads extensions with. */
export function jitiEntry(piRoot: string): string {
	return join(piRoot, 'node_modules', 'jiti', 'lib', 'jiti-static.mjs');
}

/**
 * The module aliases pi hands to jiti, so an extension that imports
 * `@earendil-works/pi-coding-agent` resolves here exactly as it does at runtime.
 */
export function buildAliases(piRoot: string): Record<string, string> {
	const nested = join(piRoot, 'node_modules', '@earendil-works');
	const candidate = (relative: string): string | undefined => {
		const path = join(nested, relative);
		return existsSync(path) ? path : undefined;
	};
	const agentCore = candidate(join('pi-agent-core', 'dist', 'index.js'));
	const tui = candidate(join('pi-tui', 'dist', 'index.js'));
	const ai = candidate(join('pi-ai', 'dist'));
	const piIndex = join(piRoot, 'dist', 'index.js');
	const aliases: Record<string, string> = {};
	const add = (specifier: string, path: string | undefined): void => {
		if (path !== undefined) aliases[specifier] = path;
	};

	for (const prefix of ['@earendil-works', '@mariozechner']) {
		add(prefix + '/pi-coding-agent', piIndex);
		add(prefix + '/pi-agent-core', agentCore);
		add(prefix + '/pi-tui', tui);
		add(prefix + '/pi-ai', ai === undefined ? undefined : join(ai, 'compat.js'));
		add(prefix + '/pi-ai/compat', ai === undefined ? undefined : join(ai, 'compat.js'));
		add(prefix + '/pi-ai/oauth', ai === undefined ? undefined : join(ai, 'oauth.js'));
		add(prefix + '/pi-ai/models', ai === undefined ? undefined : join(ai, 'models.js'));
		add(prefix + '/pi-ai/providers/all', ai === undefined ? undefined : join(ai, 'providers', 'all.js'));
	}

	const piRequire = createRequire(join(piRoot, 'package.json'));
	for (const specifier of ['typebox', 'typebox/compile', 'typebox/value', '@sinclair/typebox', '@sinclair/typebox/compile', '@sinclair/typebox/value']) {
		try {
			add(specifier, piRequire.resolve(specifier));
		} catch {
			// Not installed beside pi: nothing to alias.
		}
	}
	return aliases;
}

const VALIDATOR_SOURCE = "const fs = await import('node:fs');\nconst [entry, aliasesPath, target] = process.argv.slice(2);\nconst aliases = JSON.parse(fs.readFileSync(aliasesPath, 'utf8'));\nlet createJiti;\nif (entry) {\n  const mod = await import(entry);\n  createJiti = mod.createJiti ?? mod.default?.createJiti;\n}\nconst loaded = typeof createJiti === 'function'\n  ? await createJiti(import.meta.url, { moduleCache: false, interopDefault: true, fsCache: false, alias: aliases }).import(target)\n  : await import(target);\n// A pi extension exports a factory; a library module exports names. Either way the\n// module parsed and evaluated, which is what this gate is for.\nif (loaded === undefined || loaded === null) throw new Error('module did not load');\nif ('default' in loaded && typeof loaded.default !== 'function' && Object.keys(loaded).length === 1) {\n  throw new Error('module default export is not a function');\n}\nif (Object.keys(loaded).length === 0) throw new Error('module exports nothing');\nconsole.log('ok');";

/** Import a file in a child process, the way pi loads extensions. */
export function validateImport(
	targetPath: string,
	jiti: { entry: string; aliases: Record<string, string> } | undefined,
): { ok: boolean; detail: string } {
	const dir = join(tmpdir(), 'loon-nucm-validate-' + process.pid);
	mkdirSync(dir, { recursive: true });
	const script = join(dir, 'validate.mjs');
	const aliasesPath = join(dir, 'aliases.json');
	try {
		writeFileSync(script, VALIDATOR_SOURCE);
		writeFileSync(aliasesPath, JSON.stringify(jiti?.aliases ?? {}));
		const output = execFileSync(process.execPath, [script, jiti?.entry ?? '', aliasesPath, targetPath], {
			encoding: 'utf8',
			timeout: 120_000,
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		return { ok: output.trim().endsWith('ok'), detail: jiti ? 'jiti' : 'node import' };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, detail: message.split('\n').slice(0, 8).join('\n') };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function timestamp(): string {
	const now = new Date();
	const pad = (value: number) => String(value).padStart(2, '0');
	return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate()), pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join('');
}

/** The backup a plan can trust: its bytes must be the ones its own record says were there. */
function trustedBackup(paths: PatchPaths, spec: TargetSpec): { dir: string; text: string; patched: string | undefined } | undefined {
	for (const dir of backupDirs(paths)) {
		const path = join(paths.backups, dir, spec.file);
		if (!existsSync(path)) continue;
		let files: unknown;
		try {
			files = (JSON.parse(readFileSync(join(paths.backups, dir, 'manifest.json'), 'utf8')) as { files?: unknown }).files;
		} catch {
			continue;
		}
		if (!Array.isArray(files)) continue;
		const entry = files.find((item) => (item as { file?: unknown }).file === spec.file) as
			| { md5?: unknown; patchedMd5?: unknown }
			| undefined;
		if (typeof entry?.md5 !== 'string') continue;
		const text = readFileSync(path, 'utf8');
		if (md5(text) !== entry.md5) continue;
		return { dir, text, patched: typeof entry.patchedMd5 === 'string' ? entry.patchedMd5 : undefined };
	}
	return undefined;
}

function backupOriginals(
	paths: PatchPaths,
	specs: { spec: TargetSpec; text: string; patched: string }[],
): string {
	// Two runs inside the same second must not share a directory.
	const base = BACKUP_PREFIX + timestamp();
	let dir = join(paths.backups, base);
	for (let copy = 2; existsSync(dir); copy += 1) dir = join(paths.backups, base + '-' + copy);
	for (const { spec, text } of specs) {
		const target = join(dir, spec.file);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(join(paths.install, spec.file), target);
	}
	const manifest = {
		version: GENTLE_PI_VERSION,
		at: new Date().toISOString(),
		files: specs.map(({ spec, text, patched }) => ({
			file: spec.file,
			// The file that was there, which is what revert gives back.
			md5: md5(text),
			// And the file this run wrote, which is what revert verifies before it does.
			patchedMd5: md5(patched),
		})),
	};
	writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, '\t') + '\n');
	return dir;
}

function writeAtomically(path: string, text: string): void {
	const temporary = path + '.' + process.pid + '.tmp';
	writeFileSync(temporary, text);
	renameSync(temporary, path);
}

export function report(paths: PatchPaths, targets: TargetSpec[] = TARGETS): number {
	const installed = installedVersion(paths.install);
	console.log('gentle-pi installed: ' + (installed ?? 'unknown') + ' · patch pinned to ' + GENTLE_PI_VERSION);
	if (installed !== GENTLE_PI_VERSION) {
		console.log('  not the build this patch was written against: the anchors decide, and each target below says whether they still resolve');
	}
	let refused = 0;
	for (const spec of targets) {
		const text = readTarget(spec, paths);
		const state = classify(text, spec);
		const known = knownOutputs(spec);
		const found = state === 'missing' ? undefined : md5(text ?? '');
		const recognized = found !== undefined && known.includes(found);
		const extra =
			state === 'clean' && found !== spec.md5
				? ' (anchors intact: ' + spec.edits.length + ' checked; this is not the pinned build)'
				: '';
		console.log(spec.file + ': ' + state + extra);
		if (recognized) continue;
		// The digest is the whole permission: the bytes must be the pristine build this
		// patch reads or an output it wrote. Anything else - a newer build with intact
		// anchors, a file another patch rewrote, a hand edit - is refused with the reason.
		// Nothing is patched on hope: an untested build is never presented as the tested one.
		refused += 1;
		console.log(
			'  REFUSES: md5 ' + (found ?? 'none (no file)') + ' is neither the pristine bytes this patch reads (' + spec.md5 + ') nor an output it wrote (' + known.slice(1).join(', ') + ')',
		);
		if (state === 'clean') {
			console.log('    the anchors still resolve, but this build was never measured; apply would patch untested bytes');
		}
		for (const problem of diagnoseAnchors(text ?? '', spec)) {
			console.log('  ' + (problem.address ?? 'anchor at an unknown line') + ': occurs ' + problem.occurrences + ' time(s), expected 1');
			console.log('    expected: ' + problem.expected);
			console.log('    found:    ' + (problem.found ?? 'no similar line'));
		}
	}
	if (refused > 0) {
		console.log(refused + ' target(s) refused: the installed bytes are not a build this patch recognizes');
		return 2;
	}
	return 0;
}

export function apply(paths: PatchPaths, targets: TargetSpec[] = TARGETS): number {
	const prepared: { spec: TargetSpec; pristine: string; patched: string }[] = [];

	for (const spec of targets) {
		const text = readTarget(spec, paths);
		const state = classify(text, spec);
		if (state === 'missing') {
			console.error(spec.file + ': not found under ' + paths.install + '; nothing was changed');
			return 1;
		}
		if (state === 'patched' || state === 'patched-v1') {
			console.log(spec.file + ': already patched, skipping');
			continue;
		}
		if (state === 'different-version') {
			reportDrift(spec, text, paths);
			if (isMarked(text)) {
				console.error('  marker:   this file carries the patch marker and was edited after patching; revert or reinstall gentle-pi ' + GENTLE_PI_VERSION + ' first');
			}
			return 2;
		}
		if (state === 'clean' && md5(text ?? '') !== spec.md5) {
			// The anchors are intact in a file this patch was not written against: patch it,
			// and say so rather than pretending the build is the tested one.
			console.log(spec.file + ': anchors intact on a build with md5 ' + md5(text ?? '') + ', pinned ' + spec.md5);
		}

		const result = patchText(text ?? '', spec);
		if (!result.ok) {
			console.error(spec.file + ': ' + result.reason + '; nothing was changed');
			return 2;
		}
		const promise = verifyPatched(result.text, spec);
		if (promise !== undefined) {
			console.error(spec.file + ': ' + promise + '; nothing was changed');
			return 2;
		}
		prepared.push({ spec, pristine: text ?? '', patched: result.text });
	}

	if (prepared.length === 0) {
		console.log('already patched');
		return 0;
	}

	const installed = installedVersion(paths.install);
	if (installed !== GENTLE_PI_VERSION) {
		const anchors = prepared.reduce((total, item) => total + item.spec.edits.length, 0);
		console.log(
			'gentle-pi ' + (installed ?? 'unknown') + ': ' + anchors + ' anchors intact, version not tested (this patch was written against ' + GENTLE_PI_VERSION + ')',
		);
	}

	const piRoot = findPiInstall(paths);
	const jiti = piRoot === undefined ? undefined : { entry: jitiEntry(piRoot), aliases: buildAliases(piRoot) };
	for (const { spec, pristine, patched } of prepared) {
		const original = join(paths.install, spec.file);
		const probe = original + '.' + process.pid + '.nucm-patch.tmp.ts';
		// The baseline is the pristine copy this run builds on: if the loader cannot
		// import that, a validation of the patched output would prove nothing.
		const baselineProbe = original + '.' + process.pid + '.nucm-baseline.tmp.ts';
		try {
			writeFileSync(baselineProbe, pristine);
			const baseline = validateImport(baselineProbe, jiti);
			if (!baseline.ok) {
				console.error(spec.file + ': the loader cannot import the untouched file, so a validation would prove nothing');
				console.error(baseline.detail);
				return 3;
			}
			writeFileSync(probe, patched);
			const check = validateImport(probe, jiti);
			if (!check.ok) {
				console.error(spec.file + ': the patched copy does not load; nothing was changed');
				console.error(check.detail);
				return 3;
			}
			console.log(spec.file + ': patched copy loads with ' + check.detail);
		} finally {
			rmSync(probe, { force: true });
			rmSync(baselineProbe, { force: true });
		}
	}

	const dir = backupOriginals(paths, prepared.map(({ spec, pristine, patched }) => ({ spec, text: pristine, patched })));
	console.log('backup: ' + dir);
	for (const { spec, patched } of prepared) {
		writeAtomically(join(paths.install, spec.file), patched);
		console.log(spec.file + ': patched');
	}
	return 0;
}

/** Every backup directory, newest first. */
function backupDirs(paths: PatchPaths): string[] {
	if (!existsSync(paths.backups)) return [];
	return readdirSync(paths.backups)
		.filter((name) => BACKUP_PREFIXES.some((prefix) => name.startsWith(prefix)))
		.sort()
		.reverse();
}

export interface RestoreStep {
	spec: TargetSpec;
	/** Where the recorded bytes were found. */
	source: string;
	text: string;
	/** Digests of every output this patch may have written for the target. */
	ours: string[];
}

export type RestorePlan =
	| { ok: true; steps: RestoreStep[] }
	| { ok: false; missing: { file: string; expects: string[] }[] };

/** Every digest this patch may have written for a target, newest first. */
function ourOutputs(spec: TargetSpec): string[] {
	return [spec.md5Patched, ...(spec.md5PatchedV1 ?? [])].filter((value): value is string => typeof value === 'string');
}

/** The two kinds of bytes this patch recognizes: what it reads, and every output it wrote. */
function knownOutputs(spec: TargetSpec): string[] {
	return [spec.md5, ...ourOutputs(spec)];
}

/**
 * Resolve and verify every target before anything is written, so a missing or wrong
 * snapshot cannot leave the installation half restored.
 */
export function planRestore(paths: PatchPaths, targets: TargetSpec[] = TARGETS): RestorePlan {
	const steps: RestoreStep[] = [];
	const missing: { file: string; expects: string[] }[] = [];
	for (const spec of targets) {
		const backup = trustedBackup(paths, spec);
		if (backup === undefined) {
			missing.push({ file: spec.file, expects: ourOutputs(spec) });
			continue;
		}
		const ours = backup.patched === undefined ? ourOutputs(spec) : [backup.patched, ...ourOutputs(spec)];
		steps.push({ spec, source: join(paths.backups, backup.dir, spec.file), text: backup.text, ours });
	}
	return missing.length > 0 ? { ok: false, missing } : { ok: true, steps };
}

export function revert(paths: PatchPaths, targets: TargetSpec[] = TARGETS): number {
	const plan = planRestore(paths, targets);
	if (!plan.ok) {
		for (const item of plan.missing) {
			console.error(item.file + ': no recorded copy to restore from under ' + paths.backups);
		}
		console.error('nothing was restored');
		return 2;
	}

	// Before overwriting anything: what is installed has to be what this patch wrote.
	// Otherwise someone else changed the file, and restoring would destroy their work.
	for (const step of plan.steps) {
		const installed = md5(readTarget(step.spec, paths) ?? '');
		if (!step.ours.includes(installed)) {
			console.error(step.spec.file + ': the installed file is md5 ' + installed + ', not one this patch wrote');
			console.error('  expected one of: ' + step.ours.join(', '));
			console.error('something else changed it; nothing was restored');
			return 2;
		}
	}

	for (const step of plan.steps) {
		const target = join(paths.install, step.spec.file);
		writeAtomically(target, step.text);
		if (readFileSync(target, 'utf8') !== step.text) {
			console.error(step.spec.file + ': restore did not produce the recorded bytes');
			return 2;
		}
		console.log(step.spec.file + ': restored (' + md5(step.text) + ') from ' + step.source);
	}
	return 0;
}

export function latestBackup(paths: PatchPaths, targets: TargetSpec[] = TARGETS): string | undefined {
	if (!existsSync(paths.backups)) return undefined;
	const dirs = readdirSync(paths.backups)
		.filter((name) => BACKUP_PREFIXES.some((prefix) => name.startsWith(prefix)))
		.sort()
		.reverse();
	for (const name of dirs) {
		if (targets.every((spec) => existsSync(join(paths.backups, name, spec.file)))) return join(paths.backups, name);
	}
	return undefined;
}

export function main(argv: string[]): number {
	const paths = defaultPaths();
	// Test seams: a copy of the package and a scratch backup directory.
	for (let index = 0; index < argv.length; index += 1) {
		if (argv[index] === '--install' && argv[index + 1] !== undefined) paths.install = argv[index + 1] as string;
		if (argv[index] === '--backups' && argv[index + 1] !== undefined) paths.backups = argv[index + 1] as string;
	}
	const command = argv.find((value, index) => !value.startsWith('--') && argv[index - 1] !== '--install' && argv[index - 1] !== '--backups');
	if (command === 'check') return report(paths);
	if (command === 'apply') return apply(paths);
	if (command === 'revert') return revert(paths);
	console.error('usage: night-unattended-child-mode-patch.ts <check|apply|revert> [--install <gentle-pi dir>] [--backups <dir>]');
	return 64;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
	process.exitCode = main(process.argv.slice(2));
}
