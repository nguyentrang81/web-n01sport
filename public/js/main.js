document.addEventListener('DOMContentLoaded', () => {
  // Password visibility toggle buttons
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const input = document.getElementById(targetId);
      if (!input) return;

      if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = 'Ẩn';
      } else {
        input.type = 'password';
        btn.textContent = 'Hiện';
      }
    });
  });

  // Profile Tabs switcher
  const tabButtons = document.querySelectorAll('[data-tab-target]');
  const tabPanes = document.querySelectorAll('[data-tab-pane]');
  if (tabButtons.length > 0) {
    tabButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const target = button.getAttribute('data-tab-target');
        tabButtons.forEach((b) => b.classList.toggle('active', b === button));
        tabPanes.forEach((pane) => {
          pane.classList.toggle('active', pane.getAttribute('data-tab-pane') === target);
        });
      });
    });
  }
});
