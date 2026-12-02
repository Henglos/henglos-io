from henglosio.sdk.core.registry import action
from henglosio.sdk.core.action import HIOAction, SUCCESS, FALLBACK
from ...Context import decode_value, encode_value, plain


@action("variables/append")
class AppendAction(HIOAction):
	# Adds Value to the end of the list Variable (an empty one when it has no
	# value yet). Max Items keeps only the newest — without it, the list grows
	# as far as the memory goes (then Fallback, error "memory").

	clears = ("append/variable", "append/value", "append/max items")

	async def execute(self, context) -> str:
		target = context.target("append/variable")
		value = context.get("append/value")
		if target is None or value is None:
			return FALLBACK

		stored = context.find_variable(target)
		current = decode_value(stored) if stored is not None else None
		items = list(current) if isinstance(current, list) else []
		items.append(plain(value))

		limit = context.get("append/max items")
		if isinstance(limit, (int, float)) and not isinstance(limit, bool) and limit >= 1:
			items = items[-int(limit):]

		changed = encode_value(target, items)
		return SUCCESS if context.store_variable(target, changed) else FALLBACK
