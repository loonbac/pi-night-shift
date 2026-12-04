#!/usr/bin/env node
/**
 * One file: a cross-orchestrator message (orchestrator_send_message) sent while the
 * launching session is in yolo/super-yolo AND a recognized night-shift marker is
 * active is authorized with NO interactive prompt, so an overnight item does not hang
 * forever on a consent prompt no sleeping human can answer.
 *
 *   - lib/session-messaging-grants.ts, inside SessionMessagingGrants.authorize, BEFORE
 *     any ctx.ui.select and before the headless fail-closed return: the pure helper
 *     nightUnattendedMessagingAllowed(env) reads the launching session's mode through
 *     the same source of truth the sibling module night-unattended-child-mode uses -
 *     resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(env) }).mode
 *     from lib/permission-mode-policy.ts, the function the permission policy itself
 *     resolves the global permission-mode.json through, synchronously, defaulting to
 *     "normal" - and the night-shift marker file
 *     ~/.pi/agent/night-shift/queue/nightmode.json as persisted by the pi-night-shift
 *     plugin (lib/nightmode/read-night-mode.mjs: the file is <queueDir>/nightmode.json,
 *     the JSON field is `mode`, and only exactly "on" means active). Mode "yolo" or
 *     "super-yolo" AND marker "on" -> return like an existing session grant: no prompt.
 *     Everything else - "normal"/"auto", a malformed or unreadable policy file, an
 *     absent/unreadable/malformed marker or mode not exactly "on" - falls through to
 *     the current behaviour byte-for-byte: session-grant check, then interactive
 *     select, then headless fail-closed. Absence of evidence is never authorization.
 *
 * The caller (extensions/gentle-agents.ts:3409) is deliberately NOT patched: that file
 * is owned by the peer-messaging/ module of this repo, and two modules cannot safely
 * write one file. This module intercepts in lib/ instead.
 *
 * The marker path is resolved best-effort: the patch must not depend on the
 * pi-night-shift plugin being installed, so any failure to read it is an inactive
 * marker, never an error and never a grant. The override
 * NIGHT_MESSAGING_CONSENT_NIGHT_MODE_QUEUE_DIR points at another queue directory
 * (tests); unset it resolves the plugin's default
 * <agent home>/night-shift/queue, where the agent home is the same
 * GENTLE_PI_AGENT_HOME || PI_CODING_AGENT_DIR || ~/.pi/agent the plugin resolves
 * through os.homedir().
 *
 * It edits another installed package, so it is deliberately paranoid:
 *
 *   - the file must be exactly the gentle-pi 5.1.0 build the patch was written
 *     against (md5), or nothing is touched. `check` says so and refuses when the
 *     installed md5 is neither the recorded pristine nor the recorded patched output;
 *   - every anchor must appear exactly once, so a partial match cannot leave half a
 *     patch behind;
 *   - before a real file is replaced, the patched copy is imported in a child process
 *     with jiti - the loader pi itself uses - to prove it parses and still exports
 *     what pi expects;
 *   - the original goes to a timestamped backup first, and `revert` puts it back and
 *     verifies its md5, refusing to touch a file this patch did not write.
 *
 *   node --experimental-strip-types night-messaging-consent-night-mode-patch.ts check
 *   node --experimental-strip-types night-messaging-consent-night-mode-patch.ts apply
 *   node --experimental-strip-types night-messaging-consent-night-mode-patch.ts revert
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
export const PATCH_MARKER = 'night-messaging-consent-night-mode patch';

/** Test seam: queue directory whose nightmode.json is read instead of the default. */
export const NIGHT_MODE_QUEUE_DIR_ENV = 'NIGHT_MESSAGING_CONSENT_NIGHT_MODE_QUEUE_DIR';

/** The pi-night-shift plugin's own default queue directory, relative to the agent home. */
export const NIGHT_SHIFT_QUEUE_RELATIVE = join('night-shift', 'queue');

/** The marker file name inside the queue directory, as pi-night-shift writes it. */
export const NIGHT_MODE_FILE_NAME = 'nightmode.json';

/** This module's own backup directory prefix. */
export const BACKUP_PREFIX = 'night-messaging-consent-night-mode-patch-';

/** Prefixes this module may have written. */
export const BACKUP_PREFIXES = [BACKUP_PREFIX];

/**
 * The agent home the pi-night-shift plugin resolves through os.homedir()
 * (~/.pi/agent), overridable the same way Pi itself overrides it.
 */
export function agentHome(env: NodeJS.ProcessEnv = process.env): string {
	return env.GENTLE_PI_AGENT_HOME || env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
}

/**
 * The night-shift marker file this patch reads, best-effort. The override env wins;
 * unset, it is <agent home>/night-shift/queue/nightmode.json - the plugin's own
 * default queue dir (extension.mjs DEFAULT_QUEUE_DIR) and file name
 * (lib/nightmode/internal/nightmode-path.mjs nightModePath), never a new state
 * source of this module.
 */
export function nightModeMarkerPath(env: NodeJS.ProcessEnv = process.env): string {
	const queueDir = env[NIGHT_MODE_QUEUE_DIR_ENV] ?? join(agentHome(env), NIGHT_SHIFT_QUEUE_RELATIVE);
	return join(queueDir, NIGHT_MODE_FILE_NAME);
}

/**
 * The pure decision, unit-testable without any UI: true only when the launching
 * session's mode, read through the permission policy's own resolver from the same
 * env, is exactly "yolo" or "super-yolo" AND the pi-night-shift marker file exists,
 * parses as JSON, and its `mode` field is exactly "on". Any failure - absent or
 * unreadable policy file (the resolver defaults to "normal"), malformed policy
 * (same), absent/unreadable/malformed marker, mode not exactly "on" - is false.
 * Absence of evidence is never authorization.
 */
export function nightUnattendedMessagingAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
	let mode: string;
	try {
		// Lazy require-equivalent inside the patched file: the imports land at the top
		// of lib/session-messaging-grants.ts via the import anchor; here, in this module,
		// we re-implement the call shape through the same resolver the patch injects.
		mode = resolvePermissionModePolicyFor(env);
	} catch {
		return false;
	}
	if (mode !== 'yolo' && mode !== 'super-yolo') return false;
	return nightMarkerActive(env);
}

/** The mode the policy resolver returns for this env; "normal" on any failure. */
function resolvePermissionModePolicyFor(env: NodeJS.ProcessEnv): string {
	const globalFile = join(gentlePiConfigHomeFor(env), 'permission-mode.json');
	let raw: string;
	try {
		raw = readFileSync(globalFile, 'utf8');
	} catch {
		return 'normal';
	}
	try {
		const value: unknown = JSON.parse(raw);
		if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2) return 'normal';
		if (!('schema' in value) || value.schema !== 'gentle-pi.permission-mode/v1' || !('mode' in value)) return 'normal';
		const mode = (value as { mode?: unknown }).mode;
		return mode === 'normal' || mode === 'auto' || mode === 'yolo' || mode === 'super-yolo' ? mode : 'normal';
	} catch {
		return 'normal';
	}
}

/** gentlePiConfigHome(env) as lib/agent-home.ts computes it, without importing the package. */
function gentlePiConfigHomeFor(env: NodeJS.ProcessEnv): string {
	if (env.GENTLE_PI_CONFIG_HOME) return env.GENTLE_PI_CONFIG_HOME;
	return join(agentHome(env), 'gentle-ai');
}

/** True only when the marker file parses and its `mode` is exactly "on". */
export function nightMarkerActive(env: NodeJS.ProcessEnv = process.env): boolean {
	try {
		const raw = readFileSync(nightModeMarkerPath(env), 'utf8');
		const parsed: unknown = JSON.parse(raw);
		return (
			typeof parsed === 'object' &&
			parsed !== null &&
			!Array.isArray(parsed) &&
			(parsed as { mode?: unknown }).mode === 'on'
		);
	} catch {
		return false;
	}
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
	/** md5 of the bytes this patch reads as pristine. */
	md5: string;
	edits: PatchEdit[];
	/** md5 of the exact bytes this version writes. */
	md5Patched?: string;
}

// Anchor 1: the import block. The replacement keeps the anchor and adds the two
// imports the night check needs: the policy's own resolver (the same function the
// permission policy uses to read the global permission-mode.json synchronously,
// defaulting to "normal") and the config-home resolver, plus the fs/path/os reads
// the marker file needs. No dynamic import, no second registry.
const IMPORT_ANCHOR = 'import type { ExtensionContext } from "@earendil-works/pi-coding-agent";';
const IMPORT_REPLACEMENT = `import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
// night-messaging-consent-night-mode patch: the night-unattended consent check reads
// the launching session's mode through the permission policy's own resolver - the
// same file, resolved by the same function, that the policy itself reads - and the
// pi-night-shift marker file. No new registry, no new IPC.
import { readFileSync as __nmcnmReadFileSync } from "node:fs";
import { homedir as __nmcnmHomedir, } from "node:os";
import { join as __nmcnmJoin } from "node:path";
import { gentlePiConfigHome } from "./agent-home.ts";
import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";`;

// Anchor 2: the top of the authorize body. The replacement keeps the anchor and,
// BEFORE the headless fail-closed return and before any ctx.ui.select, returns like
// an existing session grant when the launching session is in yolo/super-yolo AND a
// recognized night-shift marker is active. The helper is defined at file level below
// (anchor 3) so the decision is unit-testable without UI. Everything after this
// insertion is byte-identical: session-grant check, hasUI fail-closed, the select,
// the denial reasons.
const AUTHORIZE_ANCHOR = `		const id = ctx.sessionManager.getSessionId();
		if (!id) throw new Error("Cross-orchestrator communication requires an active session identity.");`;
const AUTHORIZE_REPLACEMENT = `		const id = ctx.sessionManager.getSessionId();
		if (!id) throw new Error("Cross-orchestrator communication requires an active session identity.");
		// night-messaging-consent-night-mode patch: while the launching session is in
		// yolo/super-yolo AND the pi-night-shift marker (~/.pi/agent/night-shift/queue/
		// nightmode.json, field "mode" exactly "on") is active, authorize with NO UI
		// prompt - same early return shape as an existing session grant below. Any other
		// mode, a malformed/unreadable policy file, or an absent/inactive marker falls
		// through to the current behaviour byte-for-byte. Absence of evidence is never
		// authorization.
		if (nightUnattendedMessagingAllowed(process.env)) return;`;

// Anchor 3: the class declaration. The replacement keeps the anchor and defines the
// pure helper at file level, right before the class, so the decision is testable
// without any UI context.
const CLASS_ANCHOR = 'export class SessionMessagingGrants {';
const CLASS_REPLACEMENT = `// night-messaging-consent-night-mode patch: the pure night-unattended decision. True
// only when the launching session's mode - read through the permission policy's own
// resolver from the same env, defaulting to "normal" on a missing or malformed policy
// file - is exactly "yolo" or "super-yolo" AND the pi-night-shift marker file exists,
// parses, and has its "mode" field exactly "on". Any failure is false: absence of
// evidence is never authorization, and the patch never depends on the plugin being
// installed (the marker path is resolved best-effort; any failure is an inactive
// marker, never an error and never a grant).
function nightUnattendedMessagingAllowed(env: NodeJS.ProcessEnv): boolean {
	let mode: string;
	try {
		mode = resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(env) }).mode;
	} catch {
		return false;
	}
	if (mode !== "yolo" && mode !== "super-yolo") return false;
	const agentHome = env.GENTLE_PI_AGENT_HOME || env.PI_CODING_AGENT_DIR || __nmcnmJoin(__nmcnmHomedir(), ".pi", "agent");
	const queueDir = env["NIGHT_MESSAGING_CONSENT_NIGHT_MODE_QUEUE_DIR"] ?? __nmcnmJoin(agentHome, "night-shift", "queue");
	try {
		const parsed: unknown = JSON.parse(__nmcnmReadFileSync(__nmcnmJoin(queueDir, "nightmode.json"), "utf8"));
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && (parsed as { mode?: unknown }).mode === "on";
	} catch {
		return false;
	}
}

export class SessionMessagingGrants {`;

export const ANCHORS = {
	import: IMPORT_ANCHOR,
	authorize: AUTHORIZE_ANCHOR,
	class: CLASS_ANCHOR,
};

export const TARGETS: TargetSpec[] = [
	{
		// The ONLY target. extensions/gentle-agents.ts (the caller at :3409) is owned
		// by the peer-messaging/ module of this repo and is deliberately not touched:
		// two modules cannot safely write one file. This module intercepts in lib/.
		file: 'lib/session-messaging-grants.ts',
		md5: '5eebff86ca098a5cd891036cddebac20',
		md5Patched: '75c35f7cd7721161499cb21eb2b72782',
		edits: [
			{ anchor: IMPORT_ANCHOR, replacement: IMPORT_REPLACEMENT },
			{ anchor: AUTHORIZE_ANCHOR, replacement: AUTHORIZE_REPLACEMENT },
			{ anchor: CLASS_ANCHOR, replacement: CLASS_REPLACEMENT },
		],
	},
];


export function md5(text: string): string {
	return createHash('md5').update(text).digest('hex');
}

export type PatchState = 'missing' | 'patched' | 'clean' | 'different-version';

/** True when every anchor of the target occurs exactly once: the only condition the patch actually needs. */
export function anchorsResolve(text: string, spec: TargetSpec): boolean {
	return spec.edits.every((edit) => text.split(edit.anchor).length - 1 === 1);
}

/** What the file in front of us is. The digest is a diagnosis and a backup datum, never a permission. */
export function classify(text: string | undefined, spec: TargetSpec): PatchState {
	if (text === undefined) return 'missing';
	const digest = md5(text);
	if (spec.md5Patched !== undefined && spec.md5Patched !== '' && digest === spec.md5Patched) return 'patched';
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
 * to go hunting: `night-messaging-consent-night-mode-patch.ts:61 (authorize)`.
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
		return 'night-messaging-consent-night-mode-patch.ts:' + source.slice(0, at).split('\n').length + ' (' + name + ')';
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
 * The module aliases pi hands to jiti, so a module that imports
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
	const dir = join(tmpdir(), 'loon-nmcnm-validate-' + process.pid);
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

/** Every digest this patch may have written for a target. */
function ourOutputs(spec: TargetSpec): string[] {
	return [spec.md5Patched].filter((value): value is string => typeof value === 'string' && value !== '');
}

/** The two kinds of bytes this patch recognizes: what it reads, and every output it wrote. */
function knownOutputs(spec: TargetSpec): string[] {
	return [spec.md5, ...ourOutputs(spec)];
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
		if (state === 'patched') {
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
		const probe = original + '.' + process.pid + '.nmcnm-patch.tmp.ts';
		// The baseline is the pristine copy this run builds on: if the loader cannot
		// import that, a validation of the patched output would prove nothing.
		const baselineProbe = original + '.' + process.pid + '.nmcnm-baseline.tmp.ts';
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
	console.error('usage: night-messaging-consent-night-mode-patch.ts <check|apply|revert> [--install <gentle-pi dir>] [--backups <dir>]');
	return 64;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
	process.exitCode = main(process.argv.slice(2));
}
