(function () {
  // Keep the summary control available after renderSummary replaces the cards.
  function installSummary(calendar) {
    const host = document.getElementById('sum-grid');
    const toggle = document.createElement('button');
    toggle.className = 'summary-detail-toggle';
    toggle.type = 'button';
    function refresh() {
      const expanded = calendar.classList.contains('summary-expanded');
      toggle.textContent = expanded ? '閉じる' : '詳細';
      toggle.setAttribute('aria-expanded', String(expanded));
      if (toggle.parentNode !== host) host.appendChild(toggle);
    }
    toggle.addEventListener('click', () => {
      calendar.classList.toggle('summary-expanded');
      refresh();
    });
    new MutationObserver(refresh).observe(host, { childList: true });
    refresh();
  }

  // Only capture intentional horizontal gestures inside the calendar.
  // Month changes reuse the arrow actions, including selected-date handling.
  function installSwipe(grid) {
    let start = null;
    grid.addEventListener('touchstart', event => {
      const touch = event.touches[0];
      start = event.touches.length === 1 && touch.clientX > 20 &&
        touch.clientX < window.innerWidth - 20 ? touch : null;
    }, {passive: true});
    grid.addEventListener('touchcancel', () => { start = null; });
    grid.addEventListener('touchend', event => {
      const first = start;
      start = null;
      if (!first || event.touches.length || !event.changedTouches.length) return;
      const last = event.changedTouches[0];
      const x = last.clientX - first.clientX;
      const y = last.clientY - first.clientY;
      if (Math.abs(x) < 58 || Math.abs(x) < 1.8 * Math.abs(y)) return;
      if (event.cancelable) event.preventDefault();
      document.getElementById(x < 0 ? 'next-month-btn' : 'prev-month-btn').click();
    }, {passive: false});
  }

  document.addEventListener('DOMContentLoaded', () => {
    installSummary(document.getElementById('sc-cal'));
    installSwipe(document.getElementById('cal-grid'));
  });
})();
