import json


# What the HTTP actions share — reading configs, walking a JSON path, and
# picking values out of it as big as the board's memory lets them be.


def budget() -> int:
	# The most a picked value may take as JSON: a quarter of the memory free
	# now — its text, then the value parsed from it and its copy in the run's
	# context are all held at once. On CPython (the tests), 1 MB.
	try:
		import gc
		gc.collect()
		return max(gc.mem_free() // 4, 1024)
	except (ImportError, AttributeError):
		return 1 << 20


def text(value, default: str = "") -> str:
	# A string/options config arrives as a str.
	if value is None:
		return default
	if isinstance(value, (bytes, bytearray)):
		return bytes(value).decode()
	return str(value)


def clamp(value: float, low: float, high: float) -> float:
	return low if value < low else high if value > high else value


class PathError(Exception):
	pass


class TooLarge(Exception):
	# The value at a path is bigger than a value can be — `count`: its items
	# (a list) or fields (an object), 0 otherwise.
	def __init__(self, count: int) -> None:
		super().__init__("too large")
		self.count = count


# --- Pick, streaming ---
#
# A JSON file is read through in 512-byte chunks, following the path: what
# isn't on it is skipped without being built, and only the value at its end
# is — so a 64 KB webhook (or a 5 MB answer) is picked from with a few KB,
# where json.load() would build all of it (several times its size: more than
# an ESP32 has). Stops reading as soon as the value is out.

_CHUNK = 512
_QUOTE, _BACKSLASH, _COLON, _COMMA = 34, 92, 58, 44
_OPEN_OBJECT, _CLOSE_OBJECT, _OPEN_LIST, _CLOSE_LIST = 123, 125, 91, 93
_SPACE = (32, 9, 10, 13)
_END_OF_SCALAR = (44, 125, 93, 32, 9, 10, 13)


class _Reader:
	# A file's bytes one at a time, read a chunk ahead. While `capture` is a
	# bytearray, what's taken goes into it too — up to `limit` (then `over`).

	def __init__(self, file) -> None:
		self._file = file
		self._buffer = b""
		self._index = 0
		self.capture = None
		self.limit = 0
		self.over = False

	def peek(self) -> int:
		# The next byte, -1 at the end.
		if self._index >= len(self._buffer):
			self._buffer = self._file.read(_CHUNK)
			self._index = 0
			if not self._buffer:
				return -1
		return self._buffer[self._index]

	def take(self) -> int:
		byte = self.peek()
		if byte < 0:
			raise ValueError("cut short")
		self._index += 1
		self._keep(self._buffer[self._index - 1:self._index])
		return byte

	def _keep(self, data) -> None:
		if self.capture is None or self.over:
			return
		if len(self.capture) + len(data) > self.limit:
			self.over = True
			return
		self.capture.extend(data)

	def spaces(self) -> None:
		while self.peek() in _SPACE:
			self._index += 1                    # whitespace is never kept

	def string(self, keep: bool = False) -> "bytes | None":
		# A string, from its opening quote — its raw bytes (escapes as they
		# are) when `keep`. Runs of plain bytes are taken a chunk at a time.
		self.take()
		raw = bytearray() if keep else None
		while True:
			if self.peek() < 0:
				raise ValueError("cut short")
			buffer, start = self._buffer, self._index
			end = start
			while end < len(buffer) and buffer[end] != _QUOTE and buffer[end] != _BACKSLASH:
				end += 1
			if end > start:
				self._index = end
				self._keep(buffer[start:end])
				if raw is not None:
					raw.extend(buffer[start:end])
			if end == len(buffer):
				continue                            # the chunk ran out: read on
			byte = self.take()
			if byte == _QUOTE:
				return bytes(raw) if raw is not None else None
			escaped = self.take()                   # a backslash: it and the next byte
			if raw is not None:
				raw.append(byte)
				raw.append(escaped)

	def value(self) -> int:
		# Skips a value (kept, while capturing) — how many items (a list) or
		# fields (an object) it has at its top level, 0 for anything else.
		self.spaces()
		byte = self.peek()
		if byte == _QUOTE:
			self.string()
			return 0
		if byte != _OPEN_OBJECT and byte != _OPEN_LIST:
			if byte < 0 or byte in _END_OF_SCALAR:
				raise ValueError("no value")
			while self.peek() not in _END_OF_SCALAR and self.peek() >= 0:
				self.take()
			return 0
		self.take()
		depth, count, empty = 1, 0, True
		while depth:
			byte = self.peek()
			if byte in _SPACE:
				self._index += 1
				continue
			if depth == 1 and byte != _CLOSE_OBJECT and byte != _CLOSE_LIST:
				empty = False
			if byte == _QUOTE:
				self.string()
				continue
			self.take()                             # the end of the file: ValueError
			if byte == _OPEN_OBJECT or byte == _OPEN_LIST:
				depth += 1
			elif byte == _CLOSE_OBJECT or byte == _CLOSE_LIST:
				depth -= 1
			elif byte == _COMMA and depth == 1:
				count += 1
		return 0 if empty else count + 1


def _key(raw: bytes) -> str:
	# A key's raw bytes (escapes as they are) as text.
	text = raw.decode()
	return json.loads('"' + text + '"') if _BACKSLASH in raw else text


def _node() -> list:
	# A step of the picks' tree: [keys of the picks ending here, {step: node}].
	return [[], {}]


def _keys(node) -> list:
	# Every pick's key at or under `node`.
	found = list(node[0])
	for child in node[1].values():
		found.extend(_keys(child))
	return found


def _steps(path: str) -> list:
	return path.split(".") if path else []


def _pick_in(value, steps):
	# A value inside one already parsed (a pick under another one's value).
	for step in steps:
		if isinstance(value, list):
			try:
				value = value[int(step)]
			except (ValueError, IndexError):
				raise PathError("no item " + step)
		elif isinstance(value, dict):
			if step not in value:
				raise PathError("no field " + step)
			value = value[step]
		else:
			raise PathError("nothing inside " + step)
	return value, len(value) if isinstance(value, (list, dict)) else 0


class _Done(Exception):
	# Every pick has its answer: the rest of the file isn't read.
	pass


class _Picks:
	# One walk through the file for all the picks (see pick_many).

	def __init__(self, reader, limit: int, total: int) -> None:
		self.reader = reader
		self.limit = limit
		self.total = total
		self.results = {}
		self.later = []                 # (key, path) under a value too large: one walk each, after

	def settle(self, key, result) -> None:
		self.results[key] = result
		if len(self.results) + len(self.later) >= self.total:
			raise _Done()

	def miss(self, node, why: str) -> None:
		for key in _keys(node):
			self.settle(key, PathError(why))

	def walk(self, node, here: list) -> None:
		# The value the reader is at, `node` its place in the picks' tree,
		# `here` its path. Leaves the reader past it.
		reader = self.reader
		reader.spaces()
		if node[0]:
			# A pick ends here: the value, kept.
			reader.capture = bytearray()
			reader.limit = self.limit
			count = reader.value()
			over, raw = reader.over, reader.capture
			reader.capture, reader.over = None, False
			if over:
				# The picks under it first: settle() may end the walk.
				for key, steps in _under(node, []):
					self.later.append((key, ".".join(here + steps)))
				for key in node[0]:
					self.settle(key, TooLarge(count))
				return
			value = json.loads(bytes(raw).decode())
			for key in node[0]:
				self.settle(key, (value, count))
			for key, steps in _under(node, []):
				try:
					self.settle(key, _pick_in(value, steps))
				except PathError as missing:
					self.settle(key, missing)
			return

		byte = reader.peek()
		kids = node[1]
		if byte == _OPEN_OBJECT:
			reader.take()
			seen = set()
			reader.spaces()
			if reader.peek() == _CLOSE_OBJECT:
				reader.take()
			else:
				while True:
					reader.spaces()
					if reader.peek() != _QUOTE:
						raise ValueError("not JSON")
					key = _key(reader.string(keep=True))
					reader.spaces()
					if reader.take() != _COLON:
						raise ValueError("not JSON")
					child = kids.get(key)
					if child is not None and key not in seen:
						seen.add(key)
						self.walk(child, here + [key])
					else:
						reader.value()
					reader.spaces()
					byte = reader.take()
					if byte == _CLOSE_OBJECT:
						break
					if byte != _COMMA:
						raise ValueError("not JSON")
			for step, child in kids.items():
				if step not in seen:
					self.miss(child, "no field " + step)
		elif byte == _OPEN_LIST:
			reader.take()
			seen = set()
			reader.spaces()
			if reader.peek() == _CLOSE_LIST:
				reader.take()
			else:
				index = 0
				while True:
					child = kids.get(str(index))
					if child is not None:
						seen.add(str(index))
						self.walk(child, here + [str(index)])
					else:
						reader.value()
					reader.spaces()
					byte = reader.take()
					if byte == _CLOSE_LIST:
						break
					if byte != _COMMA:
						raise ValueError("not JSON")
					index += 1
			for step, child in kids.items():
				if step not in seen:
					self.miss(child, "no item " + step)
		elif byte < 0:
			raise ValueError("not JSON")
		else:
			reader.value()
			for step, child in kids.items():
				self.miss(child, "nothing inside " + step)


def _under(node, steps: list) -> list:
	# (key, steps from `node`) of every pick strictly under `node`.
	found = []
	for step, child in node[1].items():
		for key in child[0]:
			found.append((key, steps + [step]))
		found.extend(_under(child, steps + [step]))
	return found


def pick_many(file_path: str, wanted, limit: int = 0) -> dict:
	# Several picks — (key, path) each: "main.temp", "items.3.name" (a number
	# steps into a list; empty: the whole document) — out of the JSON file at
	# `file_path`, in one walk through it (see above), stopping once they're
	# all answered. key -> (value, count) — count: its items (a list) or
	# fields (an object), 0 otherwise — or the PathError (nothing there) or
	# TooLarge (bigger than `limit` bytes of JSON — budget() by default) it
	# came to. Raises OSError (no file) or ValueError (not JSON).
	limit = limit or budget()
	root = _node()
	for key, path in wanted:
		node = root
		for step in _steps(path):
			node = node[1].setdefault(step, _node())
		node[0].append(key)
	total = len(wanted)
	if not total:
		return {}

	with open(file_path, "rb") as file:
		walk = _Picks(_Reader(file), limit, total)
		try:
			walk.walk(root, [])
		except _Done:
			pass
		else:
			walk.reader.spaces()
			if walk.reader.peek() >= 0:
				raise ValueError("not JSON")        # something after the document
	results = walk.results
	for key, path in walk.later:
		results.update(pick_many(file_path, [(key, path)], limit))
	return results


# --- Pick: values out of the JSON, each published under its own name ---

_NAME_FIRST = "abcdefghijklmnopqrstuvwxyz_"
_NAME_REST = _NAME_FIRST + "0123456789"


def _name(raw) -> str:
	# A name as an output: lowercase, letters, digits and _, not starting
	# with a digit — "" when it isn't one.
	name = text(raw).strip().lower()
	if not name or name[0] not in _NAME_FIRST:
		return ""
	for char in name:
		if char not in _NAME_REST:
			return ""
	return name


def path_name(path: str) -> str:
	# The output a Pick row without a Name gets, from its path — what isn't a
	# letter or a digit as _: "main.temp" -> main_temp, "items.0.name" ->
	# items_0_name, "" (the whole document) -> document. The studio derives
	# the same (getActionOutputSchema).
	out = ""
	for char in path.strip().lower():
		out += char if char in _NAME_REST else "_"
	out = "_".join(part for part in out.split("_") if part)
	if not out:
		return "document"
	return out if out[0] in _NAME_FIRST else "_" + out


def picks(value, reserved=()) -> list:
	# A Pick config's rows ([{ path, name }…] — a bare path text works too)
	# -> [(name, path)]: its Name, or one from the path (path_name). A row
	# whose Name isn't one, named like one of the action's own outputs
	# (`reserved`), or a name already taken, is left out — the studio leaves
	# it out too.
	found = []
	names = set(reserved)
	for row in value if isinstance(value, list) else ():
		if isinstance(row, dict):
			path = text(row.get("path")).strip()
			raw = text(row.get("name")).strip()
		else:
			path, raw = text(row).strip(), ""
		name = _name(raw) if raw else path_name(path)
		if name and name not in names:
			names.add(name)
			found.append((name, path))
	return found


def publish_picks(context, wanted, results) -> str:
	# Publishes each pick under its name — "" for one that isn't there or
	# is too big for the memory — and returns what's missing, as a message
	# ("" when none).
	missing = []
	for name, path in wanted:
		result = results.get(name)
		if isinstance(result, tuple) and result[0] is not None:
			context.set(name, result[0])
			continue
		context.set(name, "")
		if isinstance(result, tuple) and result[0] is None:
			continue                                # null: there, empty
		if isinstance(result, PathError):
			reason = str(result)
		elif isinstance(result, TooLarge) and result.count:
			reason = "%d items, too large for the memory — pick deeper (%s.0)" % (result.count, path or "items")
		else:
			reason = "too large for the memory"
		missing.append("%s (%s: %s)" % (name, path or "the whole file", reason))
	return ", ".join(missing)
