import { fromBase64 } from "../base64.js";
import { pyString, type ReplSession } from "../repl/ReplSession.js";

// The board's files, over its raw REPL: what the studio's Files panel does —
// through a driver (its fs use cases) or from the browser (Web Serial). Each
// call runs on a session already open; opening it stops the board's program,
// closing it (soft reset) lets it play again.

/** One entry of the board's tree. */
export type BoardFsEntry = {
	name: string;
	dir: boolean;
	/** Bytes — 0 for a folder. */
	size: number;
	children?: BoardFsEntry[];
};

/** The board's tree from /, and its space, in bytes. */
export type BoardFsList = { total: number; free: number; tree: BoardFsEntry[] };

/** One of its files, base64 — cut at READ_CAP when bigger (`truncated`). */
export type BoardFsRead = { path: string; size: number; data: string; truncated: boolean };

// The most of a file a read brings back — enough for any script or config;
// a bigger file comes back cut, marked `truncated`.
export const READ_CAP = 128 * 1024;
// A multiple of 3: each chunk's base64 has no padding, so the lines join into one.
const READ_CHUNK = 768;

// Walks the filesystem from / — [name, is a folder, size, children] per entry.
const LIST = `
import os, json
def _w(p):
    out = []
    for e in os.ilistdir(p):
        full = (p if p != "/" else "") + "/" + e[0]
        if e[1] & 0x4000:
            out.append([e[0], 1, 0, _w(full)])
        else:
            out.append([e[0], 0, e[3] if len(e) > 3 else 0])
    return out
_s = os.statvfs("/")
print(json.dumps([_s[1] * _s[2], _s[1] * _s[3], _w("/")]))
`;

const readScript = (path: string) => `
import os, ubinascii
_p = ${pyString(path)}
_n = os.stat(_p)[6]
print(_n)
with open(_p, "rb") as _f:
    _left = ${READ_CAP}
    while _left > 0:
        _b = _f.read(min(${READ_CHUNK}, _left))
        if not _b:
            break
        _left -= len(_b)
        print(ubinascii.b2a_base64(_b).decode().strip())
`;

const notAFolderScript = (path: string) => `
import os
try:
    _dir = os.stat(${pyString(path)})[0] & 0x4000
except OSError:
    _dir = 0
if _dir:
    raise OSError("a folder has that name: " + ${pyString(path)})
`;

const renameScript = (from: string, to: string) => `
import os
def _kind(p):
    try:
        return "dir" if os.stat(p)[0] & 0x4000 else "file"
    except OSError:
        return None
_a, _b = ${pyString(from)}, ${pyString(to)}
if _kind(_a) is None:
    raise OSError("no such file or folder: " + _a)
if _kind(_b) is not None:
    raise OSError("already exists: " + _b)
os.rename(_a, _b)
`;

type RawEntry = [string, 0 | 1, number, RawEntry[]?];

const toEntry = ([name, dir, size, children]: RawEntry): BoardFsEntry => ({
	name,
	dir: dir === 1,
	size,
	...(dir === 1 && { children: (children ?? []).map(toEntry).sort(byFolderThenName) }),
});

const byFolderThenName = (a: BoardFsEntry, b: BoardFsEntry) =>
	a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name);

/** `path` as a clean board path ("/a/b") — or an error for one that isn't. */
export function boardPath(path: string | undefined): string {
	if (!path || !path.startsWith("/")) throw new Error(`Not a board path: ${path ?? "(none)"}`);
	const parts = path.split("/").filter(Boolean);
	if (parts.some(part => part === "." || part === ".." || /[\0\\]/.test(part))) throw new Error(`Not a board path: ${path}`);
	return "/" + parts.join("/");
}

/** Every folder above `path`, outermost first: "/a/b/c.py" -> ["/a", "/a/b"]. */
export const parentFolders = (path: string): string[] => {
	const parts = path.split("/").filter(Boolean).slice(0, -1);
	return parts.map((_, i) => "/" + parts.slice(0, i + 1).join("/"));
};

/** `path`, unless it's the root — which no change can touch. */
export const notRoot = (path: string): string => {
	if (path === "/") throw new Error("The root of the board can't be changed");
	return path;
};

/** The tree from /, folders first, and the space on the board. */
export async function listBoardFiles(repl: ReplSession): Promise<BoardFsList> {
	const [total, free, tree] = JSON.parse((await repl.exec(LIST, 30_000)).trim()) as [number, number, RawEntry[]];
	return { total, free, tree: tree.map(toEntry).sort(byFolderThenName) };
}

/** One file's bytes, as base64 — the first READ_CAP of a bigger one. */
export async function readBoardFile(repl: ReplSession, path: string): Promise<BoardFsRead> {
	const at = boardPath(path);
	const [size, ...chunks] = (await repl.exec(readScript(at), 90_000)).trim().split(/\r?\n/);
	const data = chunks.join("");
	return { path: at, size: Number(size), data, truncated: fromBase64(data).length < Number(size) };
}

/** `data` to `path` — a new file or over an old one; the folders it's in made first. Answers the tree after it. */
export async function writeBoardFile(repl: ReplSession, path: string, data: Uint8Array): Promise<BoardFsList> {
	const at = notRoot(boardPath(path));
	await repl.exec(notAFolderScript(at));
	await repl.mkdirs(parentFolders(at));
	await repl.writeFile(at, data);
	return listBoardFiles(repl);
}

/** Deletes a file, or a folder with everything in it. Answers the tree after it. */
export async function deleteBoardFile(repl: ReplSession, path: string): Promise<BoardFsList> {
	await repl.remove(notRoot(boardPath(path)));
	return listBoardFiles(repl);
}

/** Makes a folder, and the ones above it that are missing. Answers the tree after it. */
export async function makeBoardFolder(repl: ReplSession, path: string): Promise<BoardFsList> {
	const at = notRoot(boardPath(path));
	await repl.mkdirs([...parentFolders(at), at]);
	return listBoardFiles(repl);
}

/** `path` to `to` — a rename in the same folder, a move to another. Never over something. Answers the tree after it. */
export async function renameBoardFile(repl: ReplSession, path: string, to: string): Promise<BoardFsList> {
	const from = notRoot(boardPath(path));
	const target = notRoot(boardPath(to));
	if (target === from || target.startsWith(from + "/")) throw new Error(`Can't move ${from} into itself`);
	await repl.mkdirs(parentFolders(target));
	await repl.exec(renameScript(from, target));
	return listBoardFiles(repl);
}
