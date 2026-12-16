import type { ReactNode } from "react";
import clsx from "clsx";

type Props = { label: ReactNode; htmlFor?: string; className?: string; children: ReactNode };

/**
 * A label above its input — for one too long to sit inside it as
 * Input.Label does ("Type your email to confirm", a credential's field…).
 */
export const LabeledField = ({ label, htmlFor, className, children }: Props) => (
	<div className={clsx("flex flex-col gap-1.5 min-w-0", className)}>
		<label htmlFor={htmlFor} className="text-sm text-fg-muted">{label}</label>
		{children}
	</div>
);
