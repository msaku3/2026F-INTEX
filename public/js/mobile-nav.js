(() => {
  function initializeMenus() {
    document.querySelectorAll('.mobile-menu-toggle').forEach(button => {
      const nav = document.getElementById(button.getAttribute('aria-controls'));
      if (!nav) return;

      const close = () => {
        button.setAttribute('aria-expanded', 'false');
        nav.classList.remove('open');
      };

      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!open));
        nav.classList.toggle('open', !open);
      });

      nav.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
      });
      window.matchMedia('(min-width: 1101px)').addEventListener('change', close);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeMenus, { once: true });
  } else {
    initializeMenus();
  }
})();
