/** Up to two initials of a username — "henry vilani" → "HV". */
export const initialsOf = (username: string) =>
	username.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]!.toUpperCase()).join("") || "?";
