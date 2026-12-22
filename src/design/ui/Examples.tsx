import { useLanguage } from '../../i18n/translations';
import { EXAMPLES, type ExampleDesign } from '../examples';
import { galleryThumb } from '../gallery';
import { useSay } from '../strings';

/** Shown by itself in a space without designs. */
export default function Examples({ disabled, onOpen }: { disabled?: boolean; onOpen: (example: ExampleDesign) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  return (
    <section className="designs__examples" aria-label={say('examples')}>
      <h3 className="designs__subhead">{say('examples')}</h3>
      <ul>
        {EXAMPLES.map((e) => (
          <li key={e.id}>
            <button type="button" disabled={disabled} onClick={() => onOpen(e)}>
              <span aria-hidden="true">{e.templates.slice(0, 4).map((t) => <img key={t} src={galleryThumb(t, lang)} alt="" loading="lazy" draggable={false} />)}</span>
              <strong>{lang === 'id' ? e.idn : e.en}</strong>
            </button>
          </li>
        ))}
      </ul>
      <p className="designs__tpl-empty">{say('examplesHint')}</p>
    </section>
  );
}
