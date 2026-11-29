import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { siteUrl } from '../../utils/host';

/** Sends the browser to the same path (+ query + hash) on another subdomain, e.g. app.optisell.uz. */
export default function ExternalRedirect({ site }) {
  const { pathname, search, hash } = useLocation();
  useEffect(() => {
    window.location.replace(siteUrl(site, `${pathname}${search}${hash}`));
  }, [site, pathname, search, hash]);
  return null;
}
