import Logo from '../components/layout/Logo';
import { ROOT_DOMAIN } from '../utils/host';

/**
 * Public page of one shop: <slug>.optisell.uz (no sign-in).
 * Placeholder for the routing only. Contents (data from /api/public/shops/:slug) are Kamron's task.
 */
export default function PublicShopPage({ slug }) {
  return (
    <div className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <Logo className="justify-center" />
        <h1 className="mt-8 text-2xl font-semibold tracking-tight">{slug}</h1>
        <p className="mt-2 text-sm text-zinc-500">Do'kon sahifasi tez orada ochiladi.</p>
        {ROOT_DOMAIN && <a href={`https://${ROOT_DOMAIN}`} className="btn btn-secondary mt-6">OptiSell</a>}
      </div>
    </div>
  );
}
