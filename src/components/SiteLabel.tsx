import React, { useState } from 'react';
import { Link2 } from 'lucide-react';
import { safeHttpUrl } from '../utils/safeUrl';

/** Where a link goes: the sign and the name of the site. A site without a sign gets its first letter. */
export function SiteLabel({ url }: { url: string | undefined }) {
  const href = safeHttpUrl(url);
  const at = href ? new URL(href) : null;
  const site = at?.hostname.replace(/^www\./, '') ?? '';
  const [broken, setBroken] = useState('');
  return (
    <span className="site-label">
      {!at ? <Link2 size={14} aria-hidden="true" /> : broken === at.origin ? <span className="site-label__sign" aria-hidden="true">{site[0].toUpperCase()}</span> : (
        <img className="site-label__icon" src={`${at.origin}/favicon.ico`} alt="" width={16} height={16} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(at.origin)} />
      )}
      <span>{site || url}</span>
    </span>
  );
}
