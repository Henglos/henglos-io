import { useEffect, useRef, useState } from "react";
import { Input, Switch, Text } from "@henglosio/ui";
import { emptyShapeValue, isListShape, isObjectShape, validateShape, type IShape } from "@henglosio/workflow";
import clsx from "clsx";
import { Plus, Trash2 } from "lucide-react";
import Editor from "@monaco-editor/react";
import { defineHenglosMonacoTheme, HENGLOS_MONACO_THEME } from "@/features/studio/features/code-editor/henglosMonacoTheme";

type ShapeValueEditorProps = {
	shape: IShape;
	value: unknown;
	onChange: (value: unknown) => void;
	/** A list's — no Add past it. */
	maxItems?: number;
	/** An object's fields as the user reads them (a config's displayNames) — the field name otherwise. */
	labels?: Record<string, string>;
	/** Nesting, for the inner editors. */
	depth?: number;
};

/**
 * Edits a value of a shape: a list of plain items (scalars, or objects of
 * scalars — HTTP's Pick, Headers) as rows with an Add button; any other list
 * or object in text via Monaco Editor (styled like a textarea); a scalar as
 * its field.
 */
export const ShapeValueEditor: React.FC<ShapeValueEditorProps> = ({ shape, value, onChange, maxItems, labels, depth = 0 }) => {

	if (isListShape(shape) && isRowShape(shape.list)) {
		return <ListRowsEditor item={shape.list} value={value} onChange={onChange} maxItems={maxItems} labels={labels} />;
	}

	if (isListShape(shape) || isObjectShape(shape)) {
		return <JsonEditor shape={shape} value={value} onChange={onChange} maxItems={maxItems} />;
	}

	const problem = depth === 0 ? validateShape(shape, value ?? emptyShapeValue(shape)) : null;

	return (
		<div className="flex flex-col gap-1.5 w-full nodrag">
			<ScalarEditor kind={shape} value={value} onChange={onChange} />
			{problem && <Text variant="low" size="xs" className="text-danger!">{problem}</Text>}
		</div>
	);

};

// A field typed in a row: a string, a number or a bool — not "any" (its kind
// isn't known) nor a list / object.
const isScalarShape = (shape: IShape) => shape !== "any" && !isListShape(shape) && !isObjectShape(shape);

// An item a row can hold: a scalar, or an object of scalars (one input each).
const isRowShape = (shape: IShape) =>
	isScalarShape(shape) || (isObjectShape(shape) && Object.keys(shape.object).length > 0 && Object.values(shape.object).every(isScalarShape));

// "path" → "Path", "content_type" → "Content type".
const fieldLabel = (field: string) => {
	const words = field.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
};

type ListRowsEditorProps = {
	item: IShape;
	value: unknown;
	onChange: (value: unknown) => void;
	maxItems?: number;
	labels?: Record<string, string>;
};

// A list as rows — one per item, its fields side by side, a remove button
// each — and Add for another, until maxItems.
const ListRowsEditor: React.FC<ListRowsEditorProps> = ({ item, value, onChange, maxItems, labels }) => {

	const rows = Array.isArray(value) ? value : [];
	const fields = isObjectShape(item) ? Object.entries(item.object) : null;
	const full = maxItems !== undefined && rows.length >= maxItems;

	const setRow = (index: number, next: unknown) => onChange(rows.map((row, at) => at === index ? next : row));
	const removeRow = (index: number) => onChange(rows.filter((_, at) => at !== index));
	const addRow = () => { if (!full) onChange([...rows, emptyShapeValue(item)]); };

	return (
		<div className="flex flex-col gap-1 w-full nodrag">

			{fields && rows.length > 0 && (
				// The fields' names once, over their columns.
				<div className="flex items-center gap-1 pr-7">
					{fields.map(([field]) => (
						<Text key={field} variant="low" size="xs" className="flex-1 min-w-0 truncate px-0.5">
							{labels?.[field] ?? fieldLabel(field)}
						</Text>
					))}
				</div>
			)}

			{rows.map((row, index) => (
				<div key={index} className="flex items-center gap-1">
					{fields ? fields.map(([field, shape]) => {
						const record = row && typeof row === "object" ? row as Record<string, unknown> : {};
						return (
							<div key={field} className="flex-1 min-w-0">
								<ScalarEditor
									kind={shape}
									value={record[field] ?? emptyShapeValue(shape)}
									placeholder={labels?.[field] ?? fieldLabel(field)}
									onChange={next => setRow(index, { ...record, [field]: next })}
								/>
							</div>
						);
					}) : (
						<div className="flex-1 min-w-0">
							<ScalarEditor kind={item} value={row} onChange={next => setRow(index, next)} />
						</div>
					)}
					<button
						type="button"
						onClick={() => removeRow(index)}
						className="flex items-center justify-center size-6 shrink-0 rounded-sm text-fg-muted hover:text-danger hover:bg-hover cursor-pointer"
						title="Remove"
					>
						<Trash2 size={12} />
					</button>
				</div>
			))}

			<button
				type="button"
				onClick={addRow}
				disabled={full}
				className={clsx(
					"flex items-center justify-center gap-1.5 h-7 w-full rounded-md border border-dashed text-xs transition-colors",
					full ? "border-line-subtle text-fg-muted cursor-not-allowed" : "border-line text-fg-secondary hover:text-fg hover:bg-hover cursor-pointer",
				)}
			>
				<Plus size={12} />
				{full ? `At most ${maxItems}` : "Add"}
			</button>

		</div>
	);

};

const serialize = (val: unknown) => {
	try {
		return JSON.stringify(val ?? null);
	} catch {
		return "";
	}
};

const formatInitial = (val: unknown, shp: IShape) => {
	try {
		return JSON.stringify(val ?? emptyShapeValue(shp), null, 2);
	} catch {
		return "";
	}
};

type JsonEditorProps = {
	shape: IShape;
	value: unknown;
	onChange: (value: unknown) => void;
	maxItems?: number;
};

// Edits a list or object value as JSON text in Monaco Editor styled like a textarea.
export const JsonEditor: React.FC<JsonEditorProps> = ({ shape, value, onChange, maxItems }) => {

	const [text, setText] = useState(() => formatInitial(value, shape));
	const [error, setError] = useState<string | null>(() => {
		const initialVal = value ?? emptyShapeValue(shape);
		let problem = validateShape(shape, initialVal);
		if (!problem && maxItems !== undefined && Array.isArray(initialVal) && initialVal.length > maxItems) {
			problem = `At most ${maxItems} ${maxItems === 1 ? "item" : "items"} (has ${initialVal.length})`;
		}
		return problem;
	});

	// Tracks what was last committed from typing to prevent overwriting local draft or cursor position.
	const lastCommittedRef = useRef<string>(serialize(value));

	useEffect(() => {
		const serialized = serialize(value);
		if (serialized !== lastCommittedRef.current) {
			lastCommittedRef.current = serialized;
			const formatted = formatInitial(value, shape);
			setText(formatted);
			try {
				const parsed = JSON.parse(formatted) as unknown;
				let problem = validateShape(shape, parsed);
				if (!problem && maxItems !== undefined && Array.isArray(parsed) && parsed.length > maxItems) {
					problem = `At most ${maxItems} ${maxItems === 1 ? "item" : "items"} (has ${parsed.length})`;
				}
				setError(problem);
			} catch {
				setError("Not valid JSON yet.");
			}
		}
	}, [value, shape, maxItems]);

	const handleEditorChange = (nextText: string | undefined) => {
		const content = nextText ?? "";
		setText(content);
		try {
			const parsed = JSON.parse(content) as unknown;
			let problem = validateShape(shape, parsed);
			if (!problem && maxItems !== undefined && Array.isArray(parsed) && parsed.length > maxItems) {
				problem = `At most ${maxItems} ${maxItems === 1 ? "item" : "items"} (has ${parsed.length})`;
			}
			setError(problem);
			if (!problem) {
				lastCommittedRef.current = serialize(parsed);
				onChange(parsed);
			}
		} catch {
			setError("Not valid JSON yet.");
		}
	};

	return (
		<div className="flex flex-col gap-1 w-full nodrag nowheel">
			<div
				className={clsx(
					"w-full h-32 min-h-20 resize-y overflow-hidden rounded-md border transition-[border-color,box-shadow]",
					error
						? "border-danger ring-1 ring-danger"
						: "border-line focus-within:border-accent focus-within:ring-1 focus-within:ring-accent",
					"bg-[#0c0c0e]",
				)}
			>
				<Editor
					height="100%"
					width="100%"
					language="json"
					theme={HENGLOS_MONACO_THEME}
					beforeMount={defineHenglosMonacoTheme}
					value={text}
					onChange={handleEditorChange}
					loading={null}
					options={{
						minimap: { enabled: false },
						lineNumbers: "off",
						glyphMargin: false,
						folding: false,
						lineDecorationsWidth: 8,
						lineNumbersMinChars: 0,
						renderLineHighlight: "none",
						overviewRulerLanes: 0,
						hideCursorInOverviewRuler: true,
						overviewRulerBorder: false,
						scrollbar: {
							vertical: "auto",
							horizontal: "auto",
							verticalScrollbarSize: 6,
							horizontalScrollbarSize: 6,
						},
						scrollBeyondLastLine: false,
						automaticLayout: true,
						wordWrap: "on",
						fontSize: 12,
						lineHeight: 18,
						tabSize: 2,
						padding: { top: 8, bottom: 8 },
						fixedOverflowWidgets: true,
						formatOnPaste: true,
					}}
				/>
			</div>
			{error && <Text variant="low" size="xs" className="text-danger!">{error}</Text>}
		</div>
	);

};

// One scalar: a string, a number (kept as typed until it reads as one), a bool.
const ScalarEditor: React.FC<{ kind: IShape; value: unknown; onChange: (value: unknown) => void; placeholder?: string }> = ({ kind, value, onChange, placeholder }) => {

	const isText = kind === "string";
	const isInteger = kind === "integer";
	const [draft, setDraft] = useState(value === undefined || value === null ? "" : String(value));

	// A value changed from elsewhere (collab, undo, a reorder) replaces what's typed.
	useEffect(() => {
		if (isText ? draft !== value : Number(draft) !== value) setDraft(value === undefined || value === null ? "" : String(value));
	}, [value]);

	if (kind === "bool") {
		return (
			<div className="flex items-center gap-2 h-7">
				<Switch.Root checked={value === true} onCheckedChange={onChange} />
				<Text variant="dim" size="xs" font="mono">{value === true ? "true" : "false"}</Text>
			</div>
		);
	}

	return (
		<Input.Root className="h-7" value={draft}>
			<Input.Field
				value={draft}
				inputMode={isText ? "text" : isInteger ? "numeric" : "decimal"}
				placeholder={placeholder ?? (isText ? "text" : "0")}
				className={isText ? undefined : "font-mono tabular-nums"}
				onChange={event => {
					const next = isText ? event.target.value : event.target.value.replace(",", ".");
					if (!isText && !(isInteger ? /^-?\d*$/ : /^-?\d*\.?\d*$/).test(next)) return;
					setDraft(next);
					if (isText) return onChange(next);
					const number = Number(next);
					if (next !== "" && next !== "-" && Number.isFinite(number)) onChange(number);
				}}
			/>
		</Input.Root>
	);

};
