import { useState } from "react";

const showcase = new Map([
  ["/showcase/falafel-sandwich.png", "/showcase/falafel-sandwich.webp"],
  ["/showcase/musakhan-roll.png", "/showcase/musakhan-roll.webp"],
]);

interface Props {
  src: string;
  thumbnailUrl?: string;
  className?: string;
  size?: number;
}

export function ProductThumbnail({ src, thumbnailUrl, className, size }: Props) {
  const [failed, setFailed] = useState<string>();
  if (failed === src) return null;
  // Only the menu API knows which absolute URLs came from local showcase paths.
  const thumbnail = thumbnailUrl && /^https:\/\//i.test(thumbnailUrl) ? thumbnailUrl : showcase.get(src);
  const url = thumbnail && failed !== thumbnail ? thumbnail : src;
  return <img alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" src={url}
    className={className} width={size} height={size} onError={() => setFailed(url)} />;
}
