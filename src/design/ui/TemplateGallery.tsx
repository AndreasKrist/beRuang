import { useMemo, useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import { findTemplates, GALLERY, GALLERY_CATEGORIES, galleryThumb, type GalleryEntry } from '../gallery';
import { useSay, type StringKey } from '../strings';

const CATEGORY_NAMES: Record<string, StringKey> = {
  poster: 'tcPoster', 'ig-post': 'tcIgPost', story: 'tcStory', youtube: 'tcYoutube', flyer: 'tcFlyer', cv: 'tcCv', 'business-card': 'tcCard',
  invitation: 'tcInvitation', menu: 'tcMenu', presentation: 'tcPresentation', 'app-screen': 'tcApp', landing: 'tcLanding',
};

/** Built-in templates by category, with pictures in the person's language. */
export function TemplateGallery({ onPick, disabled, query = '', most }: { onPick: (entry: GalleryEntry) => void; disabled?: boolean; query?: string; most?: number }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [category, setCategory] = useState<string | null>(null);
  // A search for "menu" should find the menus, whatever language the category is shown in.
  const found = useMemo(() => {
    // A short row shows one of each kind.
    if (most) return GALLERY_CATEGORIES.map((c) => GALLERY.find((t) => t.category === c)!).slice(0, most);
    const words = query.toLowerCase().trim();
    const named = words ? GALLERY_CATEGORIES.filter((c) => say(CATEGORY_NAMES[c]).toLowerCase().includes(words)) : [];
    const list = findTemplates(query, category);
    return [...list, ...findTemplates('', category).filter((t) => named.includes(t.category) && !list.includes(t))];
  }, [query, category, most, say]);
  return (
    <div className="de-gallery">
      {!most && (
        <div className="de-pills" role="group" aria-label={say('categories')}>
          <button type="button" aria-pressed={!category} onClick={() => setCategory(null)}>{say('allCategories')}</button>
          {GALLERY_CATEGORIES.map((c) => <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}>{say(CATEGORY_NAMES[c])}</button>)}
        </div>
      )}
      {!found.length && <p className="de-hint">{say('nothingFound')}</p>}
      <ul className="de-gallery__grid">
        {found.map((t) => {
          const name = lang === 'id' ? t.idn : t.en;
          return (
            <li key={t.id}>
              <button type="button" disabled={disabled} title={say('insertTemplate', { name })} onClick={() => onPick(t)}>
                <span className="de-gallery__art"><img src={galleryThumb(t.id, lang)} alt="" loading="lazy" draggable={false} width={t.width} height={t.height} /></span>
                <strong>{name}</strong>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
