import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import Logo from '../components/layout/Logo';
import LanguageSwitcher from '../components/common/LanguageSwitcher';
import { useI18n } from '../i18n';
import { LEGAL, LEGAL_PATHS, UPDATED } from '../legal/content';
import { setPageSeo } from '../utils/seo';

const OTHER = {
  uz: { oferta: 'Ommaviy oferta', privacy: 'Maxfiylik siyosati', terms: 'Foydalanish shartlari', updated: 'Tahrir sanasi', home: 'Bosh sahifa' },
  ru: { oferta: 'Публичная оферта', privacy: 'Политика конфиденциальности', terms: 'Условия использования', updated: 'Редакция от', home: 'На главную' },
};

/** /oferta, /privacy, /terms. Texts: src/legal/content.js (Uzbek and Russian; English readers get Russian). */
export default function LegalPage({ doc }) {
  const { lang } = useI18n();
  const l = lang === 'uz' ? 'uz' : 'ru';
  const page = LEGAL[doc][l];
  const nav = OTHER[l];

  useEffect(() => {
    setPageSeo({
      title: `${page.title} — OptiSell`,
      description: `${page.title} OptiSell: ${page.sections[0][1][0].slice(0, 120)}…`,
      path: LEGAL_PATHS[doc],
      lang: l,
    });
    window.scrollTo(0, 0);
  }, [doc, l, page]);

  return (
    <div className="min-h-screen bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="border-b border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" aria-label={nav.home}><Logo /></Link>
          <LanguageSwitcher />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight">{page.title}</h1>
        <p className="mt-2 text-sm text-zinc-500">{nav.updated}: {UPDATED}</p>
        <div className="mt-8 space-y-8">
          {page.sections.map(([heading, paragraphs]) => (
            <section key={heading}>
              <h2 className="text-lg font-semibold">{heading}</h2>
              <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                {paragraphs.map((p) => <p key={p}>{p}</p>)}
              </div>
            </section>
          ))}
        </div>
        <nav className="mt-12 flex flex-wrap gap-x-6 gap-y-2 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
          {Object.entries(LEGAL_PATHS).filter(([key]) => key !== doc).map(([key, path]) => (
            <Link key={key} to={path} className="text-brand-600 hover:underline dark:text-brand-400">{nav[key]}</Link>
          ))}
          <Link to="/" className="text-zinc-500 hover:underline">{nav.home}</Link>
        </nav>
      </main>
    </div>
  );
}
