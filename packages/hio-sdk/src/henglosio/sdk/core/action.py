from .context import HIOContext
from .stream import HIOStream


# Outputs an action can end on — execute() returns one of these, or the name
# of one of its own custom outputs (see HIOAction.execute).
SUCCESS = "success"
FALLBACK = "fallback"

# What every Fallback publishes: why — { "code": "no_file", "message":
# "Animation file not found: /a.pbm" }. A code to branch on (a Switch), a
# message for people. The runtime publishes one of its own when the action
# goes out Fallback without (code "failed"), or raises ("exception").
ERROR = "error"

# A message is a sentence, not a dump: cut past this (a value travels whole).
MESSAGE_MAX = 120


def fail(context: HIOContext, code: str, message: str) -> str:
	# Publishes why it fails and returns FALLBACK — for a helper that has the
	# context but isn't the action:  return fail(context, "no_file", "…")
	context.set(ERROR, {"code": code, "message": message[:MESSAGE_MAX]})
	return FALLBACK


class HIOAction:
	# Base of every action. Subclass it, implement execute() and register the
	# class with @action("<component>/<action>") (see registry.py):
	#
	#   @action("leds/set")
	#   class SetLeds(HIOAction):
	#
	#       def initialize(self) -> None:
	#           self.strip = Strip(pin=5)
	#
	#       async def execute(self, context) -> str:
	#           self.strip.brightness(context.get("brightness"))
	#           async for chunk in self.batch("leds"):
	#               self.strip.write(chunk)
	#           return SUCCESS
	#
	# One instance per action type, created the first time it runs and reused
	# for every execution after that.

	# Set by the runtime before each execute() — the same object execute()
	# receives, kept here so helpers like batch() can reach it.
	context: HIOContext

	# Names of configs this action reads that a node may leave empty (an
	# optional field). The runtime drops them from the run's values before
	# each execution, so get() returns None instead of what an earlier action
	# left under the same name.
	clears = ()

	def initialize(self) -> None:
		# Called once, right after the instance is created. Optional.
		pass

	async def execute(self, context: HIOContext) -> "str | None":
		# Runs the action. Returns the output it ended on: SUCCESS (or None),
		# the name of a custom output, or — when it can't do its job — what
		# fail() returns. Values published with context.set() go back to the
		# host and to the next actions.
		raise NotImplementedError

	def fail(self, code: str, message: str) -> str:
		# Goes out Fallback saying why:
		#   return self.fail("no_display", "No display answers at 0x3C")
		# `code`: short, snake_case, stable — what a Switch compares. `message`:
		# a sentence for people, with the value that was wrong.
		return fail(self.context, code, message)

	def batch(self, name: str) -> HIOStream:
		# The STREAM config `name`, arriving in chunks while this runs:
		#   async for chunk in self.batch("leds"): ...
		# See HIOStream for how long each chunk stays valid.
		return self.context.stream(name)
