// Adds accessible open/close behavior to the shared small-screen navigation.
// The markup owns the button state; this script keeps aria-expanded and the menu class in sync.
(() => {
  // Find every responsive navigation instance so this script can be shared across all pages.
  function initializeMenus() {
    document.querySelectorAll('.mobile-menu-toggle').forEach(button => {
      // The button's aria-controls value identifies its panel; skip safely if matching markup is absent.
      const nav = document.getElementById(button.getAttribute('aria-controls'));
      if (!nav) return;

      // Keep close behavior identical for link clicks, Escape, and switching to desktop width.
      const close = () => {
        button.setAttribute('aria-expanded', 'false');
        nav.classList.remove('open');
      };

      // Toggle visibility and update aria-expanded so screen readers receive the new state.
      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!open));
        nav.classList.toggle('open', !open);
      });

      // Close the panel after navigation or Escape; close it when the desktop media query becomes active.
      nav.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
      });
      window.matchMedia('(min-width: 1101px)').addEventListener('change', close);
    });
  }

  // Wait until the elements exist, while also supporting pages that load this script after parsing.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeMenus, { once: true });
  } else {
    initializeMenus();
  }
})();
