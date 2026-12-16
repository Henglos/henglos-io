import clsx from "clsx";
import React, { useState } from "react";

export interface ImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
	src?: string | null;
}

/**
 * The avatar's picture, over its Fallback — which shows again while there's
 * no `src`, or when it doesn't load.
 */
export const Image: React.FC<ImageProps> = ({ src, alt = "", className, ...props }) => {

	const [failed, setFailed] = useState<string | null>(null);
	if (!src || failed === src) return null;

	return (
		<img
			src={src}
			alt={alt}
			// Some hosts (Google's) refuse a picture asked for from another site.
			referrerPolicy="no-referrer"
			draggable={false}
			onError={() => setFailed(src)}
			className={clsx("absolute inset-0 size-full object-cover", className)}
			{...props}
		/>
	);

};
