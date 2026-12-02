# hio-sdk

The SDK HenglosIO components are written with: the base classes and decorators
for actions and triggers (`from henglosio.sdk import HIOAction, action, ...`), plus
`henglosio.sdk.testing` to run an action under pytest without a board.

```sh
pip install hio-sdk
```

The same code runs on the board: every `@henglosio/hio-system` release ships
the sdk inside it, so a component never installs it on the device. This package
is for writing and testing components on your machine (types, autocomplete,
`henglosio.sdk.testing`).

## Failing

When an action can't do its job, it goes out its Fallback saying why:

```python
@action("display/print")
class PrintAction(HIOAction):

	async def execute(self, context):
		if context.get("print/text") is None:
			return self.fail("no_text", "Text is empty — type it or bind a value")
		...
```

`fail()` publishes `error` — `{ "code": ..., "message": ... }`, a code to
compare in a Switch and a sentence for people — and returns `FALLBACK`. Every
Fallback has one: an action that returns `FALLBACK` without saying why gets the
runtime's own (`failed`, or `exception` when it raised). In a helper that has
the context but isn't the action, `from henglosio.sdk import fail` and
`return fail(context, code, message)`.

An action run without the runtime needs its `context` set for `self.fail()` —
`henglosio.sdk.testing.run()` does it; a test that calls `execute()` itself sets
`action.context = context` first.

## License

Part of Henglos IO, distributed under the [Sustainable Use License](LICENSE).
