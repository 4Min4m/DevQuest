import type { ReactNode } from 'react';
import { Modal } from './components/Modal';
import type { Item } from './Header';
import type { Route } from './router';
import { FooterLinks } from './Footer';
import { ThemePicker } from './ThemePicker';

/**
 * The phone menu (step 132; design gap: no design): a bottom sheet with the places, the roadmap, the theme and (step
 * 136) the footer's links, since the footer is not shown under app pages on a phone.
 */
export default function HeaderMenu({
  open,
  route,
  places,
  onClose,
  roadmapSelect,
}: {
  open: boolean;
  route: Route;
  places: Item[];
  onClose: () => void;
  roadmapSelect: ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Menu" closeButton className="dq-menu">
      <nav aria-label="Main">
        <ul className="dq-menu__places">
          {places.map((p) => (
            <li key={p.label}>
              <button
                className={p.active(route) ? 'active' : ''}
                aria-current={p.active(route) ? 'page' : undefined}
                onClick={() => {
                  onClose();
                  p.go();
                }}
              >
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <label className="dq-menu__field">
        <span>Roadmap</span>
        {roadmapSelect}
      </label>
      <ThemePicker />
      <section className="dq-menu__site">
        <h3 className="dq-menu__heading">About this site</h3>
        <FooterLinks route={route} onNavigate={onClose} />
      </section>
    </Modal>
  );
}
