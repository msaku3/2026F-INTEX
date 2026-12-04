// This browser script adds behavior to the responsive navigation shared by the website pages. The EJS markup
// supplies the button and navigation panel, while this file wires their interaction after the DOM exists.
// It changes only the `open` CSS class and aria-expanded state; layout, colors, and animation remain in CSS.
// Keeping the accessibility attribute synchronized with visibility lets assistive technology announce whether
// the collapsible navigation is open or closed.
(() => {
  // This immediately invoked function expression gives the helper a private scope, avoiding extra global names
  // that could collide with other page scripts. Query all toggles so this logic also works if a future layout
  // renders more than one responsive menu control.
  function initializeMenus() {
    document.querySelectorAll('.mobile-menu-toggle').forEach(button => {
      // aria-controls links a button to the navigation panel it operates. Looking up the ID from markup avoids
      // hard-coding one page's panel name here. If the corresponding element is missing, skip this control rather
      // than throwing an error that could stop initialization of other menu buttons.
      const nav = document.getElementById(button.getAttribute('aria-controls'));
      if (!nav) return;

      // Define a single close operation and reuse it for every dismissal path. Updating both aria-expanded and
      // the CSS class together prevents a hidden panel from being announced as open by a screen reader.
      const close = () => {
        button.setAttribute('aria-expanded', 'false');
        nav.classList.remove('open');
      };

      // When clicked, invert the menu's current Boolean state, convert the result to the string aria-expanded
      // expects, and apply the same state to the visual CSS class. A native button gives keyboard users standard
      // Enter/Space activation without adding custom keyboard handling.
      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!open));
        nav.classList.toggle('open', !open);
      });

      // Selecting a link means the user is navigating, so close the panel immediately. Escape is the conventional
      // keyboard dismissal key. When the viewport crosses into desktop layout, close the mobile menu so its old
      // open state cannot reappear unexpectedly if the window is later resized back to a narrow width.
      nav.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
      });
      window.matchMedia('(min-width: 1101px)').addEventListener('change', close);
    });
  }

  // If HTML is still being parsed, wait until DOMContentLoaded so querySelectorAll can find the menu controls.
  // If this script was deferred or loaded near the end of the page, initialize right away instead of waiting
  // for an event that has already happened. `once:true` prevents duplicate setup from repeated event firing.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeMenus, { once: true });
  } else {
    initializeMenus();
  }
})();
