from henglosio.sdk import HIOAction, action, SUCCESS

from .http import TooLarge, pick_many, picks, publish_picks, text


# HTTP / Read JSON — values out of a JSON file on the board: what Request
# saved (Save To), a webhook's body (Request Trigger), or any other. Each Pick
# row (a path, and a name — or one from the path) is published under its
# name. The file is read through, not loaded (http.pick_many), once for all
# of them: a 64 KB one is picked from with a few KB.
#
# Fallback when the file isn't there or isn't JSON, or when a pick finds
# nothing or too much — the ones that were found, published all the same.
# A big list is read an item at a time (items.0, items.1…): Count says how
# many the first pick has.
#
# Wire ids:
#   ACTION_ID  "http/read json"
#   configs    "read json/file" (string -> str), "read json/pick" (list of { path, name })
#   outputs    one per Pick row, by its name; "count" (int: the first pick's items, or fields; 0 otherwise)
#   Fallback   "error" no_file | not_json | no_pick | missing

_OWN = ("count", "error")


@action("http/read json")
class ReadJsonAction(HIOAction):

	async def execute(self, context):

		path = text(context.get("read json/file")).strip()
		wanted = picks(context.get("read json/pick"), _OWN)

		context.set("count", 0)
		for name, _ in wanted:
			context.set(name, "")
		if not path:
			return self.fail("no_file", "No File given")
		if not wanted:
			return self.fail("no_pick", "Nothing to pick — add a path to Pick")
		try:
			results = pick_many(path, wanted)
		except OSError:
			return self.fail("no_file", "No file at " + path)
		except ValueError:
			return self.fail("not_json", path + " isn't JSON (or is cut short)")

		first = results.get(wanted[0][0])
		if isinstance(first, TooLarge):
			context.set("count", first.count)
		elif isinstance(first, tuple):
			context.set("count", first[1])

		missing = publish_picks(context, wanted, results)
		if missing:
			return self.fail("missing", "Missing: " + missing)
		return SUCCESS
