'use client';
import { useState, useEffect } from 'react';
import { resolveMediaUrl } from '../lib/api';

export default function SafeImage({
  src,
  alt = '',
  className = '',
  title,
  fallback = null,
}) {
  const resolved = resolveMediaUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  if (!resolved || failed) {
    return fallback;
  }

  return (
    <img
      src={resolved}
      alt={alt}
      title={title}
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
