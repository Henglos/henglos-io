// Puts on the board what a session needs, right before its first frame —
// so a workflow's components never need a build or a flash:
//
//   /components/<component>/<action>.mpy   the actions on the canvas only
//   /components/<component>/<module>.mpy   what their scripts import (from .x import …)
//   /files/<sha>.<ext>                     files attached to configs
//   /secrets/<credential id>.json          credentials picked in configs (the hosting's values)
//   /hio_settings.json                     the limits the workflow overrides, and the board's
//                                          `scope: runtime` options — read when the runtime
//                                          starts (no build): when it changes, it's reloaded
//
// Compiled with the board's mpy-cross (the driver's, in its build machine, or
// mpy-cross in WebAssembly in a browser); a board whose MicroPython doesn't
// import that .mpy version — or no mpy-cross to compile with — gets the .py
// source instead. Each root keeps an .index.json of what it holds (path ->
// sha256 of the bytes), so only what changed is sent and what's no longer used
// is removed.
//
// The board's runtime imports /components when the session's first frame
// creates it (hio/tools/repl.py) — but main.py, which ran until the REPL
// stopped it, may have imported older versions already: those are dropped
// from sys.modules here, so the new ones load.
//
// Nothing of Node here: the driver and the browser each say where a
// component's sources come from (PackageSources).

/**
 * What a session installs (the hosting's BuildBoardInstall — @henglosio/shared's
 * BoardInstall): the components' actions used, the files configs reference,
 * the limits the workflow overrides and the board's runtime options.
 */
export type InstallPlan = {
	components: {
		name: string;
		version: string;
		/** Its folder on the board: /components/<module>. */
		module: string;
		/** Each action's file there (<module>.mpy) and its source, relative to the package. */
		actions: { module: string; script: string }[];
	}[];
	files: { path: string; sha256: string; data: Uint8Array }[];
	settings?: Record<string, number>;
	options?: Record<string, string | number | boolean>;
};

/** What syncBoard needs of the board — a ReplSession, or a fake in tests. */
export interface BoardFiles {
	exec(code: string, timeoutMs?: number): Promise<string>;
	writeFile(path: string, data: Uint8Array): Promise<void>;
	remove(path: string): Promise<void>;
	mkdirs(paths: string[]): Promise<void>;
	mpyVersion(): Promise<[number, number] | null>;
}

/** Where syncBoard reports how it's going: a phase with its percentage, or a line for the log. */
export type InstallProgress = { progress(phase: string, pct?: number): void; info(line: string): void };

/** A module to compile. `name`: the path tracebacks on the board show (components/display/print.py). */
export type MpyModule = { name: string; source: string };

/** Compiled modules, by name, and the .mpy version they're for (their header's). */
export type MpyCompiled = { version: number; mpy: Map<string, Uint8Array> };

/** What syncBoard compiles the components with — the board's mpy-cross. */
export interface InstallCompiler {
	compile(modules: MpyModule[]): Promise<MpyCompiled>;
}

/** A component's script didn't compile — the message has mpy-cross's errors. */
export class MpyCompileError extends Error {}

/** There's no mpy-cross to compile with: the components go as .py source. */
export class MpyCompilerUnavailable extends Error {}

/** Where a component's sources are: `file` relative to its package ("src/print.py"); null when it isn't in it. */
export interface PackageSources {
	read(component: { name: string; version: string }, file: string): Promise<string | null>;
}

type Wanted = { data: Uint8Array; sha: string };

// /secrets as the rest: what a session no longer uses is removed — a
// credential stays on the board only while a workflow there picks it.
const ROOTS = ["/components", "/files", "/secrets"] as const;
const INDEX = ".index.json";
// The runtime reads it when it's imported (hio/system/core/settings.py).
const SETTINGS = "/hio_settings.json";

const encoder = new TextEncoder();

/** sha256 of `data`, hex — Web Crypto, in Node and in a browser alike. */
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
	const bytes = typeof data === "string" ? encoder.encode(data) : data;
	const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
	return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

// Relative imports of a MicroPython module: `from .oled import x`, `from . import fonts, icons`.
const RELATIVE_FROM = /^\s*from\s+\.([A-Za-z_][\w]*)?\s+import\s+([^\n#]+)/gm;

/** The modules `source` imports from its own folder (by module name). */
export function relativeImports(source: string): string[] {
	const found = new Set<string>();
	for (const match of source.matchAll(RELATIVE_FROM)) {
		if (match[1]) {
			found.add(match[1]);
			continue;
		}
		// `from . import a, b as c` — each name is a module of the folder.
		for (const part of match[2]!.replace(/[()]/g, "").split(",")) {
			const name = part.trim().split(/\s+/)[0];
			if (name && /^[A-Za-z_]\w*$/.test(name)) found.add(name);
		}
	}
	return [...found];
}

// A path inside a package, "/"-separated, without "." or "..": "./src/../src/a.py" -> "src/a.py".
function normalize(file: string): string {
	const parts: string[] = [];
	for (const part of file.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") parts.pop();
		else parts.push(part);
	}
	return parts.join("/");
}

const dirname = (file: string) => file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";

/**
 * Puts on the board what a session needs before its first frame (see the
 * hosting's BuildBoardInstall): the components' compiled modules, the attached
 * files and the credentials. Only what changed is written — the board keeps an
 * index of what's there, by hash — and what no session needs any more is removed.
 */
export async function syncBoard(
	board: BoardFiles,
	install: InstallPlan,
	packages: PackageSources,
	compiler: InstallCompiler,
	log: InstallProgress,
): Promise<void> {

	log.progress("install", 0);

	const wanted = new Map<string, Wanted>();
	const want = async (boardPath: string, data: Uint8Array) => { wanted.set(boardPath, { data, sha: await sha256Hex(data) }); };

	// ── Components: the actions used, and what they import ─────────────────
	const empty = new Uint8Array(0);
	if (install.components.length > 0) await want("/components/__init__.py", empty);
	// Each module's place on the board (without its extension), and what it is.
	const sources: (MpyModule & { boardPath: string })[] = [];

	for (const component of install.components) {
		const folder = `/components/${component.module}`;
		await want(`${folder}/__init__.py`, empty);

		const actionModules = new Set(component.actions.map(action => action.module));
		const actionFiles = new Set(component.actions.map(action => normalize(action.script)));
		// source file (in the package) -> module name on the board
		const modules = new Map<string, string>();
		const queue: { file: string; module: string }[] = component.actions.map(action => ({
			file: normalize(action.script),
			module: action.module,
		}));

		while (queue.length > 0) {
			const { file, module } = queue.shift()!;
			if (modules.has(file)) continue;
			modules.set(file, module);

			const source = await packages.read(component, file);
			if (source === null) throw new Error(`${component.name}@${component.version}: ${file} isn't in the package.`);

			for (const imported of relativeImports(source)) {
				const dependency = normalize(`${dirname(file)}/${imported}.py`);
				if (modules.has(dependency)) continue;
				if (actionModules.has(imported) && !actionFiles.has(dependency)) {
					throw new Error(`${component.name}: ${imported}.py clashes with the module of an action — rename one of them.`);
				}
				queue.push({ file: dependency, module: imported });
			}

			sources.push({ boardPath: `${folder}/${module}`, name: `components/${component.module}/${module}.py`, source });
		}
	}

	const compiled = await compile(board, sources, compiler, log);
	for (const { boardPath, name, source } of sources) {
		const mpy = compiled?.get(name);
		if (mpy) await want(`${boardPath}.mpy`, mpy);
		else await want(`${boardPath}.py`, encoder.encode(source));
	}

	// ── Files attached to configs ─────────────────────────────────────────
	for (const file of install.files) {
		// Only where the installer keeps track — never over the runtime, main.py…
		if (!/^\/(files|secrets)\/[^/]+$/.test(file.path)) throw new Error(`${file.path}: not a place to install a file.`);
		const data = new Uint8Array(file.data);
		if (await sha256Hex(data) !== file.sha256) throw new Error(`${file.path}: its data doesn't match its sha256.`);
		wanted.set(file.path, { data, sha: file.sha256 });
	}

	// ── What the board has ─────────────────────────────────────────────────
	const onBoard = await read(board);
	const toWrite = [...wanted].filter(([boardPath, { sha }]) => !onBoard.present.has(boardPath) || onBoard.index[boardPath] !== sha);
	const toRemove = [...onBoard.present].filter(boardPath => !wanted.has(boardPath) && !boardPath.endsWith(`/${INDEX}`));

	for (const boardPath of toRemove) await board.remove(boardPath);
	// Component folders nothing is wanted in any more.
	const keptFolders = new Set([...wanted.keys()].map(p => p.slice(0, p.lastIndexOf("/"))));
	for (const folder of onBoard.folders) {
		if (!keptFolders.has(folder)) await board.remove(folder);
	}

	const folders = [...new Set(toWrite.map(([p]) => p.slice(0, p.lastIndexOf("/"))))]
		.flatMap(folder => folder.split("/").slice(1).map((_, i, parts) => "/" + parts.slice(0, i + 1).join("/")))
		.filter((folder, i, all) => all.indexOf(folder) === i)
		.sort((a, b) => a.length - b.length);
	await board.mkdirs(folders);

	for (const [i, [boardPath, { data }]] of toWrite.entries()) {
		await board.writeFile(boardPath, data);
		log.progress("install", Math.round(((i + 1) / toWrite.length) * 100));
	}

	// The indexes, as the roots now are — rewritten only when that changed.
	for (const root of ROOTS) {
		const entries = Object.fromEntries([...wanted].filter(([p]) => p.startsWith(`${root}/`)).map(([p, { sha }]) => [p, sha]));
		const before = Object.fromEntries(Object.entries(onBoard.index).filter(([p]) => p.startsWith(`${root}/`)));
		const unchanged = JSON.stringify(Object.entries(entries).sort()) === JSON.stringify(Object.entries(before).sort())
			&& onBoard.present.has(`${root}/${INDEX}`);
		if (unchanged || (Object.keys(entries).length === 0 && !onBoard.roots.has(root))) continue;
		await board.mkdirs([root]);
		await board.writeFile(`${root}/${INDEX}`, encoder.encode(JSON.stringify(entries)));
	}

	// ── The limits, and the runtime options ───────────────────────────────
	// Only the limits' overrides — the runtime keeps its defaults for the
	// rest — and the board's `scope: runtime` options, under "options". Nothing
	// of either: no file. Both absent (an older hosting): left as it is.
	let settingsChanged = false;
	if (install.settings || install.options) {
		const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
		const limits = sorted(install.settings ?? {});
		const options = sorted(install.options ?? {});
		const file = { ...limits, ...(Object.keys(options).length > 0 ? { options } : {}) };
		const content = Object.keys(file).length > 0 ? JSON.stringify(file) : null;
		if (content !== onBoard.settings) {
			if (content === null) await board.remove(SETTINGS);
			else await board.writeFile(SETTINGS, encoder.encode(content));
			settingsChanged = true;
			const said = Object.entries({ ...limits, ...options }).map(([k, v]) => `${k}=${v}`).join(", ");
			log.info(content === null ? "Board: limits and options back to the defaults." : `Board: ${said}.`);
		}
	}

	// What main.py imported is dropped, so the session's runtime loads the
	// components afresh: the new versions, and a clean state — a session
	// doesn't inherit what the stored program left in them (a joystick's center...).
	// New limits: the runtime itself too (hio, henglosio), which read them on import.
	if (install.components.length > 0 || toWrite.length > 0 || toRemove.length > 0 || settingsChanged) {
		const prefixes = settingsChanged ? ["components", "hio", "henglosio"] : ["components"];
		await board.exec([
			"import sys",
			`for _k in [k for k in sys.modules if any(k == p or k.startswith(p + '.') for p in ${JSON.stringify(prefixes)})]: del sys.modules[_k]`,
			"import gc",
			"gc.collect()",
		].join("\n"));
	}

	const bytes = toWrite.reduce((sum, [, { data }]) => sum + data.length, 0);
	log.info(toWrite.length > 0 || toRemove.length > 0
		? `Board: ${toWrite.length} file(s) sent (${(bytes / 1024).toFixed(1)} KB), ${wanted.size - toWrite.length} already there, ${toRemove.length} removed.`
		: `Board: up to date (${wanted.size} file(s)).`);
	log.progress("install", 100);

}

// The modules as .mpy — or null, for the board to get their source: it imports
// another .mpy version than the board's mpy-cross makes, or there's no
// mpy-cross to compile with.
async function compile(board: BoardFiles, modules: MpyModule[], compiler: InstallCompiler, log: InstallProgress): Promise<Map<string, Uint8Array> | null> {
	if (modules.length === 0) return null;

	const version = await board.mpyVersion();
	if (!version) {
		log.info("The board doesn't say which .mpy it imports — sending the components as .py source.");
		return null;
	}

	let compiled;
	try {
		compiled = await compiler.compile(modules);
	} catch (err) {
		if (!(err instanceof MpyCompilerUnavailable)) throw err;
		log.info(`${err.message} Sending the components as .py source.`);
		return null;
	}

	if (compiled.version !== version[0]) {
		log.info(`The board imports .mpy v${version[0]}, its mpy-cross makes v${compiled.version} — sending the components as .py source.`);
		return null;
	}
	return compiled.mpy;
}

// The board's files under the roots, its folders under /components, the indexes and the limits file.
async function read(board: BoardFiles): Promise<{ present: Set<string>; folders: string[]; roots: Set<string>; index: Record<string, string>; settings: string | null }> {
	const out = await board.exec([
		"import os, json",
		"_r = {'files': [], 'dirs': [], 'roots': [], 'index': {}}",
		"def _walk(p):",
		"    for n in os.listdir(p):",
		"        c = p + '/' + n",
		"        if os.stat(c)[0] & 0x4000:",
		"            _r['dirs'].append(c)",
		"            _walk(c)",
		"        else: _r['files'].append(c)",
		`for _root in ${JSON.stringify(ROOTS)}:`,
		"    try: os.stat(_root)",
		"    except OSError: continue",
		"    _r['roots'].append(_root)",
		"    _walk(_root)",
		"    try:",
		`        with open(_root + '/${INDEX}') as _f: _r['index'].update(json.load(_f))`,
		"    except Exception: pass",
		"try:",
		`    with open('${SETTINGS}') as _f: _r['settings'] = _f.read()`,
		"except Exception: _r['settings'] = None",
		"print('<<' + json.dumps(_r) + '>>')",
	].join("\n"), 30000);

	const match = /<<(.*)>>/s.exec(out);
	const parsed = match
		? JSON.parse(match[1]!) as { files: string[]; dirs: string[]; roots: string[]; index: Record<string, string>; settings?: string | null }
		: { files: [], dirs: [], roots: [], index: {}, settings: null };
	return {
		present: new Set(parsed.files),
		folders: parsed.dirs.filter(dir => dir.startsWith("/components/")),
		roots: new Set(parsed.roots),
		index: parsed.index,
		settings: parsed.settings ?? null,
	};
}
